/**
 * On-device encryption — `npm run verify:vault`
 *
 * The vault (lib/security/vault.ts) seals every record that names a patient
 * before it reaches IndexedDB, and the key lives in memory only. Each way that
 * could quietly fail is checked here, against fake-indexeddb and the real
 * relay endpoints (in-process):
 *
 *   1. NO VAULT YET   a fresh device stores as before
 *   2. SET UP         the first PIN-proven sign-in makes the vault; records
 *                     already stored are sealed; new ones are sealed as written;
 *                     no patient's name is left readable at rest
 *   3. RELOAD         the key is gone: nothing is read or written (never in
 *                     the clear) until the PIN opens it; a wrong PIN does not
 *   4. SIGN-OUT       forgets the key
 *   5. COLLEAGUE      a colleague who has used the device opens it for a new
 *                     user, who then has a copy of their own
 *   6. WHO GETS ONE   no copy is kept for a district officer or another
 *                     facility's staff (a copy is as guessable as a PIN hash)
 *   7. PIN CHANGED    the old copy stops working; a new one replaces it
 *   8. TAMPERING      a sealed row moved to another id or store, or altered,
 *                     does not open
 *   9. FORGETTING     a deactivated user's copy is removed — never the last,
 *                     even when two are deactivated at once
 *  10. RECOVERY       the relay holds a recovery copy and opens it only for
 *                     the device's facility or a district role, with a token
 *  11. TRUST          no recovery copy is sent to a key fetched over plain
 *                     HTTP from another machine, unless the build pins it,
 *                     and the key's id is worked out, never taken on trust
 *  12. START OVER     a device nobody signed in can open is cleared and set up
 *                     for its new user — never while anything waits to upload,
 *                     never by another facility's staff, and not while a
 *                     colleague posted there can open it
 *  13. EVALUATION     an evaluation build keeps a shared copy, so every demo
 *                     role opens the records; a production build ignores it
 *                     and removes it
 *  14. LOCKED ARRIVALS  an alert that arrives while the records are locked is
 *                     held and counted; nothing is pushed or overwritten from
 *                     a store that has not loaded
 *  15. OTHER TABS     never started over while another tab holds the key, and
 *                     a tab that unwraps the old key meanwhile takes nothing
 */

import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const print = console.log.bind(console);
let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) print(` PASS ${label}`);
    else {
        failures += 1;
        print(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
for (const level of ['info', 'warn', 'error', 'log', 'debug'] as const) console[level] = () => {};
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });
// Node (before 25) has no localStorage; a browser does, and the vault keeps its colleague-PIN limit there.
if (typeof (globalThis as { localStorage?: unknown }).localStorage === 'undefined') {
    const items = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
        getItem: (k: string) => items.get(k) ?? null,
        setItem: (k: string, v: string) => void items.set(k, String(v)),
        removeItem: (k: string) => void items.delete(k),
        clear: () => items.clear(),
        key: (i: number) => [...items.keys()][i] ?? null,
        get length() {
            return items.size;
        },
    };
}

// Web Locks, as every browser and the Android WebView have them. Node 24 has
// its own (CI); older Node has none, so this stands in, for this process only:
// shared and exclusive holds, granted in order; ifAvailable judged at the
// moment of asking; a hold let go only once its callback's promise settles (a
// moment after, as in a browser); a waiting request withdrawn by its signal.
if (!(globalThis.navigator as Navigator & { locks?: unknown }).locks) {
    type LockMode = 'shared' | 'exclusive';
    const heldLocks: LockMode[] = [];
    const lockQueue: { mode: LockMode; grant: () => void }[] = [];
    const lockFits = (mode: LockMode) => (mode === 'shared' ? !heldLocks.includes('exclusive') : heldLocks.length === 0);
    const pumpLocks = () => {
        while (lockQueue.length > 0 && lockFits(lockQueue[0].mode)) {
            const next = lockQueue.shift()!;
            heldLocks.push(next.mode);
            next.grant();
        }
    };
    const aborted = () => new DOMException('The request was withdrawn', 'AbortError');
    Object.defineProperty(globalThis.navigator, 'locks', {
        configurable: true,
        value: {
            async request(name: string, options: { mode?: LockMode; ifAvailable?: boolean; signal?: AbortSignal }, callback: (lock: object | null) => unknown) {
                const mode = options.mode ?? 'exclusive';
                if (options.signal?.aborted) throw aborted();
                if (options.ifAvailable && !(lockQueue.length === 0 && lockFits(mode))) return callback(null);
                await new Promise<void>((grant, refuse) => {
                    const entry = { mode, grant };
                    lockQueue.push(entry);
                    options.signal?.addEventListener('abort', () => {
                        const at = lockQueue.indexOf(entry);
                        if (at < 0) return; // already granted: the callback's promise lets it go
                        lockQueue.splice(at, 1);
                        refuse(aborted());
                    });
                    pumpLocks();
                });
                try {
                    return await callback({ name, mode });
                } finally {
                    heldLocks.splice(heldLocks.indexOf(mode), 1);
                    pumpLocks();
                }
            },
        },
    });
}

const SECRET = 'verify-vault-secret-' + 'v'.repeat(24);
const { createRelay } = await import('../server/relay/app');
const { MemoryStore } = await import('../server/relay/store');
const { signToken } = await import('../server/relay/auth');
const relay = createRelay({ store: new MemoryStore(), secret: SECRET });
const server = createServer(relay.app);
await new Promise<void>(res => server.listen(0, '127.0.0.1', () => res()));
const port = (server.address() as AddressInfo).port;
process.env.NEXT_PUBLIC_MESH_URL = `http://127.0.0.1:${port}`;

const realFetch = globalThis.fetch;
const fetched: string[] = [];
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    fetched.push(String(input));
    return realFetch(input, init);
}) as typeof fetch;

const DB = await import('../lib/db');
const V = await import('../lib/security/vault');
// Sections 1–12 are a production build's rules: no shared evaluation copy (section 13 is the evaluation build's).
V.setEvaluationCopiesForTests(false);
const SEED_PATIENTS = (await import('../lib/data/facilities')).seedPatients();
const { openDB } = await import('idb');

const PIN = '2468';
const MO = { userId: 'u-mo-bhamragad', facilityId: 'phc-bhamragad' };
const NURSE = { userId: 'u-test-nurse', facilityId: 'phc-bhamragad' };
const DHO = { userId: 'u-dho', facilityId: null };
const OTHER_MO = { userId: 'u-mo-perimili', facilityId: 'phc-perimili' };
const token = (sub: string, role: string, fac: string | null) => signToken({ sub, role: role as never, fac, name: sub }, SECRET).token;

/** What IndexedDB itself holds, bypassing lib/db.ts. */
async function raw(store: string, key: string): Promise<any> {
    const db = await openDB('nalammesh-rural-db');
    try {
        return await db.get(store, key);
    } finally {
        db.close();
    }
}
async function rawPut(store: string, value: unknown): Promise<void> {
    const db = await openDB('nalammesh-rural-db');
    try {
        await db.put(store, value);
    } finally {
        db.close();
    }
}
async function putVaultMeta(meta: unknown): Promise<void> {
    const db = await openDB('nalammesh-vault');
    try {
        await db.put('meta', meta, 'vault');
    } finally {
        db.close();
    }
}
async function vaultDbRows(): Promise<{ meta: any; wraps: any[] }> {
    const db = await openDB('nalammesh-vault');
    try {
        return { meta: await db.get('meta', 'vault'), wraps: await db.getAll('wraps') };
    } finally {
        db.close();
    }
}
/** A reload: the page's memory goes, IndexedDB stays. */
async function reload(): Promise<void> {
    await V.resetVaultMemoryForTests();
    await DB.closeDB();
    await V.initVault();
}
async function throwsLocked(fn: () => Promise<unknown>): Promise<boolean> {
    try {
        await fn();
        return false;
    } catch (error) {
        // By name too: tab B (section 15) has its own copy of the class.
        return error instanceof V.VaultLockedError || (error as Error)?.name === 'VaultLockedError';
    }
}

const before = { ...SEED_PATIENTS[0], id: 'p-vault-before', name: 'Before Vault Patient', timestamp: new Date('2026-12-01T08:00:00Z') };
const after = { ...SEED_PATIENTS[1], id: 'p-vault-after', name: 'After Vault Patient' };

print('\n1. NO VAULT YET');
check('a fresh device has no vault', (await V.initVault()) === 'none');
await DB.savePatient(before as never);
check('…and stores a record as it always did', (await raw('patients', before.id))?.name === before.name);

print('\n2. SET UP');
const made = await V.openVaultForUser(MO, PIN, null);
check('the first proven sign-in makes the vault and opens it', made.state === 'unlocked' && 'how' in made && made.how === 'created', JSON.stringify(made));
await DB.sealPlaintextRows();
const sealedBefore = await raw('patients', before.id);
check('a record stored before the vault is sealed once it opens', V.isSealedRow(sealedBefore) && !JSON.stringify(sealedBefore).includes('Before Vault'));
const back = await DB.getPatient(before.id);
check('…and reads back exactly, Dates as Dates', back?.name === before.name && back?.timestamp instanceof Date && (back.timestamp as Date).getTime() === before.timestamp.getTime());
const odd = { ...SEED_PATIENTS[2], id: 'p-vault-odd', vitals: { ...SEED_PATIENTS[2].vitals, spo2: NaN, heartRate: Infinity } };
await DB.savePatient(odd as never);
const oddBack = await DB.getPatient(odd.id);
check('…NaN and Infinity as themselves, never null (a null SpO\u2082 reads as 0 in `spo2 < 90`)',
    Number.isNaN(oddBack?.vitals?.spo2 as number) && oddBack?.vitals?.heartRate === Infinity, JSON.stringify(oddBack?.vitals));
await DB.deletePatient(odd.id);
await DB.savePatient(after as never);
const atRest = JSON.stringify(await raw('patients', after.id));
check('a new record is sealed as it is written: no name, village or vitals at rest',
    atRest.includes('"_nmv":1') && !atRest.includes(after.name) && !atRest.includes(String(after.village || 'zzz')) && !atRest.includes('spo2'), atRest.slice(0, 120));
await DB.addToSyncQueue({ id: 'patient:p-vault-after', patientId: after.id, entityType: 'PATIENT', data: after, retryCount: 0, createdAt: '2026-12-21T09:00:00.000Z', changeId: 'chg-1' });
const queued = await raw('syncQueue', 'patient:p-vault-after');
check('an outbox row keeps only its change time and change id readable',
    V.isSealedRow(queued) && queued.createdAt === '2026-12-21T09:00:00.000Z' && queued.changeId === 'chg-1' && !('patientId' in queued) && !JSON.stringify(queued).includes(after.name));
const medicines = await DB.getAllMedicines();
check('stock, facilities and the directory stay readable (public pages, no patient in them)',
    medicines.length > 0 && !V.isSealedRow(await raw('medicineStock', medicines[0].id)) && !V.isSealedRow(await raw('users', 'u-mo-bhamragad')));
const { wraps } = await vaultDbRows();
check('the key itself is stored nowhere — only a copy locked with the PIN', wraps.length === 1 && wraps[0].userId === MO.userId && !('key' in wraps[0]));
const snapshot = (await DB.inspectStores(50)).find(s => s.name === 'patients')!;
check('the Data verification page shows the records decrypted, and says they are sealed', snapshot.sealed > 0 && snapshot.rows.some(r => (r as { name?: string }).name === after.name));

print('\n3. RELOAD');
await reload();
check('after a reload the vault is locked', V.vaultState() === 'locked');
check('reading a patient is refused while locked', await throwsLocked(() => DB.getAllPatients()));
const lockedWrite = { ...after, id: 'p-vault-locked', name: 'Written While Locked' };
check('writing a patient is refused while locked…', await throwsLocked(() => DB.savePatient(lockedWrite as never)));
check('…and nothing reached IndexedDB in the clear', (await raw('patients', lockedWrite.id)) === undefined);
check('stock and facilities still load (the public pages need them)', (await DB.getAllMedicines()).length > 0 && (await DB.getAllFacilities()).length > 0);
check('a wrong PIN does not open it', !(await V.openVaultWithOwnCopy(MO.userId, '1111')) && V.vaultState() === 'locked');
check('the right PIN does', (await V.openVaultWithOwnCopy(MO.userId, PIN)) && V.vaultState() === 'unlocked');
check('…and the records are there', (await DB.getPatient(after.id))?.name === after.name);

print('\n4. SIGN-OUT');
V.lockVault();
check('signing out forgets the key', V.vaultState() === 'locked' && (await throwsLocked(() => DB.getPatient(after.id))));

print('\n5. COLLEAGUE');
await reload();
const nurseFirst = await V.openVaultForUser(NURSE, '1357', null);
check('a new user at the facility, offline, cannot open it alone', nurseFirst.state === 'locked' && 'reason' in nurseFirst && nurseFirst.reason === 'not-enrolled');
check('…and the lock screen is told why', V.vaultNeedsHelp(NURSE.userId) === 'not-enrolled');
const wrongColleague = await V.openVaultWithColleague(MO.userId, '0000');
check("a colleague's wrong PIN does not open it, and counts down", !wrongColleague.ok && /4 tries/.test(wrongColleague.ok ? '' : wrongColleague.message));
await reload();
await V.openVaultForUser(NURSE, '1357', null);
const afterReload = await V.openVaultWithColleague(MO.userId, '0000');
check('…and a reload does not give the tries back', !afterReload.ok && /3 tries/.test(afterReload.ok ? '' : afterReload.message), afterReload.ok ? '' : afterReload.message);
check('a colleague who has not used this device cannot', !(await V.openVaultWithColleague('u-anm-kothi', PIN)).ok);
check("a colleague's right PIN opens it", (await V.openVaultWithColleague(MO.userId, PIN)).ok && V.vaultState() === 'unlocked');
await new Promise(res => setTimeout(res, 50));
check('…and the new user now has a copy of their own', V.isEnrolled(NURSE.userId));
await reload();
check('…which opens it after a reload with their own PIN', await V.openVaultWithOwnCopy(NURSE.userId, '1357'));

print('\n6. WHO GETS A COPY');
check('the device keeps copies for its facility', V.mayKeepCopyFor(NURSE) && V.mayKeepCopyFor(MO));
check('…not for a district officer, or another facility\u2019s staff', !V.mayKeepCopyFor(DHO) && !V.mayKeepCopyFor(OTHER_MO));
const dhoOpen = await V.openVaultForUser(DHO, '1212', null);
check('a district officer signing in while it is open uses it, but gets no copy', dhoOpen.state === 'unlocked' && !V.isEnrolled(DHO.userId));
await reload();
const dhoAfter = await V.openVaultForUser(DHO, '1212', null);
check('…so offline, after a reload, a district officer cannot open it', dhoAfter.state === 'locked');
await V.openVaultWithColleague(MO.userId, PIN);
await new Promise(res => setTimeout(res, 50));
check('…and a colleague opening it for them gives them no copy either', !V.isEnrolled(DHO.userId));

print('\n7. PIN CHANGED');
await reload();
const changed = await V.openVaultForUser(MO, '9753', null);
check("an old copy does not open with the new PIN", changed.state === 'locked' && 'reason' in changed && changed.reason === 'pin-changed');
await V.openVaultWithColleague(NURSE.userId, '1357');
await new Promise(res => setTimeout(res, 50));
await reload();
check('once a colleague opens it, the new PIN has the copy', await V.openVaultWithOwnCopy(MO.userId, '9753'));
await reload();
check('…and the old PIN no longer opens anything', !(await V.openVaultWithOwnCopy(MO.userId, PIN)));
await V.openVaultWithOwnCopy(MO.userId, '9753');

print('\n8. TAMPERING');
const sealed = await raw('patients', after.id);
await rawPut('patients', { ...sealed, id: 'p-vault-moved' });
let movedOpened = true;
try { await DB.getPatient('p-vault-moved'); } catch { movedOpened = false; }
check('a sealed record copied under another id does not open', !movedOpened);
await rawPut('referrals', { ...sealed });
let crossStore = true;
try { await DB.getReferral(after.id); } catch { crossStore = false; }
check('…nor moved into another store', !crossStore);
const flipped = { ...sealed, _ct: (sealed._ct[0] === 'A' ? 'B' : 'A') + sealed._ct.slice(1) };
await rawPut('patients', flipped);
let alteredOpened = true;
try { await DB.getPatient(after.id); } catch { alteredOpened = false; }
check('an altered record does not open', !alteredOpened);
const listed = await DB.getAllPatients();
check('…but one bad record does not empty the register: the rest are listed, it is left out and counted',
    listed.length > 0 && !listed.some(p => p.id === after.id) && listed.some(p => p.id === before.id) && DB.unreadableRecordCount() === 2, String(DB.unreadableRecordCount()));
await rawPut('patients', sealed);
await DB.deletePatient('p-vault-moved');
await DB.getAllPatients();
check('…and the count clears once the store reads clean', DB.unreadableRecordCount() === 0, String(DB.unreadableRecordCount()));
const db = await openDB('nalammesh-rural-db');
await db.delete('referrals', after.id);
db.close();
// A queued change that will not open can never be uploaded.
const { uploadStatusOf } = await import('../lib/sync/outbox');
const aQueuedRow = (await openDB('nalammesh-rural-db').then(async d => { const rows = await d.getAll('syncQueue'); d.close(); return rows; }))[0];
const overviewBefore = await DB.syncQueueOverview();
const blockersBefore = await DB.startOverBlockers();
await rawPut('syncQueue', { ...aQueuedRow, id: 'referral:REF-BROKEN' });
await DB.getSyncQueue();
await new Promise(res => setTimeout(res, 50));
const overviewAfter = await DB.syncQueueOverview();
check('a queued change that will not open is marked so, beside its ciphertext, and not counted as waiting',
    (await raw('syncQueue', 'referral:REF-BROKEN'))?.unreadable === true && (await raw('syncQueue', 'referral:REF-BROKEN'))?._ct === aQueuedRow._ct
    && overviewAfter.pending === overviewBefore.pending && overviewAfter.unreadable === 1 && (await DB.startOverBlockers()).waiting === blockersBefore.waiting);
check('…and its upload status is unknown, never "uploaded"', (await uploadStatusOf('REFERRAL', 'REF-BROKEN')) === 'UNKNOWN');
check('…nor counted in the "waiting to upload" figure', (await DB.getSyncQueueDepth()) === overviewAfter.pending + overviewAfter.blocked);
await rawPut('queue', { ...sealed, id: 'q-broken' });
check('a restore leaves a held record that will not open as it is', !(await DB.restoreFacilityRecord('queue', { id: 'q-broken', facilityId: 'phc-bhamragad' } as never, async () => true)) && (await raw('queue', 'q-broken'))?._ct === sealed._ct);
{
    const d = await openDB('nalammesh-rural-db');
    await d.delete('syncQueue', 'referral:REF-BROKEN');
    await d.delete('queue', 'q-broken');
    d.close();
}
await DB.getSyncQueue();

print('\n9. FORGETTING');
await V.escrowIfDue();
// A directory catch-up can deactivate both at once: each must not count the other's copy.
const [nurseForgotten, moForgotten] = await Promise.all([V.forgetVaultUser(NURSE.userId), V.forgetVaultUser(MO.userId)]);
check("a deactivated user's copy is removed — and two deactivated at once never take the last copy with them",
    nurseForgotten && !moForgotten && V.isEnrolled(MO.userId) && !V.isEnrolled(NURSE.userId)
    && (await vaultDbRows()).wraps.some((w: { userId: string }) => w.userId === MO.userId));
const withEscrow = (await vaultDbRows()).meta;
check('(the relay holds a recovery copy by now: every unlock online makes sure of it)', Boolean(withEscrow.escrow));
// The relay's key may have changed since that copy was made, or the relay be out of reach for days.
await reload();
check('…but never the last copy on the device, recovery copy or not, and not while locked', !(await V.forgetVaultUser(MO.userId)) && V.isEnrolled(MO.userId));
await V.openVaultWithOwnCopy(MO.userId, '9753');

print('\n10. RECOVERY');
const keyAnswer = await (await realFetch(`http://127.0.0.1:${port}/api/vault/escrow-key`)).json() as { kid: string; publicKey: string };
check('the relay publishes its recovery key', /^[0-9a-f]{16}$/.test(keyAnswer.kid) && keyAnswer.publicKey.length === 88);
await V.escrowIfDue();
const escrowed = (await vaultDbRows()).meta.escrow;
check('an open vault leaves a recovery copy, sealed to that key and bound to the device\u2019s facility',
    Boolean(escrowed) && escrowed.kid === keyAnswer.kid && escrowed.facilityId === 'phc-bhamragad' && V.vaultSummary().escrowed);
check('the recovery copy is not the key', !JSON.stringify(escrowed).includes('"key"'));
await reload();
check('no token: no recovery', !(await V.recoverWithRelay('not-a-token')).ok && V.vaultState() === 'locked');
const otherFacility = await V.recoverWithRelay(token('u-mo-perimili', 'MO', 'phc-perimili'));
check("another facility's Medical Officer is refused", !otherFacility.ok && otherFacility.reason === 'refused' && V.vaultState() === 'locked', JSON.stringify(otherFacility));
const sameFacility = await V.recoverWithRelay(token('u-mo-bhamragad', 'MO', 'phc-bhamragad'));
check("the facility's own staff get the records back", sameFacility.ok && V.vaultState() === 'unlocked', JSON.stringify(sameFacility));
check('…all of them', (await DB.getPatient(after.id))?.name === after.name);
await reload();
check('a district officer may recover any facility\u2019s device', (await V.recoverWithRelay(token('u-dho', 'DHO', null))).ok);
const tampered = await realFetch(`http://127.0.0.1:${port}/api/vault/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-mo-perimili', 'MO', 'phc-perimili')}` },
    body: JSON.stringify({ escrow: { ...escrowed, facilityId: 'phc-perimili' } }),
});
check('a recovery copy relabelled as another facility\u2019s does not open (400)', tampered.status === 400, String(tampered.status));
const stale = await realFetch(`http://127.0.0.1:${port}/api/vault/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-dho', 'DHO', null)}` },
    body: JSON.stringify({ escrow: { ...escrowed, kid: '0123456789abcdef' } }),
});
check('a copy made for an earlier relay key is answered 409, not opened', stale.status === 409, String(stale.status));
const malformed = await realFetch(`http://127.0.0.1:${port}/api/vault/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-dho', 'DHO', null)}` },
    body: JSON.stringify({ escrow: { kid: 'x' } }),
});
check('a malformed request is 400', malformed.status === 400, String(malformed.status));
// The relay's recovery secret is set (or rotated) later: copies sealed to the earlier pair still open.
const rotated = createServer(createRelay({ store: new MemoryStore(), secret: SECRET, escrowSecret: 'rotated-recovery-' + 'q'.repeat(24) }).app);
await new Promise<void>(res => rotated.listen(0, '127.0.0.1', () => res()));
const rotatedUrl = `http://127.0.0.1:${(rotated.address() as AddressInfo).port}`;
const rotatedKey = await (await realFetch(`${rotatedUrl}/api/vault/escrow-key`)).json() as { kid: string };
const afterRotation = await realFetch(`${rotatedUrl}/api/vault/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-mo-bhamragad', 'MO', 'phc-bhamragad')}` },
    body: JSON.stringify({ escrow: escrowed }),
});
check('a relay given its own recovery secret later still opens copies sealed before (to the sign-in secret\u2019s key)',
    rotatedKey.kid !== escrowed.kid && afterRotation.status === 200, String(afterRotation.status));
// A production relay never served the sign-in secret's key, and the district service can make
// that pair: it opens such a copy only when the secret is named as previous on purpose.
async function recoverOnProductionRelay(previousSecrets: string[]): Promise<number> {
    const relay = createServer(createRelay({
        store: new MemoryStore(), secret: SECRET, demoAccounts: false, bootstrapAdmin: { pin: '135790' },
        escrowSecret: 'rotated-recovery-' + 'q'.repeat(24), escrowPreviousSecrets: previousSecrets,
    }).app);
    await new Promise<void>(res => relay.listen(0, '127.0.0.1', () => res()));
    const url = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
    try {
        const signedIn = await (await realFetch(`${url}/api/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: 'ADMIN-01', pin: '135790', build: 'production' }),
        })).json() as { token: string };
        return (await realFetch(`${url}/api/vault/recover`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${signedIn.token}` },
            body: JSON.stringify({ escrow: escrowed }),
        })).status;
    } finally {
        relay.close();
    }
}
const productionOwn = await recoverOnProductionRelay([]);
check('a production relay does not open, on its own, a copy sealed to the sign-in secret\u2019s key', productionOwn === 409, String(productionOwn));
const productionNamed = await recoverOnProductionRelay([SECRET]);
check('…only once that secret is named in NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS', productionNamed === 200, String(productionNamed));
const previous = createServer(createRelay({ store: new MemoryStore(), secret: SECRET, escrowSecret: 'third-recovery-' + 't'.repeat(24), escrowPreviousSecrets: ['rotated-recovery-' + 'q'.repeat(24)] }).app);
await new Promise<void>(res => previous.listen(0, '127.0.0.1', () => res()));
const previousUrl = `http://127.0.0.1:${(previous.address() as AddressInfo).port}`;
// The device checks in with the rotated relay and seals a new copy to its key…
process.env.NEXT_PUBLIC_MESH_URL = rotatedUrl;
await V.escrowIfDue();
const resealed = (await vaultDbRows()).meta.escrow;
check('once open, a device seals a fresh copy to the relay\u2019s new key', resealed?.kid === rotatedKey.kid);
process.env.NEXT_PUBLIC_MESH_URL = `http://127.0.0.1:${port}`;
// …and that secret is rotated again, the old one named as previous.
const throughPrevious = await realFetch(`${previousUrl}/api/vault/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-mo-bhamragad', 'MO', 'phc-bhamragad')}` },
    body: JSON.stringify({ escrow: resealed }),
});
check('a copy sealed to a key named in NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS still opens', throughPrevious.status === 200, String(throughPrevious.status));
const unknownKey = await realFetch(`${previousUrl}/api/vault/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-dho', 'DHO', null)}` },
    body: JSON.stringify({ escrow: { ...escrowed, kid: '0123456789abcdef' } }),
});
check('…and one it never had is still 409', unknownKey.status === 409, String(unknownKey.status));
rotated.close();
previous.close();

const relayKid = keyAnswer.kid;

print('\n11. TRUST');
// No recovery copy yet, and the relay only reachable over plain HTTP on another machine.
await reload();
await putVaultMeta({ ...(await vaultDbRows()).meta, escrow: undefined });
process.env.NEXT_PUBLIC_MESH_URL = 'http://10.11.12.13:3001';
await reload();
fetched.length = 0;
await V.openVaultWithOwnCopy(MO.userId, '9753');
await V.escrowIfDue();
check('no recovery key is fetched over plain HTTP from another machine', fetched.length === 0 && !(await vaultDbRows()).meta.escrow, fetched.join(' '));
process.env.NEXT_PUBLIC_MESH_URL = `http://127.0.0.1:${port}`;
process.env.NEXT_PUBLIC_VAULT_ESCROW_KEY = 'BAAAA' + 'A'.repeat(83);
await V.escrowIfDue();
check('a build that pins another key refuses the relay\u2019s', fetched.length > 0 && !(await vaultDbRows()).meta.escrow);
process.env.NEXT_PUBLIC_VAULT_ESCROW_KEY = keyAnswer.publicKey;
await V.escrowIfDue();
const pinnedEscrow = (await vaultDbRows()).meta.escrow;
check('…and uses the one it pins', Boolean(pinnedEscrow) && pinnedEscrow.kid === keyAnswer.kid, JSON.stringify(pinnedEscrow ?? null));
delete process.env.NEXT_PUBLIC_VAULT_ESCROW_KEY;
// A relay (or anyone in between) naming its key wrongly: the copy would be filed under an id nothing opens.
const honestFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await honestFetch(input, init);
    if (!String(input).endsWith('/api/vault/escrow-key')) return response;
    const body = await response.json() as { kid: string; publicKey: string };
    return new Response(JSON.stringify({ ...body, kid: 'ffffffffffffffff' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;
await reload();
await putVaultMeta({ ...(await vaultDbRows()).meta, escrow: undefined });
await reload();
await V.openVaultWithOwnCopy(MO.userId, '9753'); // tries to escrow as it opens
await V.escrowIfDue();
check('a key offered under a wrong id gets no recovery copy', !(await vaultDbRows()).meta.escrow);
globalThis.fetch = honestFetch;
await V.escrowIfDue();
check('…the right id does', (await vaultDbRows()).meta.escrow?.kid === relayKid);

print('\n12. START OVER');
const perimiliMo = { userId: 'u-mo-perimili', facilityId: 'phc-perimili', role: 'MO' as const };
const dhoUser = { ...DHO, role: 'DHO' as const };
await reload();
const visitor = await V.openVaultForUser(perimiliMo, '4321', null);
check("another facility's user cannot open this device's records", visitor.state === 'locked' && V.vaultOwner()?.facilityId === 'phc-bhamragad');
const byVisitor = await DB.startDeviceOver(perimiliMo, '4321');
check('…nor start it over: a visitor must never clear a facility’s device', !byVisitor.ok && byVisitor.refusal.kind === 'other-facility');
const blockers = await DB.startOverBlockers();
check('while a record waits to upload, the device cannot be started over', blockers.waiting > 0);
const refused = await DB.startDeviceOver(dhoUser, '1212');
check('…not even by a district officer', !refused.ok && refused.refusal.kind === 'waiting' && refused.refusal.waiting > 0 && V.vaultOwner()?.facilityId === 'phc-bhamragad');
check('…and nothing was cleared', await V.openVaultWithOwnCopy(MO.userId, '9753') && (await DB.getPatient(after.id))?.name === after.name);
// Everything uploads: the outbox empties.
for (const item of await DB.getSyncQueue()) await DB.removeFromSyncQueue(item.id);
localStorage.setItem('nalammesh-referral-sync-at:u-mo-bhamragad', '1765000000000');
localStorage.setItem('nalammesh-last-sync-at:u-mo-bhamragad', '1765000000000');
await reload();
const newColleague = await DB.startOverCheck({ userId: 'u-anm-new', facilityId: 'phc-bhamragad', role: 'ANM' });
check('a new colleague at the facility is sent to one who can open it, not offered a start-over',
    newColleague?.kind === 'colleague' && newColleague.names.length > 0, JSON.stringify(newColleague));
const byDistrict = await DB.startDeviceOver(dhoUser, '1212');
check('a district officer can start it over, to hand it to another facility', byDistrict.ok && V.vaultOwner()?.facilityId === null);
await reload();
const claimant = await V.openVaultForUser(perimiliMo, '4321', null);
const started = await DB.startDeviceOver(perimiliMo, '4321');
check('…whose staff, finding it locked, then set it up for themselves', claimant.state === 'locked' && started.ok && V.vaultState() === 'unlocked' && V.vaultOwner()?.facilityId === 'phc-perimili');
check('…its records are cleared (they are all at the district service)', (await DB.getAllPatients()).length === 0 && (await raw('patients', after.id)) === undefined);
check('…the old facility’s copies are gone', !V.isEnrolled(MO.userId) && V.isEnrolled(perimiliMo.userId));
check('…and the catch-up starts from the beginning again', localStorage.getItem('nalammesh-referral-sync-at:u-mo-bhamragad') === null && localStorage.getItem('nalammesh-last-sync-at:u-mo-bhamragad') === null);
const keptFor = (staff: object) => DB.asKeptFor(perimiliMo, staff as never) as { pinHash?: string; pinHashWithheld?: boolean };
const hash = 'pbkdf2-sha256$1$x$y';
check('a production build keeps only the PIN hashes the device may now hold: its new user’s and its facility’s',
    keptFor({ id: perimiliMo.userId, facilityId: 'phc-perimili', pinHash: hash }).pinHash === hash
    && keptFor({ id: 'u-nurse-perimili', facilityId: 'phc-perimili', pinHash: hash }).pinHash === hash
    && keptFor({ id: MO.userId, facilityId: 'phc-bhamragad', pinHash: hash }).pinHash === undefined
    && keptFor({ id: MO.userId, facilityId: 'phc-bhamragad', pinHash: hash }).pinHashWithheld === true);
await DB.savePatient({ ...after, id: 'p-after-start-over', name: 'New Facility Patient' } as never);
check('…new records are sealed with the new key', V.isSealedRow(await raw('patients', 'p-after-start-over')));
await reload();
check('…which the new user’s PIN opens after a reload', await V.openVaultWithOwnCopy(perimiliMo.userId, '4321') && (await DB.getPatient('p-after-start-over'))?.name === 'New Facility Patient');
check('…and the old one does not', (await (async () => { await reload(); return !(await V.openVaultWithOwnCopy(MO.userId, '9753')); })()));

print('\n13. EVALUATION BUILD');
V.setEvaluationCopiesForTests(true);
await reload();
await V.openVaultWithOwnCopy(perimiliMo.userId, '4321');
await DB.deletePatient('p-after-start-over');
for (const item of await DB.getSyncQueue()) await DB.removeFromSyncQueue(item.id);
// Back to the first facility, the way a device moves: a district officer starts it over, then its MO claims it.
await DB.startDeviceOver(dhoUser, '1212');
const evalStart = await DB.startDeviceOver({ ...MO, role: 'MO' }, PIN);
const evalWraps = (await vaultDbRows()).wraps.map((w: { userId: string }) => w.userId);
check('an evaluation build keeps a shared copy beside the user’s', evalStart.ok && evalWraps.includes('__evaluation__') && evalWraps.includes(MO.userId));
check('…which is not listed as anyone’s', !V.vaultSummary().enrolled.includes('__evaluation__'));
await DB.savePatient(after as never);
check('…and the records are still sealed at rest', V.isSealedRow(await raw('patients', after.id)));
await reload();
const dhoEval = await V.openVaultForUser(DHO, '1212', null);
check('a district officer tried on the same browser opens them, offline', dhoEval.state === 'unlocked' && 'how' in dhoEval && dhoEval.how === 'evaluation');
await reload();
const otherEval = await V.openVaultForUser(perimiliMo, '4321', null);
check('…and so does another facility’s demo account', otherEval.state === 'unlocked');
check('the shared copy cannot be removed, or used as a colleague', !(await V.forgetVaultUser('__evaluation__')) && !(await (async () => { await reload(); return (await V.openVaultWithColleague('__evaluation__', PIN)).ok; })()));
// The production build is now served at the same address.
V.setEvaluationCopiesForTests(false);
await reload();
check('a production build on a device the evaluation build used knows it holds demonstration records', V.holdsDemonstrationRecords());
const prodRules = await V.openVaultForUser({ userId: 'u-anm-kothi', facilityId: 'sc-kothi' }, '8642', null);
check('…and opens them for nobody: not with the shared copy', prodRules.state === 'locked' && 'reason' in prodRules && prodRules.reason === 'demonstration');
await reload();
check('…nor with a demo account’s own copy, made under the public PIN', !(await V.openVaultWithOwnCopy(MO.userId, PIN)));
check('…nor as a colleague, with the public PIN', !(await V.openVaultWithColleague(MO.userId, PIN)).ok);
const demoRecovery = await V.recoverWithRelay(token('u-anm-kothi', 'ANM', 'sc-kothi'));
check('…nor through the relay', !demoRecovery.ok && demoRecovery.reason === 'refused');
// A change waiting to upload, and an account of another facility: neither stops it, since none of it is real.
await rawPut('syncQueue', { id: 'patient:p-demo-waiting', [V.SEALED_MARK]: 1, _iv: 'AAAA', _ct: 'AAAA', createdAt: new Date().toISOString(), changeId: 'c-demo', waitingSince: new Date().toISOString(), blocked: false });
const realMo = { userId: 'u-real-mo-77', facilityId: 'phc-perimili', role: 'MO' as const };
check('…and any real account may start it over, with records waiting and from another facility', (await DB.startOverCheck(realMo)) === null);
const plainCount = async (store: string) => {
    const d = await openDB('nalammesh-rural-db');
    try {
        return await d.count(store);
    } finally {
        d.close();
    }
};
const stockBefore = await plainCount('medicineStock');
const bedsBefore = await plainCount('facilityResources');
const demoStart = await DB.startDeviceOver(realMo, '9137');
const realWraps = (await vaultDbRows()).wraps.map((w: { userId: string }) => w.userId);
check('starting over clears it, the evaluation build’s stock and bed reports too, and sets it up for that account alone',
    demoStart.ok && stockBefore > 0 && bedsBefore > 0 && (await plainCount('medicineStock')) === 0 && (await plainCount('facilityResources')) === 0
    && (await plainCount('syncQueue')) === 0 && realWraps.length === 1 && realWraps[0] === realMo.userId && !V.holdsDemonstrationRecords(),
    `${JSON.stringify(demoStart)} stock ${stockBefore} beds ${bedsBefore} wraps ${JSON.stringify(realWraps)}`);
check('…in a vault marked as the production build’s', (await vaultDbRows()).meta?.build === 'production');
await reload();
check('…which the public PIN does not open', !(await V.openVaultWithOwnCopy(MO.userId, PIN)) && !(await V.openVaultWithColleague(DHO.userId, PIN)).ok);
check('…and the real account’s PIN does', await V.openVaultWithOwnCopy(realMo.userId, '9137'));
// An evaluation build served there afterwards: its public copy never joins a production build's vault.
V.setEvaluationCopiesForTests(true);
await reload();
await V.openVaultWithOwnCopy(realMo.userId, '9137');
await new Promise(res => setTimeout(res, 50));
check('an evaluation build served there later never adds its public copy to the production build’s vault',
    !(await vaultDbRows()).wraps.some((w: { userId: string }) => w.userId === '__evaluation__'));
V.setEvaluationCopiesForTests(false);
await reload();
// Back to the MO for what follows, the way a device moves: a district officer starts it over, then the MO claims it.
await DB.startDeviceOver(dhoUser, '1212');
check('the device moves on as before: a district officer starts it over, then the MO claims it',
    (await DB.startDeviceOver({ ...MO, role: 'MO' }, PIN)).ok && V.vaultOwner()?.facilityId === MO.facilityId);

print('\n14. LOCKED ARRIVALS');
const { useReferralStore } = await import('../stores/referralStore');
const SEED_REFERRALS = (await import('../lib/data/referralSeed')).seedReferrals();
const { REFERRALS_PUSHED_KEY } = await import('../lib/sync/syncPoints');
const seedReferral = SEED_REFERRALS.find(r => r.timeline.length > 0)!;
// Accepted here while the relay was out of reach: one step more than the mesh has.
const madeHere = { ...seedReferral, id: 'REF-MADE-HERE', timeline: [...seedReferral.timeline, { ...seedReferral.timeline[seedReferral.timeline.length - 1], id: 'ev-made-here' }] };
const meshCopy = { ...seedReferral, id: 'REF-MADE-HERE' };
await DB.saveReferral(madeHere as never);
const pushMark = String(Date.now() - 2 * 3600_000);
localStorage.setItem(REFERRALS_PUSHED_KEY, pushMark);
await reload();
useReferralStore.setState({ referrals: [], notifications: [], heldAlerts: [], loaded: false });
await useReferralStore.getState().loadReferrals();
check('a load while the records are locked leaves the store marked not loaded', !useReferralStore.getState().loaded);
const fetchesBefore = fetched.length;
await useReferralStore.getState().pushPending();
check('…so a reconnect pushes nothing and keeps the mark, and the change made here is offered later', localStorage.getItem(REFERRALS_PUSHED_KEY) === pushMark && fetched.length === fetchesBefore);
const alert = { id: 'n-held-1', recipient_user_id: MO.userId, facility_id: MO.facilityId, referral_id: 'REF-EMERGENCY-IN', type: 'NEW_REFERRAL', message: 'EMERGENCY referral: patient name here', is_read: false, created_at: new Date().toISOString(), priority: 'EMERGENCY' };
const emergency = { ...seedReferral, id: 'REF-EMERGENCY-IN', priority: 'EMERGENCY', status: 'SENT', timeline: [{ ...seedReferral.timeline[0], id: 'ev-emergency-in' }] };
const storedWhileLocked = await useReferralStore.getState().ingest(emergency as never, [alert as never]);
const held = useReferralStore.getState().heldAlerts;
check('an alert that arrives while the records are locked is held, to be sounded and counted', !storedWhileLocked && held.length === 1 && held[0].id === alert.id && held[0].priority === 'EMERGENCY');
check('…with nothing from the message kept', !JSON.stringify(held).includes('patient name'));
await V.openVaultWithOwnCopy(MO.userId, PIN);
// Opened, not yet loaded: an older copy from the mesh is judged against what is stored.
await useReferralStore.getState().ingest(meshCopy as never, []);
const afterMesh = await DB.getReferral('REF-MADE-HERE');
check('an older copy from the mesh before the load never replaces the change made here', Boolean(afterMesh?.timeline.some(e => e.id === 'ev-made-here')));
await useReferralStore.getState().loadReferrals();
check('once open, the load marks the store loaded, with the change made here', useReferralStore.getState().loaded && useReferralStore.getState().referrals.some(r => r.id === 'REF-MADE-HERE' && r.timeline.some(e => e.id === 'ev-made-here')));
const storedOnResend = await useReferralStore.getState().ingest(emergency as never, [alert as never]);
check('…and the relay’s resent alert is stored and no longer held', storedOnResend && useReferralStore.getState().notifications.some(n => n.id === alert.id) && useReferralStore.getState().heldAlerts.length === 0);
// The records lock while a load is still reading: what it read must not reach memory.
const lateLoad = useReferralStore.getState().loadReferrals();
useReferralStore.getState().unload();
await lateLoad;
check('a load that finishes after the records locked leaves nothing in memory, and the store not loaded',
    !useReferralStore.getState().loaded && useReferralStore.getState().referrals.length === 0 && useReferralStore.getState().notifications.length === 0);

print('\n15. OTHER TABS');
// A second tab: its own copy of the vault module, sharing IndexedDB, localStorage and the locks.
const tabBModule = '../lib/security/vault.ts?tab=b'; // a second module instance, as a second tab has
const tabB = (await import(tabBModule)) as typeof V;
tabB.setEvaluationCopiesForTests(false);
for (const item of await DB.getSyncQueue()) await DB.removeFromSyncQueue(item.id);
await reload();
check('tab B opens the records', await tabB.openVaultWithOwnCopy(MO.userId, PIN));
const whileOpen = await DB.startDeviceOver(dhoUser, '1212');
check('while another tab has them open, the device is not started over', !whileOpen.ok && whileOpen.refusal.kind === 'open-elsewhere' && V.vaultOwner()?.facilityId === 'phc-bhamragad');
check('…and that tab keeps working', tabB.vaultState() === 'unlocked' && tabB.isSealedRow(await tabB.sealRow('patients', { id: 'p-tab-b' })));
tabB.lockVault();
const afterSignOut = await DB.startDeviceOver(dhoUser, '1212');
check('once it signs out there, the device is started over', afterSignOut.ok && V.vaultOwner()?.facilityId === null);
// Tab B unwraps the old key while tab A starts the device over again.
await DB.startDeviceOver({ ...MO, role: 'MO' }, PIN);
await reload();
const racing = tabB.openVaultWithOwnCopy(MO.userId, PIN);
const raced = await DB.startDeviceOver(dhoUser, '1212');
const tabBOpened = await racing;
check('a tab that unwraps the old key meanwhile is left holding nothing that seals',
    raced.ok ? !tabBOpened && tabB.vaultState() !== 'unlocked' : raced.refusal.kind === 'open-elsewhere' && (await tabB.keyIsCurrent()),
    JSON.stringify({ raced, tabBOpened, tabB: tabB.vaultState() }));
tabB.lockVault();
// A tab closed half-way through a start-over leaves its mark behind; with Web Locks it stops nobody.
localStorage.setItem('nalammesh-vault-replacing', String(Date.now()));
await reload();
const despiteMark = await V.openVaultWithOwnCopy(perimiliMo.userId, '4321') || await V.openVaultWithOwnCopy(DHO.userId, '1212') || await V.openVaultWithOwnCopy(MO.userId, PIN);
check('with Web Locks, a mark left by a tab closed half-way through a start-over shuts no tab out', despiteMark && V.vaultState() === 'unlocked');
localStorage.removeItem('nalammesh-vault-replacing');
V.lockVault();
Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: undefined });
// Without Web Locks: the mark another tab leaves while it starts the device over.
await DB.startDeviceOver({ ...MO, role: 'MO' }, PIN);
await reload();
localStorage.setItem('nalammesh-vault-replacing', String(Date.now()));
check('a browser without Web Locks: no tab takes the key while another starts the device over', !(await tabB.openVaultWithOwnCopy(MO.userId, PIN)));
localStorage.removeItem('nalammesh-vault-replacing');
check('…and once it is done, the key opens again', await tabB.openVaultWithOwnCopy(MO.userId, PIN));
localStorage.setItem('nalammesh-vault-replacing', String(Date.now()));
check('…and a tab already holding it seals nothing more, and locks', await throwsLocked(() => tabB.sealRow('patients', { id: 'p-late' })) && tabB.vaultState() === 'locked');
localStorage.removeItem('nalammesh-vault-replacing');

server.close();
print(failures === 0 ? '\nAll vault checks passed.' : `\n${failures} vault check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
