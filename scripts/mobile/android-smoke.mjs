/**
 * The Android app on an emulator — run by .github/workflows/mobile.yml, once
 * on a phone and once on a tablet.
 *
 * Installs the debug APK, opens the app and drives its WebView through
 * Playwright (the debug build allows WebView debugging; a release build does
 * not). Checks what only the app can get wrong: the native bridge loads, the
 * page is told the system bar sizes and keeps clear of them, no screen scrolls
 * sideways, an address typed into the app opens that screen, Android's back
 * button goes back, the relay is reachable over the facility LAN's plain HTTP,
 * no service worker is left running, and sign-in works through the relay.
 * Takes a screenshot of each screen. FLAG_SECURE (MainActivity.java) blanks
 * system screenshots, so these come from the WebView itself.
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
page.on('pageerror', error => pageErrors.push(error.message));
page.on('console', message => {
    if (message.type() === 'error') console.log(`  console: ${message.text()}`);
});

const origin = new URL(page.url()).origin;
check(origin === 'http://localhost', `the app is served from http://localhost (${origin})`);

/** Open a screen by its address, as a link into the app would. */
async function open(path) {
    await page.goto(`${origin}${path}`);
    const { pathname } = new URL(path, origin);
    await page.waitForFunction(p => window.location.pathname === p, pathname, { timeout: 30_000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(1500);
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

const facts = await layout();
console.log(`  viewport ${facts.viewport.width}×${facts.viewport.height}, safe areas ${JSON.stringify(facts.insets)}`);
check(facts.platform === 'android', 'the native bridge loaded (html[data-platform="android"])');
check(facts.injected, 'Capacitor told the page the system bar sizes (--safe-area-inset-*)');
check(facts.headerTop !== null && facts.headerTop >= facts.insets.top, `the header starts below the status bar (${facts.headerTop} ≥ ${facts.insets.top})`);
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
    console.log(`  landscape ${turned.viewport.width}×${turned.viewport.height}, safe areas ${JSON.stringify(turned.insets)}`);
    check(turned.viewport.width > turned.viewport.height, 'the app turns to landscape');
    await shot('dashboard-landscape');
    await device.shell('settings put system user_rotation 0');
}

check(pageErrors.length === 0, `no uncaught errors in the page${pageErrors.length ? `: ${pageErrors.slice(0, 3).join(' | ')}` : ''}`);

await device.close();
console.log(problems.length ? `\n${problems.length} check(s) failed.` : '\nEvery check passed.');
process.exit(problems.length ? 1 : 0);
