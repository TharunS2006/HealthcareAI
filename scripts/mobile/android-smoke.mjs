/**
 * The Android app on an emulator — run by .github/workflows/mobile.yml on a
 * phone and a tablet with Android 15, and on a phone with the newest Android
 * image the SDK offers.
 *
 * Installs the debug APK, opens the app and drives its WebView through
 * Playwright (the debug build allows WebView debugging; a release build does
 * not). Checks what only the app can get wrong: the native bridge loads, the
 * page keeps clear of the system bars, no screen scrolls sideways, a screen
 * loaded at its own address renders itself and not the home screen, an
 * address with no screen ends on the home screen instead of loading again and
 * again, Android's back button goes back, the relay is reachable over the
 * facility LAN's plain HTTP, no service worker is left running, sign-in works
 * through the relay, and no page throws. Takes a screenshot of each screen.
 * FLAG_SECURE (MainActivity.java) blanks system screenshots, so these come
 * from the WebView itself.
 *
 * How the page clears the system bars depends on the WebView (Capacitor's
 * SystemBars): from version 140 the web view runs under the bars and the page
 * is told their sizes (--safe-area-inset-*); before 140 Capacitor pads the
 * web view inside them and the sizes are 0. This checks whichever way the
 * emulator's WebView takes. Phones update their WebView from Google Play, so
 * most run the first way, but an emulator keeps the WebView its image shipped
 * with: the Android 15 and 16 images ship one older than 140, Android 17's
 * ships 149. On the newest image (NEWEST_IMAGE=1, set by the workflow) a
 * WebView older than 140 is reported as a warning on the run: the first way
 * would then go unchecked.
 *
 * Expects the relay on the emulator host's port 3001 (10.0.2.2 inside the
 * emulator), as the workflow starts it.
 *
 * Usage: node scripts/mobile/android-smoke.mjs <app-debug.apk> <screenshot dir> [phone|tablet]
 */

import { mkdir } from 'node:fs/promises';
import { _android as android } from 'playwright';

const [APK, OUT = 'screenshots/android', FORM = 'phone'] = process.argv.slice(2);
if (!APK) {
    console.error('Usage: node scripts/mobile/android-smoke.mjs <app-debug.apk> <screenshot dir> [phone|tablet]');
    process.exit(2);
}
const PKG = 'com.nalammesh.app';
const RELAY = 'http://10.0.2.2:3001';

const problems = [];
const check = (ok, what) => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
    if (!ok) problems.push(what);
};

await mkdir(OUT, { recursive: true });
const [device] = await android.devices();
if (!device) {
    console.error('No Android device or emulator is attached (adb devices).');
    process.exit(1);
}
console.log(`Device: ${device.model()} (${device.serial()})`);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const withTimeout = (promise, ms, what) => Promise.race([
    promise,
    sleep(ms).then(() => { throw new Error(`${what} took longer than ${ms / 1000} s`); }),
]);
const shell = (command, ms = 20_000) => withTimeout(device.shell(command), ms, command).then(out => out.toString().trim());

/** What the device says about itself, for a run that cannot start the app. */
async function diagnose() {
    for (const command of ['getprop sys.boot_completed', 'pm path android', `pm path ${PKG}`, 'logcat -d -b crash -t 40']) {
        const out = await shell(command).catch(error => `(${error.message})`);
        console.log(`  $ ${command}\n${out.split('\n').map(line => `    ${line}`).join('\n')}`);
    }
}

// An image can report boot complete before its package manager takes an
// install, and Playwright's install then waits for an answer forever: wait for
// the package manager, and give up on a step that hangs, with what the device says.
let ready = false;
for (const started = Date.now(); !ready && Date.now() - started < 300_000;) {
    ready = (await shell('pm path android').catch(() => '')).includes('package:');
    if (!ready) await sleep(3000);
}
try {
    if (!ready) throw new Error('The package manager did not answer within 300 s');
    // On a slow start the emulator's own launcher can hang (it took 7 to 9 s
    // over the first key in every run that failed so), and Android then puts
    // "Pixel Launcher isn't responding" over whatever is open. That box takes
    // the keys: the back press went to it and the app never got it (390f31d;
    // most likely 37b2bd7, 82ccda3 and 48d8b75 too). With these boxes off,
    // Android ends the hung program instead. The app is no exception: if it
    // hangs or crashes it is ended, and the checks below fail on it.
    await shell('settings put global hide_error_dialogs 1');
    await withTimeout(device.installApk(APK), 300_000, 'Installing the APK');
    // The system hears of a new package by broadcast, on an emulator still busy
    // after its boot as much as half a minute later, and then starts an app
    // that is already open anew ("finishDrawing of relaunch"). The test then
    // held the web view of the activity thrown away: its page closed (7da80af),
    // or it lived on without a window, 0×0 (676e095, 48d8b75, 0e9e680). So the
    // app is opened once every broadcast sent by now has been delivered.
    const installed = Date.now();
    const heard = await shell('am wait-for-broadcast-barrier --flush-broadcast-loopers || am wait-for-broadcast-barrier', 180_000).catch(error => error.message);
    console.log(`  the system has heard of the app after ${Math.round((Date.now() - installed) / 1000)} s (${heard.split('\n').pop()})`);
    // Close a box that was up before they were turned off.
    await shell('am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS');
    await shell(`am start -W -n ${PKG}/.MainActivity`, 120_000);
} catch (error) {
    console.log(`FAIL ${error.message}`);
    await diagnose();
    process.exit(1);
}
let page = null;

/** What the page and the device showed when a step failed: the page's state, the screen, the focus and the logs. */
async function explain() {
    const facts = !page ? 'no page: the app\'s web view never appeared' : await withTimeout(page.evaluate(() => {
        const header = document.querySelector('header');
        const style = header && getComputedStyle(header);
        return {
            url: location.href,
            visibility: document.visibilityState,
            focus: document.hasFocus(),
            viewport: `${innerWidth}×${innerHeight} at ${devicePixelRatio}x`,
            header: header && { box: header.getBoundingClientRect().toJSON(), display: style.display, visibility: style.visibility },
            rootStyle: document.documentElement.getAttribute('style'),
        };
    }), 10_000, 'Reading the page').catch(error => `unreadable (${error.message})`);
    console.log(`  page: ${JSON.stringify(facts)}`);
    const screen = `${OUT}/${FORM}-at-failure.png`;
    await withTimeout(device.screenshot({ path: screen }), 20_000, 'A screenshot of the device')
        .then(() => console.log(`  screen: ${screen}`), error => console.log(`  screen: (${error.message})`));
    const commands = [
        'dumpsys window | grep -E "mCurrentFocus|mFocusedApp"',
        'dumpsys activity activities | grep -E "ResumedActivity"',
        'dumpsys power | grep -E "mWakefulness="',
        `pidof ${PKG} || echo "${PKG} is not running"`,
        // Programs that hung, crashed or were ended, the app or another.
        'logcat -d -b events | grep -E "am_(anr|crash|kill)" | tail -20',
        // The app's activity created, started anew by the system, or destroyed: the test holds the first one's web view.
        `logcat -d -b events | grep -E "wm_(create|relaunch|destroy|on_create|on_destroy)" | grep "${PKG}" | tail -20`,
        // Without the lines of the test's own polling (adbd), which would fill it.
        `logcat -d -t 6000 | grep -v " adbd " | grep -iE "${PKG}|chromium|webview|sandboxed_process|lowmemorykiller|lmkd|has died|Killing " | tail -60`,
    ];
    for (const command of commands) {
        const out = await shell(command).catch(error => `(${error.message})`);
        console.log(`  $ ${command}\n${out.split('\n').map(line => `    ${line}`).join('\n')}`);
    }
    await diagnose();
}

// A step that throws ends the run here, with what the page and the device showed.
let failing = false;
async function failWith(error) {
    if (failing) return;
    failing = true;
    console.log(`FAIL ${error?.stack ?? error}`);
    await withTimeout(explain(), 120_000, 'Collecting what the device showed').catch(e => console.log(`  (${e.message})`));
    process.exit(1);
}
process.on('uncaughtException', failWith);
process.on('unhandledRejection', failWith);

const webview = await device.webView({ pkg: PKG }, { timeout: 120_000 });
page = await webview.page();

const pageErrors = [];
page.on('pageerror', error => pageErrors.push(`${new URL(page.url()).pathname}: ${error.message}`));
page.on('console', message => {
    if (message.type() === 'error') console.log(`  console: ${message.text()}`);
});

const origin = new URL(page.url()).origin;
check(origin === 'http://localhost', `the app is served from http://localhost (${origin})`);

const userAgent = await page.evaluate(() => navigator.userAgent);
const webViewMajor = Number(/Chrome\/(\d+)/.exec(userAgent)?.[1] ?? 0);
const underBars = webViewMajor >= 140;
const release = (await device.shell('getprop ro.build.version.release')).toString().trim();
console.log(`  Android ${release}, WebView ${webViewMajor}: ${underBars
    ? 'the web view runs under the system bars and the page pads itself'
    : 'Capacitor pads the web view inside the system bars'}`);
if (process.env.NEWEST_IMAGE === '1' && !underBars) {
    // A GitHub Actions annotation: shown on the run and on the pull request.
    console.log(`::warning title=WebView ${webViewMajor} on the newest emulator image::Android ${release}'s emulator image ships WebView ${webViewMajor}, so no run checked the app with WebView 140 or newer, where it runs under the system bars and pads itself, as on most phones.`);
}

/** The evaluation build's demo PIN (lib/auth/users.ts). */
const DEMO_PIN = '2468';

const heading = () => page.evaluate(() => document.querySelector('h1')?.textContent?.trim() ?? '');
let homeHeading = '';

/**
 * Load a screen at its own address, as iOS does when it reloads the web view
 * and as a build started at another screen does: Capacitor serves the home
 * screen's HTML there (lib/native/openAt.ts), and the screen must still render.
 */
async function open(path) {
    await page.goto(`${origin}${path}`);
    const { pathname } = new URL(path, origin);
    await page.waitForFunction(p => window.location.pathname === p, pathname, { timeout: 30_000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(1500);
    // A full page load forgets the records' key (lib/security/vault.ts): a
    // signed-in screen comes up behind the lock screen until the PIN opens it.
    if (pathname !== '/staff/login' && await page.locator('#session-lock-pin').waitFor({ state: 'visible', timeout: 5_000 }).then(() => true, () => false)) {
        await page.locator('#session-lock-pin').fill(DEMO_PIN);
        await page.getByRole('button', { name: /^Open records$/ }).click();
        const opened = await page.locator('#nalammesh-session-lock').waitFor({ state: 'detached', timeout: 20_000 }).then(() => true, () => false);
        check(opened, `${pathname}: after the page load, the PIN opens the records`);
        await page.waitForTimeout(1000);
    }
    if (pathname !== '/') {
        const title = await heading();
        check(title !== '' && title !== homeHeading, `${pathname}: loaded at its own address, the screen renders itself (${title || 'no heading'})`);
    }
}

/** Layout facts of the screen as it stands. */
const layout = () => page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const px = name => parseFloat(css.getPropertyValue(name)) || 0;
    const header = document.querySelector('header')?.getBoundingClientRect();
    return {
        platform: document.documentElement.dataset.platform,
        injected: document.documentElement.style.getPropertyValue('--safe-area-inset-top') !== '',
        insets: { top: px('--sat'), right: px('--sar'), bottom: px('--sab'), left: px('--sal') },
        headerTop: header ? header.top + window.scrollY : null,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        // What the system bars take outside the web view: 0 when it runs under them.
        outside: Math.max(0, Math.max(screen.width, screen.height) - Math.max(window.innerWidth, window.innerHeight))
            + Math.max(0, Math.min(screen.width, screen.height) - Math.min(window.innerWidth, window.innerHeight)),
        scrollWidth: document.documentElement.scrollWidth,
    };
});

async function shot(name) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${FORM}-${name}.png` });
    const facts = await layout();
    check(facts.scrollWidth <= facts.viewport.width, `${name}: nothing scrolls sideways (${facts.scrollWidth} px in ${facts.viewport.width} px)`);
}

// Start from a fresh page with the listeners attached.
await page.reload();
await page.waitForSelector('header', { timeout: 60_000 });
await page.waitForTimeout(2500);

/** The page keeps clear of the status bar (and, upright, the navigation bar), by either route. */
function clearOfBars(facts, label, upright) {
    const { insets, outside } = facts;
    if (underBars) {
        check(insets.top > 0 && (!upright || insets.bottom > 0),
            `${label}: the web view runs under the system bars and the page is told their sizes (${JSON.stringify(insets)})`);
    } else {
        check(outside > 0 && insets.top === 0 && insets.bottom === 0,
            `${label}: Capacitor keeps the web view inside the system bars (${outside} px outside it; safe areas ${JSON.stringify(insets)})`);
    }
    check(facts.headerTop !== null && facts.headerTop >= insets.top, `${label}: the header starts below the status bar (${facts.headerTop} ≥ ${insets.top})`);
}

const facts = await layout();
console.log(`  viewport ${facts.viewport.width}×${facts.viewport.height}, safe areas ${JSON.stringify(facts.insets)}, ${facts.outside} px outside the web view`);
check(facts.platform === 'android', 'the native bridge loaded (html[data-platform="android"])');
check(facts.injected, 'Capacitor set --safe-area-inset-* on the page');
clearOfBars(facts, 'home', true);
homeHeading = await heading();
await shot('home');

const workers = await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations())?.length ?? 0);
check(workers === 0, `no service worker in the app (${workers})`);

// An emulator's network can come up after the app has started: on one tablet
// run the page logged net::ERR_ADDRESS_UNREACHABLE (no route to the host yet)
// for its first 10 s, and this check failed then; under a minute later the
// host answered (net::ERR_CONNECTION_REFUSED on a port nothing listens on).
// No passing run logged ERR_ADDRESS_UNREACHABLE at all. So keep trying for up
// to 90 s. A web view that refuses plain HTTP fails every try
// (net::ERR_CLEARTEXT_NOT_PERMITTED), so the check still catches that.
let relay = '';
let tries = 0;
for (const started = Date.now(); relay !== '200' && Date.now() - started < 90_000; tries++) {
    if (tries > 0) await page.waitForTimeout(3000);
    relay = await page.evaluate(async url => {
        try {
            const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(10_000) });
            return `${response.status}`;
        } catch (error) {
            return String(error);
        }
    }, RELAY);
}
if (tries > 1) console.log(`  the relay check took ${tries} tries`);
check(relay === '200', `the relay answers over plain HTTP on the LAN (${RELAY}/health: ${relay})`);

// An address with no screen: the app must find it has no such screen and stay
// on the home screen, without navigating there. Navigating there makes Next
// load the address in full, which Capacitor answers with the home screen's
// HTML again (lib/native/openAt.ts). Two loads in quick succession also left
// the back button doing nothing in one CI run: Capacitor drops every plugin
// listener when a page starts loading, and the first load's may land late.
{
    let documents = 0;
    const count = request => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents += 1;
    };
    page.on('request', count);
    await page.goto(`${origin}/no-such-screen`).catch(() => {});
    await page.waitForTimeout(8000);
    const loaded = () => page.evaluate(() => performance.timeOrigin).catch(() => null);
    const first = await loaded();
    await page.waitForTimeout(3000);
    const stayed = first !== null && first === await loaded();
    page.off('request', count);
    const where = new URL(page.url()).pathname;
    const title = await heading();
    check(where === '/' && title === homeHeading, `an address with no screen ends on the home screen (${where}: ${title || 'no heading'})`);
    check(stayed && documents === 1, `an address with no screen loads the page once and stays (${documents} load(s))`);
}

// Back button: a screen opened from home goes back to home.
await page.getByRole('link', { name: /Staff login/i }).first().click();
await page.waitForURL(url => url.pathname === '/staff/login', { timeout: 30_000 });
await page.waitForTimeout(1000);
await shot('staff-login');
// The key goes to whichever window has the focus, so that must be the app's.
const focused = () => shell('dumpsys window | grep mCurrentFocus').catch(error => `(${error.message})`);
let focus = await focused();
for (const started = Date.now(); !focus.includes(PKG) && Date.now() - started < 30_000;) {
    await page.waitForTimeout(1000);
    focus = await focused();
}
check(focus.includes(PKG), `the app has the keys before the back press (${focus})`);
await device.shell('input keyevent KEYCODE_BACK');
const backHome = await page.waitForURL(url => url.pathname === '/', { timeout: 15_000 }).then(() => true, () => false);
check(backHome, 'Android back goes back a screen');
if (!backHome) {
    // What the back press met: the page's history, and what Capacitor logged about its listeners.
    console.log(`  history: ${await page.evaluate(() => JSON.stringify({ url: location.href, length: history.length, visibility: document.visibilityState })).catch(e => e.message)}`);
    const capacitor = await shell('logcat -d -t 3000 | grep -iE "Capacitor|backButton|minimize|onPageStarted|App/" | tail -40').catch(e => `(${e.message})`);
    console.log(`  $ logcat (Capacitor)\n${capacitor.split('\n').map(line => `    ${line}`).join('\n')}`);
    await explain();
}

// Sign in as each role through the relay, and the screens they use.
async function signInAs(role) {
    await open('/staff/login');
    await page.getByRole('button', { name: new RegExp(role.replace(/[/]/g, '\\/')) }).first().click();
    const signedIn = await page.waitForURL(url => !url.pathname.startsWith('/staff/login'), { timeout: 45_000 }).then(() => true, () => false);
    check(signedIn, `sign in as ${role}`);
    return signedIn;
}

if (await signInAs('ANM / Nurse')) {
    await open('/referrals?new=1');
    await shot('new-referral');
    await open('/my-dashboard');
    await shot('my-dashboard');
}
await open('/staff/login?signout=1');
if (await signInAs('District Health Officer')) {
    await open('/dashboard');
    await shot('dashboard');
}

if (FORM === 'phone') {
    // Landscape: the navigation bar moves to a side, and the page must clear it.
    await device.shell('settings put system accelerometer_rotation 0');
    await device.shell('settings put system user_rotation 1');
    await page.waitForTimeout(3000);
    const turned = await layout();
    console.log(`  landscape ${turned.viewport.width}×${turned.viewport.height}, safe areas ${JSON.stringify(turned.insets)}, ${turned.outside} px outside the web view`);
    check(turned.viewport.width > turned.viewport.height, 'the app turns to landscape');
    clearOfBars(turned, 'landscape', false);
    await shot('dashboard-landscape');
    await device.shell('settings put system user_rotation 0');
}

check(pageErrors.length === 0, `no uncaught errors in the page${pageErrors.length ? `: ${pageErrors.slice(0, 3).join(' | ')}` : ''}`);

await device.close();
console.log(problems.length ? `\n${problems.length} check(s) failed.` : '\nEvery check passed.');
process.exit(problems.length ? 1 : 0);
