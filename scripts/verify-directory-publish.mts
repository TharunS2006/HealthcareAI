/**
 * Staff directory edits — `npx tsx scripts/verify-directory-publish.mts`
 *
 * The relay owns the staff directory (stores/directoryStore.ts). A Super
 * Admin's edit is sent to the relay and applied on this device only once the
 * relay accepts it — a deactivation that exists on one phone protects nothing,
 * and the lost-device runbook (docs/OPERATIONS_RUNBOOK.md §5) depends on it.
 *
 *   1. UNREACHABLE  no answer, or a relay error: nothing changes here or in
 *                   other tabs, and the result says the relay was not reached
 *   2. REFUSED      the relay says no: nothing changes, and its reason is kept
 *   3. NO SESSION   signed in offline, or the token refused: nothing is sent or
 *                   changed, and the result says to sign in to the network
 *   4. ACKED        the relay accepts: this device's copy changes, other tabs
 *                   are told, and the result says it is saved
 *   5. SCREEN       the admin screen shows each answer — never "saved" for a
 *                   change the relay did not take
 *   6. PIN HASH     a record that says nothing about the PIN (the relay's
 *                   Staff-ID sign-in answer) keeps the hash this device holds,
 *                   so offline sign-in still works afterwards
 *   7. PIN ON EDIT  an edit that sets no PIN sends no hash (the relay would
 *                   take a stale one as a PIN reset and lift a lockout), and
 *                   this device keeps the hash it holds
 *   8. NO ANSWER    the request went but no answer came in time: "not
 *                   confirmed", never "cannot be reached"
 */

import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';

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
Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });
// HTTP to the relay, never a socket dialling localhost:3001.
process.env.NEXT_PUBLIC_MESH_TRANSPORT = 'http';
process.env.NEXT_PUBLIC_MESH_URL = 'http://relay.test';

type Call = { url: string; auth: string | null; body: any };
const calls: Call[] = [];
let relay: (call: Call) => Response | Promise<Response> = () => { throw new TypeError('fetch failed'); };
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), auth: new Headers(init?.headers).get('authorization'), body: JSON.parse(String(init?.body ?? 'null')) };
    calls.push(call);
    return relay(call);
}) as typeof fetch;

const { useDirectoryStore } = await import('../stores/directoryStore');
const { useAuthStore } = await import('../stores/authStore');
const { wireOf } = await import('../lib/referrals/transport');
const { getUsers, saveUser } = await import('../lib/db');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');
const { signInWithStaffId } = await import('../lib/auth/signIn');
const { notTaken } = await import('../lib/auth/directoryWords');

// Another tab of the app on this device.
const otherTab: any[] = [];
const channel = new BroadcastChannel('nalammesh-sync');
channel.onmessage = (event: MessageEvent) => otherTab.push(event.data);
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
/** Wait for the other tab to hear something, up to two seconds. */
const heard = async () => {
    for (const end = Date.now() + 2000; otherTab.length === 0 && Date.now() < end;) await settle();
};

const admin = SEED_USERS.find(u => u.role === 'SUPER_ADMIN')!;
const anm = SEED_USERS.find(u => u.id === 'u-anm-kothi')!;
for (const u of SEED_USERS) await saveUser(u);
await useDirectoryStore.getState().load();

const signInAdmin = () => useAuthStore.getState().login({
    userId: admin.id, name: admin.name, role: admin.role, staffId: admin.staffId,
    facilityId: null, facilityName: 'District', facilityType: null,
    token: 'admin-token', tokenExpiresAt: Date.now() + 3_600_000,
});
signInAdmin();
const actor = () => wireOf(useAuthStore.getState().session)!;
const stored = async (id: string) => (await getUsers()).find(u => u.id === id);
const onScreen = (id: string) => useDirectoryStore.getState().users.find(u => u.id === id);
const reply = (status: number, body: object = {}) => () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A deactivation, the change the lost-device runbook depends on. */
const deactivated = { ...anm, active: false };

print('\n1. UNREACHABLE');
for (const [label, answer] of [
    ['no answer at all', () => { throw new TypeError('fetch failed'); }],
    ['a relay error (503)', reply(503, { error: 'store unavailable' })],
    ['something else on the relay\'s port (404)', reply(404)],
] as const) {
    relay = answer;
    otherTab.length = 0;
    const result = await useDirectoryStore.getState().upsert(deactivated, actor());
    await settle();
    check(`${label} → not saved, and the result says the relay was not reached`, !result.ok && result.kind === 'UNREACHABLE', JSON.stringify(result));
    check('…this device\'s stored copy is unchanged (still active)', (await stored(anm.id))?.active === true);
    check('…and so is the copy on screen', onScreen(anm.id)?.active === true);
    check('…and other tabs heard nothing', otherTab.length === 0, JSON.stringify(otherTab));
}

print('\n2. REFUSED');
relay = reply(403, { error: 'Only the Super Admin may change users' });
let result = await useDirectoryStore.getState().upsert(deactivated, actor());
await settle();
check('the relay refuses → not saved, with the relay\'s own reason', !result.ok && result.kind === 'REFUSED' && result.reason === 'Only the Super Admin may change users', JSON.stringify(result));
check('…nothing changed here or in other tabs', (await stored(anm.id))?.active === true && onScreen(anm.id)?.active === true && otherTab.length === 0);
relay = reply(409, { error: 'Waiting for another change', retry: true });
result = await useDirectoryStore.getState().upsert(deactivated, actor());
check('a "retry shortly" answer is not saved either, and says why', !result.ok && result.kind === 'REFUSED' && /Waiting/.test(result.reason), JSON.stringify(result));
check('…nothing changed', (await stored(anm.id))?.active === true);

print('\n3. NO NETWORK SESSION');
const before = calls.length;
result = await useDirectoryStore.getState().upsert(deactivated, { ...actor(), token: null });
check('signed in offline (no token) → nothing is sent', calls.length === before);
check('…not saved, and told to sign in to the network', !result.ok && result.kind === 'NEEDS_SIGN_IN', JSON.stringify(result));
relay = reply(401, { error: 'Session expired' });
result = await useDirectoryStore.getState().upsert(deactivated, actor());
check('the relay no longer accepts the token → not saved, told to sign in (not "cannot be reached")', !result.ok && result.kind === 'NEEDS_SIGN_IN', JSON.stringify(result));
check('…nothing changed', (await stored(anm.id))?.active === true && onScreen(anm.id)?.active === true);
signInAdmin();

print('\n4. ACKED');
relay = reply(200, { ok: true });
otherTab.length = 0;
result = await useDirectoryStore.getState().upsert(deactivated, actor());
await heard();
const sent = calls.at(-1)!;
check('the change went to the relay\'s directory, as the Super Admin', sent.url === 'http://relay.test/api/users/publish' && sent.auth === 'Bearer admin-token' && sent.body?.user?.active === false, JSON.stringify(sent));
check('the relay accepts → saved', result.ok && result.storedHere === true, JSON.stringify(result));
check('…this device\'s stored copy is deactivated', (await stored(anm.id))?.active === false);
check('…and the copy on screen', onScreen(anm.id)?.active === false);
check('…and other tabs are told, after the relay accepted', otherTab.some(m => m.kind === 'user' && m.user.id === anm.id && m.user.active === false), JSON.stringify(otherTab));

print('\n5. SCREEN');
const inEnglish = (en: string) => en;
const unreachable = notTaken({ ok: false, kind: 'UNREACHABLE' }, inEnglish);
check('the unreachable message says what happened and what to do', /^Not saved\./.test(unreachable) && /could not be reached/.test(unreachable) && /Try again when connected/.test(unreachable), unreachable);
const refusedBecause = notTaken({ ok: false, kind: 'REFUSED', reason: 'Only the Super Admin may change users' }, inEnglish);
check('the refusal message carries the relay\'s reason', /^Not saved\./.test(refusedBecause) && refusedBecause.endsWith('Only the Super Admin may change users'), refusedBecause);
const signInFirst = notTaken({ ok: false, kind: 'NEEDS_SIGN_IN' }, inEnglish);
check('without a network session it says to enter the PIN again', /^Not saved\./.test(signInFirst) && /Enter your PIN again when connected/.test(signInFirst), signInFirst);
const page = readFileSync(new URL('../app/admin/page.tsx', import.meta.url), 'utf8');
// Two forms save here: a member of staff, and a facility.
const answers = page.match(/if \(!result\.ok\) return setWrong\(\{ field: 'save', text: notTaken\(result, say\) \}\);\s*toast\.success\(say\(`[^`]* saved on the network`/g) ?? [];
check('both forms on the admin screen look at the answer first, and stay open with the reason', answers.length === 2, `${answers.length} found`);
check('…and "saved" always says where: on the network', (page.match(/toast\.success\(say\(`[^`]*`/g) ?? []).every(m => /on the network`$/.test(m)));

print('\n6. PIN HASH');
// What the relay's Staff-ID sign-in returns: the public record, without a hash.
const { pinHash: _hash, ...publicAnm } = anm;
check('this device holds the ANM\'s PIN hash to begin with', Boolean((await stored(anm.id))?.pinHash));
await useDirectoryStore.getState().upsert(anm, actor()); // reactivate, through the relay
relay = reply(200, { token: 'anm-token', expiresAt: Date.now() + 3_600_000, user: publicAnm });
const online = await signInWithStaffId(anm.staffId, DEMO_PIN, useDirectoryStore.getState().users);
check('the ANM signs in by Staff ID online', online.ok && online.mode === 'NETWORK', JSON.stringify(online));
const kept = await useDirectoryStore.getState().ingest(online.ok ? online.user : (publicAnm as typeof anm));
check('…the sign-in page keeps the account, and the store says it was stored', kept === true);
check('…with the PIN hash this device already held, on disk and on screen',
    (await stored(anm.id))?.pinHash === anm.pinHash && onScreen(anm.id)?.pinHash === anm.pinHash, String((await stored(anm.id))?.pinHash));
relay = () => { throw new TypeError('fetch failed'); };
const offline = await signInWithStaffId(anm.staffId, DEMO_PIN, useDirectoryStore.getState().users);
check('…so the next sign-in, with no network, works offline — not "No PIN has been set"', offline.ok && offline.mode === 'OFFLINE', JSON.stringify(offline));

// Production: nothing on screen until load() answers, so the stored copy is asked.
useDirectoryStore.setState({ users: [] });
await useDirectoryStore.getState().ingest(publicAnm as typeof anm);
check('with nothing on screen yet, the stored hash is still kept', (await stored(anm.id))?.pinHash === anm.pinHash);

const rehashed = { ...anm, pinHash: 'pbkdf2-sha256$600000$bmV3$bmV3' };
await useDirectoryStore.getState().ingest(rehashed);
check('a record with a new hash replaces the old one', (await stored(anm.id))?.pinHash === rehashed.pinHash);
await useDirectoryStore.getState().ingest({ ...publicAnm, pinHashWithheld: true } as typeof anm);
const withheld = await stored(anm.id);
check('a record that says the hash is withheld drops it, as the relay intends', !withheld?.pinHash && withheld?.pinHashWithheld === true, JSON.stringify(withheld));
await useDirectoryStore.getState().ingest(publicAnm as typeof anm);
const still = await stored(anm.id);
check('…and a later record saying nothing keeps it withheld (offline sign-in explains why, not "No PIN has been set")',
    !still?.pinHash && still?.pinHashWithheld === true, JSON.stringify(still));

print('\n7. PIN ON EDIT');
{
    const { editForRelay } = await import('../stores/directoryStore');
    signInAdmin();
    await useDirectoryStore.getState().load();
    const held = (await stored(anm.id))!;
    // A stale hash on this device: the relay has since set a new PIN, or locked the account.
    const onThisDevice = { ...held, pinHash: 'pbkdf2-sha256$600000$c3RhbGU$c3RhbGU', pinHashWithheld: true as const };
    const plain = editForRelay({ ...onThisDevice, active: false }, null);
    check('an edit with no new PIN carries no hash and no "withheld" flag', !('pinHash' in plain) && !('pinHashWithheld' in plain) && plain.active === false, JSON.stringify(plain));
    const reset = editForRelay(onThisDevice, 'pbkdf2-sha256$600000$bmV3$bmV3');
    check('…one with a new PIN carries only the new hash', reset.pinHash === 'pbkdf2-sha256$600000$bmV3$bmV3' && !('pinHashWithheld' in reset));
    relay = reply(200, { ok: true });
    const r = await useDirectoryStore.getState().upsert(editForRelay({ ...held, active: false }, null), actor());
    const body = calls.at(-1)!.body?.user ?? {};
    check('the request sends no PIN hash, so the relay keeps its own', r.ok && body.active === false && !('pinHash' in body) && !('pinHashWithheld' in body), JSON.stringify(body));
    check('…and this device keeps the hash it held, for offline sign-in', (await stored(anm.id))?.pinHash === held.pinHash && onScreen(anm.id)?.pinHash === held.pinHash, String((await stored(anm.id))?.pinHash));
    check('the admin screen sends its edits through editForRelay, with a hash only for a PIN typed now',
        /upsert\(editForRelay\(u, pin \? await hashPin\(pin\) : null\), wireOf\(session\)!\)/.test(page) && !/u\.pinHash = /.test(page));
}

print('\n8. NO ANSWER');
{
    relay = () => { throw new DOMException('The operation was aborted', 'AbortError'); };
    signInAdmin();
    const prior = (await stored(anm.id))?.active;
    const r = await useDirectoryStore.getState().upsert({ ...anm, active: !prior }, actor());
    check('the request timed out waiting → "no answer", not "cannot be reached"', !r.ok && r.kind === 'NO_ANSWER', JSON.stringify(r));
    check('…nothing changed on this device', (await stored(anm.id))?.active === prior && onScreen(anm.id)?.active === prior);
    const text = r.ok ? '' : notTaken(r, inEnglish);
    check('the message says it is not confirmed and may have reached the network, never that it failed',
        /^Not confirmed/.test(text) && /may or may not have been made/.test(text) && !/could not be reached/.test(text), text);
    relay = () => { throw new TypeError('fetch failed'); };
    const never = await useDirectoryStore.getState().upsert({ ...anm, active: false }, actor());
    check('a request that could not be made at all is still "cannot be reached"', !never.ok && never.kind === 'UNREACHABLE', JSON.stringify(never));
}

channel.close();
print('');
if (failures) print(`${failures} check(s) FAILED`);
else print('All checks passed — a staff change counts as saved only when the network relay has it.\n');
// The transport's BroadcastChannel would keep the process alive.
process.exit(failures ? 1 : 0);
