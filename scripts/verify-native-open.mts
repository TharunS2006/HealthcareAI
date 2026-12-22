/**
 * Opening the apps at a deep address — `npm run verify:native-open`
 *
 *   1. WEB        in a browser the script in <head> changes nothing: every
 *                 screen is served its own HTML there
 *   2. APPS       in the Android and iOS apps, a deep address moves to "/"
 *                 before Next reads it, and is kept, query and hash included
 *   3. HOME       the home screen's own address is left alone
 *   4. SAFE       only an address inside the app is handed to the router, and
 *                 a failure in the script never breaks the page
 *   5. NO LOOP    a screen that loads the page again instead of rendering (an
 *                 address with no screen) is not opened a second time, while a
 *                 screen that rendered opens again whenever the page reloads
 *   6. ASK FIRST  the app checks it has a screen before navigating there: its
 *                 data file, <path>.txt, must load; a 404 (Android) or a
 *                 failed request (iOS) means no such screen
 *
 * lib/native/openAt.ts explains why (Capacitor serves the home screen's HTML
 * for every extensionless path). The emulator and simulator runs
 * (scripts/mobile/android-smoke.mjs, ios-smoke.mjs) check the same in the real
 * apps: screens opened at their own address render without a hydration error,
 * and an address with no screen ends on the home screen.
 */

import vm from 'node:vm';
const { OPEN_AT_SCRIPT, OPEN_AT_KEY, OPEN_AT_PENDING_KEY, OPEN_AT_PENDING_MS, takeOpenAt, settleOpenAt, screenExists } = await import('../lib/native/openAt');

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

type Fake = Record<string, unknown> & { calls: unknown[][] };
type Storage = { data: Map<string, string>; getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

/** sessionStorage, in memory: one per web view, kept across the page's loads. */
function memoryStorage(): Storage {
    const data = new Map<string, string>();
    return {
        data,
        getItem: key => (data.has(key) ? data.get(key)! : null),
        setItem: (key, value) => { data.set(key, String(value)); },
        removeItem: key => { data.delete(key); },
    };
}

interface RunOptions {
    history?: { replaceState: (...args: unknown[]) => void };
    /** The web view's sessionStorage; 'throws' when reading it fails. */
    storage?: Storage | 'throws';
    /** The clock, in ms. */
    now?: number;
}

/** Runs the script against a fake window at `href`, as Android, iOS or a browser. */
function run(href: string, as: 'android' | 'ios' | 'browser', options: RunOptions = {}): Fake {
    const url = new URL(href);
    const calls: unknown[][] = [];
    const window: Fake = {
        calls,
        location: { pathname: url.pathname, search: url.search, hash: url.hash },
        history: options.history ?? { replaceState: (...args: unknown[]) => { calls.push(args); } },
    };
    if (options.storage === 'throws') {
        Object.defineProperty(window, 'sessionStorage', { get() { throw new Error('SecurityError'); } });
    } else {
        window.sessionStorage = options.storage ?? memoryStorage();
    }
    if (as === 'android') window.androidBridge = { postMessage() {} };
    if (as === 'ios') window.webkit = { messageHandlers: { bridge: { postMessage() {} } } };
    const now = options.now ?? 1_000_000;
    vm.runInNewContext(OPEN_AT_SCRIPT, { window, Date: { now: () => now } });
    return window;
}

const note = (storage: Storage) => JSON.parse(storage.getItem(OPEN_AT_PENDING_KEY) ?? 'null') as { path: string; at: number } | null;

console.log('\n1. WEB');
{
    const storage = memoryStorage();
    const w = run('https://nalammesh.example/opd?patient=3#vitals', 'browser', { storage });
    check('a browser keeps the address it loaded, and notes nothing',
        w.calls.length === 0 && !(OPEN_AT_KEY in w) && storage.data.size === 0, JSON.stringify(w.calls));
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
    const storage = memoryStorage();
    const w = run(href, href.startsWith('capacitor') ? 'ios' : 'android', { storage });
    check(`${href} is left alone`, w.calls.length === 0 && !(OPEN_AT_KEY in w) && storage.data.size === 0, JSON.stringify(w.calls));
}

console.log('\n4. SAFE');
{
    const throwing = run('http://localhost/opd', 'android', { history: { replaceState: () => { throw new Error('denied'); } } });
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
    let settled = true;
    try { settleOpenAt(); } catch { settled = false; }
    check('clearing the note without sessionStorage does not throw', settled);
    delete g.window;
}

console.log('\n5. NO LOOP');
{
    // Next loads an address with no screen in full; Capacitor serves this page again.
    const storage = memoryStorage();
    const first = run('http://localhost/no-such-screen', 'android', { storage, now: 1_000_000 });
    check('the first load hands the screen on and notes its path',
        first[OPEN_AT_KEY] === '/no-such-screen' && note(storage)?.path === '/no-such-screen' && note(storage)?.at === 1_000_000,
        `${String(first[OPEN_AT_KEY])}, ${JSON.stringify(note(storage))}`);
    const again = run('http://localhost/no-such-screen', 'android', { storage, now: 1_000_400 });
    check('loading again with the path still noted stays on the home screen: the address moves to "/", nothing is handed on',
        again.calls.length === 1 && again.calls[0][2] === '/' && !(OPEN_AT_KEY in again), `${JSON.stringify(again.calls)}, ${String(again[OPEN_AT_KEY])}`);
    check('and the note is cleared, so opening that screen later tries once more', note(storage) === null, JSON.stringify(note(storage)));
    const later = run('http://localhost/no-such-screen', 'android', { storage, now: 1_500_000 });
    check('a later attempt is handed on, once', later[OPEN_AT_KEY] === '/no-such-screen' && note(storage)?.path === '/no-such-screen');
}
{
    const storage = memoryStorage();
    run('capacitor://localhost/opd?patient=3', 'ios', { storage, now: 1_000_000 });
    const g = globalThis as unknown as { window?: Record<string, unknown> };
    g.window = { sessionStorage: storage };
    settleOpenAt(); // NativeDeepLink: the screen rendered
    delete g.window;
    check('a screen that rendered clears its note', note(storage) === null);
    const reload = run('capacitor://localhost/opd?patient=3', 'ios', { storage, now: 1_005_000 });
    check('and opens again when iOS reloads the page there seconds later', reload[OPEN_AT_KEY] === '/opd?patient=3', String(reload[OPEN_AT_KEY]));
}
{
    const storage = memoryStorage();
    run('http://localhost/opd', 'android', { storage, now: 1_000_000 });
    const other = run('http://localhost/facilities', 'android', { storage, now: 1_000_300 });
    check('a note for another screen does not hold this one back', other[OPEN_AT_KEY] === '/facilities' && note(storage)?.path === '/facilities');
}
{
    const storage = memoryStorage();
    run('http://localhost/opd', 'android', { storage, now: 1_000_000 });
    const query = run('http://localhost/opd?patient=3#vitals', 'android', { storage, now: 1_000_300 });
    check('the note is by path: the same screen with another query is held back too', !(OPEN_AT_KEY in query));
    run('capacitor://localhost/facilities', 'ios', { storage, now: 2_000_000 });
    const slash = run('capacitor://localhost/facilities/', 'ios', { storage, now: 2_000_300 });
    check('and with a trailing slash', !(OPEN_AT_KEY in slash));
}
{
    const storage = memoryStorage();
    run('http://localhost/opd', 'android', { storage, now: 1_000_000 });
    const stale = run('http://localhost/opd', 'android', { storage, now: 1_000_000 + OPEN_AT_PENDING_MS });
    check(`a note ${OPEN_AT_PENDING_MS / 1000} s old no longer stands`, stale[OPEN_AT_KEY] === '/opd');
    run('http://localhost/facilities', 'android', { storage, now: 5_000_000 });
    const clockBack = run('http://localhost/facilities', 'android', { storage, now: 4_000_000 });
    check('nor one from the future (the clock was set back)', clockBack[OPEN_AT_KEY] === '/facilities');
}
{
    const unreadable = memoryStorage();
    unreadable.setItem(OPEN_AT_PENDING_KEY, '{not json');
    const w = run('http://localhost/opd', 'android', { storage: unreadable });
    check('an unreadable note is ignored', w[OPEN_AT_KEY] === '/opd' && note(unreadable)?.path === '/opd');
    const blocked = run('http://localhost/opd', 'android', { storage: 'throws' });
    check('without sessionStorage the screen still opens (unguarded)',
        blocked[OPEN_AT_KEY] === '/opd' && blocked.calls.length === 1, String(blocked[OPEN_AT_KEY]));
}

console.log('\n6. ASK FIRST');
{
    const asked: string[] = [];
    const answer = (status: number) => (async (url: string | URL | Request) => {
        asked.push(String(url));
        return new Response(status === 200 ? '0:{}' : null, { status });
    }) as typeof fetch;
    check('a screen whose data loads exists', await screenExists('/opd?patient=3#vitals', answer(200)));
    check('its data is asked for at <path>.txt, without the query or hash', asked.at(-1) === '/opd.txt', asked.at(-1));
    check('a nested screen is asked for at its own path', (await screenExists('/staff/login', answer(200))) && asked.at(-1) === '/staff/login.txt', asked.at(-1));
    check('a 404 (Android) is no screen', !(await screenExists('/no-such-screen', answer(404))));
    const failing = (async () => { throw new TypeError('Load failed'); }) as typeof fetch;
    check('a failed request (iOS) is no screen', !(await screenExists('/no-such-screen', failing)));
    const before = asked.length;
    check('the home screen is there without asking', (await screenExists('/', answer(404))) && asked.length === before);
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nEvery check passed.');
process.exit(failures ? 1 : 0);
