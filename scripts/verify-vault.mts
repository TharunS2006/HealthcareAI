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
 *   9. FORGETTING     a deactivated user's copy is removed — never the last
 *  10. RECOVERY       the relay holds a recovery copy and opens it only for
 *                     the device's facility or a district role, with a token
 *  11. TRUST          no recovery copy is sent to a key fetched over plain
 *                     HTTP from another machine, unless the build pins it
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
const { SEED_PATIENTS } = await import('../lib/data/facilities');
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
        return error instanceof V.VaultLockedError;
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
check('the Data Inspector shows the records decrypted, and says they are sealed', snapshot.sealed > 0 && snapshot.rows.some(r => (r as { name?: string }).name === after.name));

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
check("a colleague's wrong PIN does not open it, and counts down", !wrongColleague.ok && /attempt/.test(wrongColleague.ok ? '' : wrongColleague.message));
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
await rawPut('patients', sealed);
await DB.deletePatient('p-vault-moved');
const db = await openDB('nalammesh-rural-db');
await db.delete('referrals', after.id);
db.close();

print('\n9. FORGETTING');
await V.escrowIfDue();
check("a deactivated user's copy is removed", await V.forgetVaultUser(NURSE.userId));
// The relay's recovery copy is a way in too; without it, MO's copy is the last.
const withEscrow = (await vaultDbRows()).meta;
check('(the relay holds a recovery copy by now: every unlock online makes sure of it)', Boolean(withEscrow.escrow));
await putVaultMeta({ ...withEscrow, escrow: undefined });
await reload();
check('…but never the last way in (no other copy, no recovery copy)', !(await V.forgetVaultUser(MO.userId)) && V.isEnrolled(MO.userId));
await putVaultMeta(withEscrow);
await reload();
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

server.close();
print(failures === 0 ? '\nAll vault checks passed.' : `\n${failures} vault check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
