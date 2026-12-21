/**
 * The iOS app on the iPhone and iPad simulators — run by
 * .github/workflows/mobile.yml on a Mac.
 *
 * Installs the simulator build on the newest iPhone and iPad the installed
 * Xcode offers, opens it at several screens and takes a screenshot of each
 * (the whole screen: status bar, notch or Dynamic Island, home indicator).
 * Each screen is opened the way a link into the app would open it: the app's
 * start address (server.appStartPath in the bundle's capacitor.config.json),
 * which the app must route to the right screen. A screen that shows the home
 * page instead, or an unstyled page, means the app's scripts or styles did
 * not load from capacitor://localhost. Fails if the app does not stay running.
 *
 * Usage: node scripts/mobile/ios-smoke.mjs <path to App.app> <screenshot dir>
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [APP, OUT = 'screenshots/ios'] = process.argv.slice(2);
if (!APP) {
    console.error('Usage: node scripts/mobile/ios-smoke.mjs <path to App.app> <screenshot dir>');
    process.exit(2);
}
const BUNDLE_ID = 'com.nalammesh.app';
const SCREENS = [
    { name: 'home', path: null },
    { name: 'staff-login', path: 'staff/login' },
    { name: 'emergency', path: 'emergency' },
    { name: 'facilities', path: 'facilities' },
];

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const problems = [];
const check = (ok, what) => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
    if (!ok) problems.push(what);
};

/** The newest iOS runtime's first device whose name matches. */
function pickDevice(pattern) {
    const { devices } = JSON.parse(simctl('list', 'devices', 'available', '--json'));
    const runtimes = Object.keys(devices)
        .filter(runtime => runtime.includes('SimRuntime.iOS'))
        .sort((a, b) => {
            const version = r => r.split('iOS-')[1].split('-').map(Number);
            const [x, y] = [version(a), version(b)];
            return (y[0] - x[0]) || ((y[1] ?? 0) - (x[1] ?? 0));
        });
    for (const runtime of runtimes) {
        const device = devices[runtime].find(d => pattern.test(d.name));
        if (device) return { ...device, runtime: runtime.split('SimRuntime.')[1] };
    }
    return null;
}

const configFile = join(APP, 'capacitor.config.json');
const config = JSON.parse(readFileSync(configFile, 'utf8'));
const setStartPath = path => {
    const server = { ...(config.server ?? {}) };
    if (path) server.appStartPath = path;
    else delete server.appStartPath;
    writeFileSync(configFile, JSON.stringify({ ...config, server }, null, 2));
};

mkdirSync(OUT, { recursive: true });
const targets = [
    { form: 'iphone', device: pickDevice(/^iPhone \d+ Pro$/) ?? pickDevice(/^iPhone/) },
    { form: 'ipad', device: pickDevice(/^iPad Air/) ?? pickDevice(/^iPad/) },
];

for (const { form, device } of targets) {
    check(Boolean(device), `an ${form} simulator is available`);
    if (!device) continue;
    console.log(`\n${form}: ${device.name} (${device.runtime}, ${device.udid})`);
    if (device.state !== 'Booted') simctl('boot', device.udid);
    simctl('bootstatus', device.udid, '-b');
    // A fixed status bar, so screenshots differ only where the app does.
    simctl('status_bar', device.udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--wifiBars', '3', '--cellularBars', '4');

    for (const screen of SCREENS) {
        setStartPath(screen.path);
        try { simctl('terminate', device.udid, BUNDLE_ID); } catch { /* not running */ }
        simctl('install', device.udid, APP);
        simctl('launch', device.udid, BUNDLE_ID);
        // First start compiles the scripts and lays out the fonts; later ones are quicker.
        await sleep(screen === SCREENS[0] ? 15_000 : 8_000);
        const running = simctl('spawn', device.udid, 'launchctl', 'list').includes(`UIKitApplication:${BUNDLE_ID}`);
        check(running, `${form} ${screen.name}: the app is running`);
        const file = join(OUT, `${form}-${screen.name}.png`);
        simctl('io', device.udid, 'screenshot', file);
        console.log(`  ${file}`);
    }
    simctl('shutdown', device.udid);
}

setStartPath(null);
console.log(problems.length ? `\n${problems.length} check(s) failed.` : '\nEvery check passed. Look at the screenshots: each must show its own screen, styled.');
process.exit(problems.length ? 1 : 0);
