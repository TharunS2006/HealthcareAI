/**
 * The Android app on an emulator — run by .github/workflows/mobile.yml, once
 * on a phone and once on a tablet.
 *
 * Installs the debug APK, opens the app and drives its WebView through
 * Playwright (the debug build allows WebView debugging; a release build does
 * not). Checks what only the app can get wrong: the native bridge loads, the
 * page keeps clear of the system bars, no screen scrolls sideways, a screen
 * loaded at its own address renders itself and not the home screen, Android's
 * back button goes back, the relay is reachable over the facility LAN's plain
 * HTTP, no service worker is left running, sign-in works through the relay,
 * and no page throws. Takes a screenshot of each screen. FLAG_SECURE
 * (MainActivity.java) blanks system screenshots, so these come from the
 * WebView itself.
 *
 * How the page clears the system bars depends on the WebView (Capacitor's
 * SystemBars): from version 140 the web view runs under the bars and the page
 * is told their sizes (--safe-area-inset-*); before 140 Capacitor pads the
 * web view inside them and the sizes are 0. Phones update their WebView from
 * Google Play, so most run the first way; the workflow runs an older and the
 * newest emulator image to cover both.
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

await device.installApk(APK);
await device.shell(`am start -W -n ${PKG}/.MainActivity`);
const webview = await device.webView({ pkg: PKG }, { timeout: 120_000 });
const page = await webview.page();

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
console.log(`  Android ${(await device.shell('getprop ro.build.version.release')).toString().trim()}, WebView ${webViewMajor}: ${underBars
    ? 'the web view runs under the system bars and the page pads itself'
    : 'Capacitor pads the web view inside the system bars'}`);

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

const relay = await page.evaluate(async url => {
    try {
        const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(10_000) });
        return `${response.status}`;
    } catch (error) {
        return String(error);
    }
}, RELAY);
check(relay === '200', `the relay answers over plain HTTP on the LAN (${RELAY}/health: ${relay})`);

// Back button: a screen opened from home goes back to home.
await page.getByRole('link', { name: /Staff Login/ }).first().click();
await page.waitForURL(url => url.pathname === '/staff/login', { timeout: 30_000 });
await page.waitForTimeout(1000);
await shot('staff-login');
await device.shell('input keyevent KEYCODE_BACK');
const backHome = await page.waitForURL(url => url.pathname === '/', { timeout: 15_000 }).then(() => true, () => false);
check(backHome, 'Android back goes back a screen');

// Sign in as each role through the relay, and the screens they use.
async function signInAs(role) {
    await open('/staff/login');
    await page.getByRole('button', { name: new RegExp(role.replace(/[/]/g, '\\/')) }).first().click();
    const signedIn = await page.waitForURL(url => !url.pathname.startsWith('/staff/login'), { timeout: 45_000 }).then(() => true, () => false);
    check(signedIn, `sign in as ${role}`);
    return signedIn;
}

if (await signInAs('ANM / Nurse')) {
    await open('/opd');
    await shot('opd');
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
