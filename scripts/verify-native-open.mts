/**
 * Opening the apps at a deep address — `npm run verify:native-open`
 *
 *   1. WEB        in a browser the script at the top of <head> changes nothing:
 *                 every screen is served its own HTML there
 *   2. APPS       in the Android and iOS apps, a deep address moves to "/"
 *                 before Next reads it, and is kept, query and hash included
 *   3. HOME       the home screen's own address is left alone
 *   4. SAFE       only an address inside the app is handed to the router, and
 *                 a failure in the script never breaks the page
 *
 * lib/native/openAt.ts explains why (Capacitor serves the home screen's HTML
 * for every extensionless path). The Android emulator run (scripts/mobile/
 * android-smoke.mjs) checks the same in the real app: screens opened at their
 * own address render without a hydration error.
 */

import vm from 'node:vm';
const { OPEN_AT_SCRIPT, OPEN_AT_KEY, takeOpenAt } = await import('../lib/native/openAt');

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

type Fake = Record<string, unknown> & { calls: unknown[][] };

/** Runs the script against a fake window at `href`, as Android, iOS or a browser. */
function run(href: string, as: 'android' | 'ios' | 'browser', history?: { replaceState: (...args: unknown[]) => void }): Fake {
    const url = new URL(href);
    const calls: unknown[][] = [];
    const window: Fake = {
        calls,
        location: { pathname: url.pathname, search: url.search, hash: url.hash },
        history: history ?? { replaceState: (...args: unknown[]) => { calls.push(args); } },
    };
    if (as === 'android') window.androidBridge = { postMessage() {} };
    if (as === 'ios') window.webkit = { messageHandlers: { bridge: { postMessage() {} } } };
    vm.runInNewContext(OPEN_AT_SCRIPT, { window });
    return window;
}

console.log('\n1. WEB');
{
    const w = run('https://nalammesh.example/opd?patient=3#vitals', 'browser');
    check('a browser keeps the address it loaded', w.calls.length === 0 && !(OPEN_AT_KEY in w), JSON.stringify(w.calls));
}

console.log('\n2. APPS');
for (const as of ['android', 'ios'] as const) {
    const origin = as === 'android' ? 'http://localhost' : 'capacitor://localhost';
    const w = run(`${origin}/opd?patient=3#vitals`, as);
    check(`${as}: the address moves to "/" before the page hydrates`,
        w.calls.length === 1 && w.calls[0][0] === null && w.calls[0][2] === '/', JSON.stringify(w.calls));
    check(`${as}: the screen's address is kept, with its query and hash`, w[OPEN_AT_KEY] === '/opd?patient=3#vitals', String(w[OPEN_AT_KEY]));
}
{
    const w = run('http://localhost/staff/login?signout=1', 'android');
    check('a nested screen with a query is kept whole', w[OPEN_AT_KEY] === '/staff/login?signout=1', String(w[OPEN_AT_KEY]));
    const slash = run('capacitor://localhost/facilities/', 'ios');
    check('a trailing slash is dropped (Next routes /facilities, not /facilities/)', slash[OPEN_AT_KEY] === '/facilities', String(slash[OPEN_AT_KEY]));
}

console.log('\n3. HOME');
for (const href of ['http://localhost/', 'http://localhost/index.html', 'capacitor://localhost/?lang=mr']) {
    const w = run(href, href.startsWith('capacitor') ? 'ios' : 'android');
    check(`${href} is left alone`, w.calls.length === 0 && !(OPEN_AT_KEY in w), JSON.stringify(w.calls));
}

console.log('\n4. SAFE');
{
    const throwing = run('http://localhost/opd', 'android', { replaceState: () => { throw new Error('denied'); } });
    check('a history that refuses the change does not break the page, and keeps nothing (the fallback opens the screen)',
        !(OPEN_AT_KEY in throwing));

    const g = globalThis as unknown as { window?: Record<string, unknown> };
    g.window = { [OPEN_AT_KEY]: '/opd?patient=3' };
    check('the router gets the kept address once', takeOpenAt() === '/opd?patient=3' && takeOpenAt() === null);
    g.window = { [OPEN_AT_KEY]: '//elsewhere.example/phish' };
    check('an address that would leave the app is dropped', takeOpenAt() === null);
    g.window = { [OPEN_AT_KEY]: 'https://elsewhere.example/' };
    check('an absolute address is dropped', takeOpenAt() === null);
    g.window = {};
    check('nothing kept, nothing to open', takeOpenAt() === null);
    delete g.window;
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nEvery check passed.');
process.exit(failures ? 1 : 0);
