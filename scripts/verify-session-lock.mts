/**
 * Inactivity lock and the queue's figures — `npm run verify:session-lock`
 *
 *   1. CLOCK     NEXT_PUBLIC_SESSION_IDLE_MINUTES is read safely (default 15,
 *                0 = off); "idle" means exactly the limit or more
 *   2. ACTIVITY  use of the tab moves the clock, survives a reload through
 *                sessionStorage, and does not count while the TV display has
 *                paused it — and the end of the pause is announced
 *   3. SESSION   lock keeps the session and its token, survives in storage,
 *                and only an unlock (or sign-out) clears it
 *   4. UNLOCK    the relay answers first and its refusal is final; offline the
 *                device's own copy of the PIN hash decides; a user whose hash
 *                the device does not hold cannot unlock offline
 *   5. QUEUE     the OPD figures come from the tokens' timestamps — nothing
 *                invented — and the waiting-room TV shows initials, not names
 *   6. PIN FIELDS every PIN input in app/ and components/ takes 8 digits: a
 *                new PIN may be 6 to 8, and the session lock and the network
 *                re-sign-in once stopped at 6, locking those users out there
 */

import 'fake-indexeddb/auto';

const print = console.log.bind(console);
let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) print(` PASS ${label}`);
    else {
        failures += 1;
        print(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
for (const level of ['info', 'warn', 'error', 'log'] as const) console[level] = () => {};

class MemoryStorage {
    private data = new Map<string, string>();
    getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null; }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
    removeItem(key: string) { this.data.delete(key); }
    clear() { this.data.clear(); }
    key(i: number) { return Array.from(this.data.keys())[i] ?? null; }
    get length() { return this.data.size; }
}
const session = new MemoryStorage();
const local = new MemoryStorage();
Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });

type Call = { url: string; body: any };
const calls: Call[] = [];
let relay: (call: Call) => Response | Promise<Response> = () => { throw new TypeError('fetch failed'); };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), body: JSON.parse(String(init?.body ?? 'null')) };
    calls.push(call);
    return relay(call);
}) as typeof fetch;

const idle = await import('../lib/auth/idleLock');
const { useAuthStore } = await import('../stores/authStore');
const { unlockWithPin, signInWithStaffId } = await import('../lib/auth/signIn');
const { hashPin, verifyPin, pinProblem, PIN_ITERATIONS } = await import('../lib/auth/pin');
const { queueStats, minutesWaiting, maskedName } = await import('../lib/queue/stats');

// A window that records the resume announcement — all lib/auth/idleLock.ts
// needs of one. Defined after the imports: react-hot-toast (through lib/db)
// takes any global window to mean a full browser with a document.
const dispatched: string[] = [];
Object.defineProperty(globalThis, 'window', {
    value: { dispatchEvent: (e: Event) => { dispatched.push(e.type); return true; }, location: { hostname: 'localhost', protocol: 'http:' } },
    configurable: true,
});

// ── 1. clock ────────────────────────────────────────────────────────────────
print('\n1. CLOCK');
check('unset → 15 minutes', idle.idleLockMinutes(undefined) === 15);
check('blank → 15 minutes', idle.idleLockMinutes('  ') === 15);
check('"0" → 0, locking off', idle.idleLockMinutes('0') === 0);
check('"5" → 5', idle.idleLockMinutes('5') === 5);
check('nonsense → the default, not NaN', idle.idleLockMinutes('soon') === 15);
check('negative → the default', idle.idleLockMinutes('-3') === 15);
check('the build default is 15 minutes', idle.IDLE_LOCK_MS === 15 * 60_000, String(idle.IDLE_LOCK_MS));
const T = 1_700_000_000_000;
const LIMIT = 15 * 60_000;
check('one millisecond short of the limit is not idle', !idle.isIdle(T, T + LIMIT - 1, LIMIT));
check('exactly the limit is idle', idle.isIdle(T, T + LIMIT, LIMIT));
check('locking off is never idle', !idle.isIdle(T, T + 10 * LIMIT, 0));
check('no recorded activity is not idle (nothing to measure from)', !idle.isIdle(0, T, LIMIT));

// ── 2. activity ─────────────────────────────────────────────────────────────
print('\n2. ACTIVITY');
idle.resetIdleClock(T);
check('reset records the time in memory', idle.readLastActive() === T);
check('…and in sessionStorage, for a reload', session.getItem('nalammesh-last-active') === String(T));
idle.markActive(T + 5_000);
check('activity moves the clock', idle.readLastActive() === T + 5_000);
check('…but storage is written at most every 10 s', session.getItem('nalammesh-last-active') === String(T));
idle.markActive(T + 12_000);
check('…and is written once 10 s have passed', session.getItem('nalammesh-last-active') === String(T + 12_000));
const resume = idle.pauseIdleLock();
check('the TV display pauses the clock', idle.idleLockPaused());
idle.markActive(T + 60 * 60_000);
check('activity during the pause does not count', idle.readLastActive() === T + 12_000);
resume();
check('resuming un-pauses', !idle.idleLockPaused());
check('…and announces it, so the lock checks the clock at once', dispatched.includes(idle.IDLE_RESUME_EVENT));
resume();
check('resuming twice is harmless', !idle.idleLockPaused() && dispatched.filter(e => e === idle.IDLE_RESUME_EVENT).length === 1);
const outer = idle.pauseIdleLock();
const inner = idle.pauseIdleLock();
inner();
check('two pauses need two resumes', idle.idleLockPaused());
outer();
check('…and then the clock runs', !idle.idleLockPaused());
idle.clearIdleClock();
check('sign-out forgets the clock', idle.readLastActive() === 0 && session.getItem('nalammesh-last-active') === null);

// ── 3. session ──────────────────────────────────────────────────────────────
print('\n3. SESSION');
const store = useAuthStore.getState();
store.login({
    userId: 'u-anm-kothi', name: 'Asha Test', role: 'ANM', staffId: 'ANM-01',
    facilityId: 'sc-kothi', facilityName: 'Sub Centre Pemgiri', facilityType: 'SC',
    token: 'tok', tokenExpiresAt: Date.now() + 3_600_000,
});
check('signing in starts the idle clock', idle.readLastActive() > 0);
useAuthStore.getState().lock();
let s = useAuthStore.getState().session;
check('lock marks the session locked', s?.locked === true);
check('…and keeps the session and its token (sync carries on)', s?.userId === 'u-anm-kothi' && s?.token === 'tok');
const persisted = JSON.parse(session.getItem('nalammesh-staff-session') ?? '{}');
check('the lock is in stored session state, so a reload stays locked', persisted?.state?.session?.locked === true,
    JSON.stringify(persisted).slice(0, 160));
useAuthStore.getState().unlock();
s = useAuthStore.getState().session;
check('unlock clears it', s?.locked === false);
useAuthStore.getState().lock();
useAuthStore.getState().logout();
check('sign-out ends a locked session entirely', useAuthStore.getState().session === null);

// ── 4. unlock ───────────────────────────────────────────────────────────────
print('\n4. UNLOCK');
const pinHash = await hashPin('2468', 1000);
const deviceCopy = {
    id: 'u-anm-kothi', name: 'Asha Test', role: 'ANM', staffId: 'ANM-01', facilityId: 'sc-kothi',
    active: true, pinHash,
} as unknown as Parameters<typeof unlockWithPin>[2];

relay = () => new Response(JSON.stringify({ token: 'fresh', expiresAt: Date.now() + 3_600_000 }), { status: 200 });
let r = await unlockWithPin('u-anm-kothi', '2468', deviceCopy);
check('relay reachable and PIN right → unlocked with a fresh token', r.ok && r.mode === 'NETWORK' && r.token === 'fresh', JSON.stringify(r));
check('…asked about the signed-in user, not anyone else', calls.at(-1)?.body?.userId === 'u-anm-kothi');

relay = () => new Response(JSON.stringify({ error: 'Wrong PIN — 4 attempts left' }), { status: 401 });
r = await unlockWithPin('u-anm-kothi', '2468', deviceCopy);
check("the relay's refusal is final — no fallback to the device's copy", !r.ok && /Wrong PIN/.test(r.message), JSON.stringify(r));

relay = () => { throw new TypeError('fetch failed'); };
r = await unlockWithPin('u-anm-kothi', '2468', deviceCopy);
check('relay unreachable → the device checks its own copy of the hash', r.ok && r.mode === 'OFFLINE', JSON.stringify(r));
r = await unlockWithPin('u-anm-kothi', '1357', deviceCopy);
check('…and refuses a wrong PIN', !r.ok && /Wrong PIN/.test(r.message), JSON.stringify(r));
r = await unlockWithPin('u-dho', '2468', undefined);
check('a user whose hash this device does not hold cannot unlock offline — told to sign out',
    !r.ok && /Sign out/.test(r.message), JSON.stringify(r));
const before = calls.length;
r = await unlockWithPin('u-anm-kothi', '2468', { ...deviceCopy!, active: false });
check('a deactivated account is refused before any network call', !r.ok && calls.length === before, JSON.stringify(r));
r = await unlockWithPin('u-anm-kothi', '12', deviceCopy);
check('a malformed PIN is refused at once', !r.ok && /4 to 8 digits/.test(r.message));

// Offline guessing: five wrong PINs lock the account on this device, each
// further wrong PIN doubles the wait, and waiting does not reset the count.
print('\n4b. OFFLINE LOCKOUT AND NEW-PIN RULES');
local.clear();
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;
relay = () => { throw new TypeError('fetch failed'); };
const messages: string[] = [];
for (let i = 0; i < 5; i++) messages.push(((await unlockWithPin('u-anm-kothi', '1357', deviceCopy)) as { message: string }).message);
check('four wrong PINs count down, the fifth locks for 5 minutes', /1 try left/.test(messages[3]) && /Try again in 5 minutes/.test(messages[4]), messages.join(' | '));
r = await unlockWithPin('u-anm-kothi', '2468', deviceCopy);
check('while locked even the right PIN is refused', !r.ok && /Too many wrong PINs/.test(r.message), JSON.stringify(r));
clock += 5 * 60_000 + 1000;
r = await unlockWithPin('u-anm-kothi', '1357', deviceCopy);
check('after the wait, ONE more wrong PIN locks again — for twice as long', !r.ok && /Try again in 10 minutes/.test(r.message), JSON.stringify(r));
clock += 10 * 60_000 + 1000;
r = await unlockWithPin('u-anm-kothi', '1357', deviceCopy);
check('…and twice as long again', !r.ok && /Try again in 20 minutes/.test(r.message), JSON.stringify(r));
clock += 20 * 60_000 + 1000;
r = await unlockWithPin('u-anm-kothi', '2468', deviceCopy);
check('the right PIN after the wait signs in and clears the count', r.ok && local.getItem('nalammesh-pin-failures:u-anm-kothi') === null, JSON.stringify(r));
Date.now = realNow;

check('a new PIN must be 6 to 8 digits', pinProblem('2468') !== null && pinProblem('123456789') !== null && pinProblem('40718253') === null);
check('one digit repeated is refused', pinProblem('000000') !== null && pinProblem('7777777') !== null);
check('runs up or down are refused', pinProblem('123456') !== null && pinProblem('987654') !== null && pinProblem('890123') !== null);
check('a repeated block is refused', pinProblem('121212') !== null && pinProblem('123123') !== null && pinProblem('45674567') !== null);
check('an ordinary 6-digit PIN is accepted', pinProblem('482913') === null && pinProblem('135790') === null);
const fresh = await hashPin('482913');
check(`new hashes use ${PIN_ITERATIONS.toLocaleString('en-IN')} PBKDF2 rounds`, fresh.split('$')[1] === String(PIN_ITERATIONS) && PIN_ITERATIONS >= 600_000);
check('…and verify', await verifyPin('482913', fresh) && !(await verifyPin('482914', fresh)));
check('a PIN set under the old rule (4 digits, 120,000 rounds) still signs in',
    await verifyPin('2468', await hashPin('2468', 120_000)));

// Staff ID and PIN, on a device that may not know the user yet.
print('\n4c. STAFF-ID SIGN-IN');
local.clear();
relay = () => { throw new TypeError('fetch failed'); };
await signInWithStaffId('ANM-01', '1357', [deviceCopy!]);
await signInWithStaffId('ANM-01', '1357', [deviceCopy!]);
const countedOffline = JSON.parse(local.getItem('nalammesh-pin-failures:u-anm-kothi') ?? 'null')?.count;
check('two wrong PINs by Staff ID offline are counted on this device', countedOffline === 2, String(countedOffline));
// What the relay sends back: the public record, with no PIN hash.
const { pinHash: _hidden, ...publicCopy } = deviceCopy as unknown as Record<string, unknown>;
relay = () => new Response(JSON.stringify({ token: 'by-id', expiresAt: Date.now() + 3_600_000, user: publicCopy }), { status: 200 });
const byId = await signInWithStaffId(' anm-01 ', '2468', [deviceCopy!]);
check('a network sign-in by Staff ID signs in with the relay\'s token', byId.ok && byId.mode === 'NETWORK' && byId.token === 'by-id', JSON.stringify(byId));
check('…and clears this device\'s wrong-PIN count, as a sign-in by name does',
    local.getItem('nalammesh-pin-failures:u-anm-kothi') === null, String(local.getItem('nalammesh-pin-failures:u-anm-kothi')));

// ── 5. queue ────────────────────────────────────────────────────────────────
print('\n5. QUEUE');
const now = new Date(2026, 9, 10, 12, 0, 0);
const at = (h: number, m: number, day = 10) => new Date(2026, 9, day, h, m, 0).toISOString();
const tokens = [
    { status: 'COMPLETED', registeredAt: at(9, 0), calledAt: at(9, 20), completedAt: at(9, 35), consultingDoctor: 'Dr A' },
    { status: 'COMPLETED', registeredAt: at(9, 30), calledAt: at(10, 10), completedAt: at(10, 25), consultingDoctor: 'Dr B' },
    { status: 'IN_CONSULTATION', registeredAt: at(10, 0), calledAt: at(10, 30), consultingDoctor: 'Dr A' },
    { status: 'WAITING', registeredAt: at(11, 0) },
    { status: 'COMPLETED', registeredAt: at(9, 0, 9), calledAt: at(9, 50, 9), completedAt: at(10, 0, 9), consultingDoctor: 'Dr C' },
] as Parameters<typeof queueStats>[0];
const stats = queueStats(tokens, now);
check('consulted today counts only today\'s completed tokens', stats.consultedToday === 2, String(stats.consultedToday));
check('average wait is registration → call, over today\'s called tokens ((20+40+30)/3 = 30)', stats.averageWaitMinutes === 30, String(stats.averageWaitMinutes));
check('longest wait includes someone still waiting (60 min since 11:00)', stats.longestWaitMinutes === 60, String(stats.longestWaitMinutes));
check('doctors are counted once each, today only', stats.doctorsToday === 2, String(stats.doctorsToday));
const empty = queueStats([], now);
check('an empty day has no figures to invent: zero consulted, no averages',
    empty.consultedToday === 0 && empty.averageWaitMinutes === null && empty.longestWaitMinutes === null && empty.doctorsToday === null,
    JSON.stringify(empty));
check('a token waiting 45 minutes shows 45', minutesWaiting({ registeredAt: at(11, 15) }, now) === 45);
check('a bad timestamp shows nothing rather than NaN', minutesWaiting({ registeredAt: 'not a date' }, now) === null);

check('TV: three names → first name and initials', maskedName('Sunita Ramdas Kowe') === 'Sunita R. K.', maskedName('Sunita Ramdas Kowe'));
check('TV: one name is left as it is', maskedName('Lakshmi') === 'Lakshmi');
check('TV: extra spaces are ignored', maskedName('  Ravi   Thorat ') === 'Ravi T.', maskedName('  Ravi   Thorat '));
const devanagari = maskedName('सुनीता क्षीरसागर');
check('TV: a Devanagari initial is a whole letter, never a dangling half-letter (virama)',
    devanagari.startsWith('सुनीता ') && devanagari.endsWith('.') && !devanagari.includes('\u094D.'), devanagari);

// ── 6. PIN fields ───────────────────────────────────────────────────────────
// Read from the source, not a browser: every <input> that is type="password"
// with inputMode="numeric" is a PIN field (the citizen OTP and ABHA fields are
// type="text" and are not).
print('\n6. PIN FIELDS');
{
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const ROOT = new URL('..', import.meta.url).pathname;
    const tsx = (dir: string): string[] => readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? tsx(path) : path.endsWith('.tsx') ? [path] : [];
    });
    const fields: Array<{ where: string; tag: string }> = [];
    for (const file of [...tsx(join(ROOT, 'app')), ...tsx(join(ROOT, 'components'))]) {
        const text = readFileSync(file, 'utf8');
        for (const m of text.matchAll(/<input\b[\s\S]*?\/>/g)) {
            if (!/type="password"/.test(m[0]) || !/inputMode="numeric"/.test(m[0])) continue;
            fields.push({ where: `${relative(ROOT, file)}:${text.slice(0, m.index).split('\n').length}`, tag: m[0] });
        }
    }
    const where = fields.map(f => f.where).join(', ');
    const expected = ['components/auth/SessionLock.tsx', 'components/auth/NetworkSignIn.tsx', 'app/staff/login/page.tsx', 'app/admin/page.tsx'];
    check('the scan finds the PIN fields (sign-in by name and by Staff ID, session lock, network re-sign-in, Super Admin)',
        fields.length >= 5 && expected.every(file => fields.some(f => f.where.startsWith(`${file}:`))), where);
    const capped = fields.filter(({ tag }) => {
        const max = /maxLength=\{\s*(\d+)\s*\}/.exec(tag);
        if (/maxLength=/.test(tag) && !max) return true; // a computed cap cannot be checked here
        if (max && Number(max[1]) < 8) return true;
        const pattern = /pattern="([^"]*)"/.exec(tag);
        if (pattern && !new RegExp(`^(?:${pattern[1]})$`).test('12345678')) return true;
        // Trimming the typed text caps it as surely as maxLength does.
        return [...tag.matchAll(/(?:slice|substring)\(\s*0\s*,\s*(\d+)\s*\)/g)].some(t => Number(t[1]) < 8);
    });
    check('every PIN field takes 8 digits — none stops at 6', capped.length === 0, capped.map(f => f.where).join(', '));
}

print('');
if (failures) {
    print(`${failures} check(s) FAILED`);
    process.exit(1);
}
print('All checks passed — idle sessions lock and unlock only with the PIN, and the queue shows real figures.\n');
