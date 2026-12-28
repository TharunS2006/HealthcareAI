/**
 * The iOS app on the iPhone and iPad simulators — run by
 * .github/workflows/mobile.yml on a Mac.
 *
 * Installs the simulator build on the newest iPhone and iPad the installed
 * Xcode offers and opens it at several screens. Each screen is opened at its
 * own address (server.appStartPath in the bundle's capacitor.config.json), so
 * the web view loads that address as a document and Capacitor serves the home
 * screen's HTML there, as when iOS reloads the web view after ending its
 * process; the app must still open the screen. A screen behind sign-in must
 * pass the signed-out user on to /403 cleanly: the home screen's HTML under
 * its address is where a hydration error would show. One address has no
 * screen: the app must find that, stay on the home screen and load the page
 * only once (lib/native/openAt.ts).
 *
 * Capacitor quits at launch unless a file exists at the start path, and the
 * export has staff/login.html, not staff/login, so this puts an empty file
 * there for the launch (the router still serves index.html for an address
 * without an extension) and removes it afterwards. The real reload needs no
 * file: it does not pass that launch check.
 *
 * Nothing can drive WKWebView from here without code signing, so the build
 * under test carries the smoke-test probe (NEXT_PUBLIC_SMOKE_PROBE_URL; see
 * lib/native/smokeProbe.ts): each screen reports what it rendered to the small
 * server this script runs. For every screen this checks that it reported in,
 * as the iOS app, at its own address, showing itself and not the home screen,
 * with no uncaught error (a hydration error included), nothing scrolling
 * sideways, the header below the status bar or Dynamic Island, and no service
 * worker; and that the relay answered over plain HTTP at the address the app
 * was built with, which CI makes the Mac's network address, so App Transport
 * Security's exception for it (scripts/ios-network-config.mts) is what lets
 * the request through. Takes a screenshot of each screen, and fails if the app
 * stops running.
 *
 * Usage: node scripts/mobile/ios-smoke.mjs <path to App.app> <screenshot dir>
 */

import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [APP, OUT = 'screenshots/ios'] = process.argv.slice(2);
if (!APP) {
    console.error('Usage: node scripts/mobile/ios-smoke.mjs <path to App.app> <screenshot dir>');
    process.exit(2);
}
const BUNDLE_ID = 'com.nalammesh.app';
const PROBE = new URL(process.env.NEXT_PUBLIC_SMOKE_PROBE_URL || 'http://localhost:3999/probe');
const RELAY = process.env.NEXT_PUBLIC_MESH_URL || '(not set)';
const SCREENS = [
    { name: 'home', path: null },
    { name: 'staff-login', path: 'staff/login' },
    { name: 'emergency', path: 'emergency' },
    { name: 'facilities', path: 'facilities' },
    { name: 'referrals-signed-out', path: 'referrals', lands: '/403' },
    { name: 'no-such-screen', path: 'no-such-screen', missing: true },
];

const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const problems = [];
const check = (ok, what) => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
    if (!ok) problems.push(what);
};

// The probe's reports, as the app posts them.
const reports = [];
const server = createServer((request, response) => {
    if (request.method !== 'POST' || new URL(request.url, 'http://probe').pathname !== PROBE.pathname) {
        response.writeHead(404).end();
        return;
    }
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
        body += chunk;
        if (body.length > 64 * 1024) request.destroy();
    });
    request.on('end', () => {
        try {
            reports.push(JSON.parse(body));
        } catch {
            console.log(`  (an unreadable report: ${body.slice(0, 120)})`);
        }
        response.writeHead(204).end();
    });
});
// Every interface, IPv4 and IPv6: the simulator may resolve localhost to either.
await new Promise(resolve => server.listen(Number(PROBE.port || 80), resolve));

/** The first report from index `since` on whose path is `pathname`. */
async function reportFor(pathname, since, timeout = 90_000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        const found = reports.slice(since).find(r => r?.path === pathname);
        if (found) return found;
        await sleep(500);
    }
    return null;
}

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
    const settings = { ...(config.server ?? {}) };
    if (path) settings.appStartPath = path;
    else delete settings.appStartPath;
    writeFileSync(configFile, JSON.stringify({ ...config, server: settings }, null, 2));
};

mkdirSync(OUT, { recursive: true });
console.log(`Probe on ${PROBE.href}; the app was built for the relay at ${RELAY}`);

// The launch check's stand-ins (see the top of this file): empty files, removed
// at the end, an empty one left by an earlier run that stopped included.
const standIns = [];
try {
    for (const { path } of SCREENS) {
        if (!path) continue;
        const file = join(APP, 'public', path);
        if (existsSync(file)) {
            if (statSync(file).isFile() && statSync(file).size === 0) standIns.push(file);
            continue;
        }
        const madeDir = mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, '');
        standIns.push(madeDir ?? file);
    }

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

        let home = null;
        for (const screen of SCREENS) {
            const pathname = `/${screen.path ?? ''}`;
            const label = `${form} ${pathname}`;
            setStartPath(screen.path);
            try { simctl('terminate', device.udid, BUNDLE_ID); } catch { /* not running */ }
            simctl('install', device.udid, APP);
            const since = reports.length;
            simctl('launch', device.udid, BUNDLE_ID);

            if (screen.missing) {
                // The app finds it has no such screen and stays on the home screen
                // (lib/native/openAt.ts), loading the page once. Without that check iOS
                // also loads once, as its failed request leaves the page in place, so
                // this checks where the app ends, not the check itself (verify:native-open
                // and check:app-shell do).
                const report = await reportFor('/', since);
                check(Boolean(report), `${label}: an address with no screen ends on the home screen`);
                if (report) {
                    await sleep(6000); // a page loading again would report again, with more loads
                    const loads = Math.max(...reports.slice(since).map(r => Number(r.loads) || 0));
                    check(loads === 1, `${label}: the page loaded once and stayed (${loads} load(s))`);
                    check(report.heading.fingerprint === home?.fingerprint, `${label}: it shows the home screen`);
                    check(report.errors.length === 0, `${label}: no uncaught errors${report.errors.length ? `: ${report.errors.join(' | ')}` : ''}`);
                }
            } else {
                const report = await reportFor(screen.lands ?? pathname, since);
                check(Boolean(report), `${label}: the screen opened${screen.lands ? `, signed out, at ${screen.lands}` : ''} and reported in`);
                if (report) {
                    const { safeAreas, viewport } = report;
                    console.log(`  viewport ${viewport.width}×${viewport.height}, safe areas ${JSON.stringify(safeAreas)}, loads ${report.loads}`);
                    check(report.platform === 'ios', `${label}: the native bridge loaded (html[data-platform="${report.platform}"])`);
                    check(report.errors.length === 0, `${label}: no uncaught errors${report.errors.length ? `: ${report.errors.join(' | ')}` : ''}`);
                    check(report.scrollWidth <= viewport.width, `${label}: nothing scrolls sideways (${report.scrollWidth} px in ${viewport.width} px)`);
                    check(safeAreas.top > 0, `${label}: the page knows the status bar's height (${safeAreas.top} px)`);
                    check(report.headerTop !== null && report.headerTop >= safeAreas.top, `${label}: the header starts below the status bar (${report.headerTop} ≥ ${safeAreas.top})`);
                    check(report.serviceWorkers === 0, `${label}: no service worker in the app (${report.serviceWorkers})`);
                    if (screen.path === null) {
                        home = report.heading;
                        check(report.relay.answer === '200', `${form}: the relay answers over plain HTTP at ${report.relay.url} (${report.relay.answer})`);
                    } else if (screen.lands) {
                        check(report.heading.fingerprint !== home?.fingerprint, `${label}: passed on to ${screen.lands}, not left on the home screen`);
                    } else {
                        check(report.heading.length > 0 && report.heading.fingerprint !== home?.fingerprint,
                            `${label}: opened at its own address, the screen renders itself, not the home screen`);
                    }
                }
            }
            await sleep(1000);
            const running = simctl('spawn', device.udid, 'launchctl', 'list').includes(`UIKitApplication:${BUNDLE_ID}`);
            check(running, `${label}: the app is running`);
            const file = join(OUT, `${form}-${screen.name}.png`);
            simctl('io', device.udid, 'screenshot', file);
            console.log(`  ${file}`);
        }
        simctl('shutdown', device.udid);
    }
} finally {
    for (const path of standIns) rmSync(path, { recursive: true, force: true });
    setStartPath(null);
    server.close();
}

console.log(problems.length ? `\n${problems.length} check(s) failed.` : '\nEvery check passed.');
process.exit(problems.length ? 1 : 0);
