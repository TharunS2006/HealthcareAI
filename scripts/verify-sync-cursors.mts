/**
 * Catch-up cursors — `npx tsx scripts/verify-sync-cursors.mts`
 *
 * A device asks the relay for everything newer than its cursor. A cursor that
 * moves past a record this device failed to save skips that record for good:
 * the next catch-up asks only for what came after it.
 *
 *   1. PATIENTS   the patient cursor moves only when every record in the batch
 *                 was saved; a failed save leaves it, and the retry stores the
 *                 rest without saving twice; an empty batch still moves it
 *   2. REFERRALS  the referral cursor (lib/referrals/transport.ts) moves only
 *                 when no store reported a failure, whether it answered false
 *                 or threw; an empty batch still moves it. This checks the
 *                 transport with stand-in handlers: it holds the cursor only for
 *                 a store that reports its failures to it
 *  2b. THE APP    …and the app's own handler (ReferralRuntime storeSyncMessage)
 *                 with the real referral store does report them: a referral or
 *                 notification that fails to save holds the cursor
 *   3. AUDIT     a referral event's free-text note is not copied into the
 *                 audit log — its length is, as for comments
 */

import 'fake-indexeddb/auto';
import * as React from 'react';

// tsx compiles the JSX the handler's module imports to React.createElement (the app's own build uses the automatic runtime).
(globalThis as { React?: unknown }).React = React;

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
const local = new MemoryStorage();
Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
process.env.NEXT_PUBLIC_MESH_TRANSPORT = 'http';

const { storeCatchUpBatch } = await import('../stores/patientStore');
const { applyBatch, onSyncMessage } = await import('../lib/referrals/transport');
const { saveReferral, getAuditLog } = await import('../lib/db');
const SEED_PATIENTS = (await import('../lib/data/facilities')).seedPatients();
const SEED_REFERRALS = (await import('../lib/data/referralSeed')).seedReferrals();
type Patient = (typeof SEED_PATIENTS)[number];

// ── 1. patients ─────────────────────────────────────────────────────────────
print('\n1. PATIENTS');
{
    const disk = new Map<string, Patient>();
    const cursor: Array<[string, number]> = [];
    let failOn: string | null = null;
    const storage = {
        held: async (id: string) => disk.get(id),
        save: async (p: Patient) => {
            if (p.id === failOn) throw new Error('QuotaExceededError: the disk is full');
            disk.set(p.id, p);
        },
        sendOn: () => {},
        writeCursor: (userId: string, t: number) => { cursor.push([userId, t]); },
    };
    const batch = SEED_PATIENTS.slice(0, 3);

    failOn = batch[1].id;
    let r = await storeCatchUpBatch({ patients: batch, serverTime: 1000, userId: 'u-anm-kothi' }, storage);
    check('a save that throws is counted as failed, the others as stored', r.failed === 1 && r.applied === 2, JSON.stringify(r));
    check('…and the cursor stays where it was, so the next catch-up asks again', !r.cursorMoved && cursor.length === 0, JSON.stringify(cursor));

    failOn = null;
    r = await storeCatchUpBatch({ patients: batch, serverTime: 2000, userId: 'u-anm-kothi' }, storage);
    check('the retry stores the one that failed, and does not save the other two again', r.applied === 1 && r.failed === 0 && disk.size === 3, JSON.stringify(r));
    check('…then the cursor moves to the relay\'s time, under the user the batch was for',
        r.cursorMoved && JSON.stringify(cursor) === JSON.stringify([['u-anm-kothi', 2000]]), JSON.stringify(cursor));

    r = await storeCatchUpBatch({ patients: [], serverTime: 3000, userId: 'u-anm-kothi' }, storage);
    check('an empty batch still moves the cursor (nothing to miss)', r.cursorMoved && cursor.at(-1)?.[1] === 3000, JSON.stringify(cursor));
    r = await storeCatchUpBatch({ patients: batch, serverTime: 4000 }, storage);
    check('a batch for nobody never moves anyone\'s cursor', !r.cursorMoved && cursor.at(-1)?.[1] === 3000);
}

// ── 2. referrals ────────────────────────────────────────────────────────────
print('\n2. REFERRALS');
{
    const KEY = 'nalammesh-referral-sync-at:u-mo-bhamragad';
    const [a, b] = SEED_REFERRALS;
    const batch = (serverTime: number) => ({ referrals: [a, b].map(referral => ({ referral, notifications: [] })), serverTime });
    let answer: (id: string) => unknown = () => true;
    const seen: string[] = [];
    const stop = onSyncMessage(message => {
        if (message.kind !== 'referral') return;
        seen.push(message.referral.id);
        return answer(message.referral.id) as boolean | void | Promise<boolean | void>;
    });

    answer = id => Promise.resolve(id !== b.id);
    let complete = await applyBatch(batch(1000), KEY);
    check('every referral in the batch reaches the stores', seen.includes(a.id) && seen.includes(b.id));
    check('a store answering false for one referral → the batch is not complete', complete === false);
    check('…and the referral cursor does not move', local.getItem(KEY) === null, String(local.getItem(KEY)));

    answer = async id => { if (id === a.id) throw new Error('the database would not open'); return true; };
    complete = await applyBatch(batch(1500), KEY);
    check('a store that throws counts as a failure too — the cursor stays', complete === false && local.getItem(KEY) === null, String(local.getItem(KEY)));

    answer = () => Promise.resolve(true);
    complete = await applyBatch(batch(2000), KEY);
    check('every referral stored → the cursor moves to the relay\'s time', complete && local.getItem(KEY) === '2000', String(local.getItem(KEY)));

    answer = () => undefined;
    complete = await applyBatch(batch(2500), KEY);
    check('a handler that returns nothing counts as stored', complete && local.getItem(KEY) === '2500', String(local.getItem(KEY)));

    complete = await applyBatch({ referrals: [], serverTime: 3000 }, KEY);
    check('an empty batch still moves the cursor', complete && local.getItem(KEY) === '3000', String(local.getItem(KEY)));
    complete = await applyBatch(undefined, KEY);
    check('no batch at all moves nothing', !complete && local.getItem(KEY) === '3000');
    stop();
}

// ── 2b. referrals through the app's own handler ─────────────────────────────
print('\n2b. REFERRALS — THE APP\'S HANDLER AND STORE');
{
    // The handler the running app registers, and the real referral store over
    // IndexedDB. A save fails the way a full disk fails it.
    const { storeSyncMessage } = await import('../components/referrals/ReferralRuntime');
    const { useReferralStore } = await import('../stores/referralStore');
    const { getReferral } = await import('../lib/db');
    const failing = new Set<string>();
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        if (failing.has(this.name)) throw new DOMException('The disk is full', 'QuotaExceededError');
        return put.apply(this, args);
    };
    const stop = onSyncMessage(message => storeSyncMessage(message, async () => undefined));
    const KEY = 'nalammesh-referral-sync-at:u-mo-bhamragad-app';
    const emergency = { ...SEED_REFERRALS.find(r => r.priority === 'EMERGENCY' && r.status === 'SENT')!, id: 'ref-cursor-app' };
    const note = { id: 'ntf-cursor-app', recipient_user_id: 'u-mo-bhamragad', facility_id: 'phc-bhamragad', referral_id: emergency.id, type: 'REFERRAL_RECEIVED' as const, message: 'Emergency referral incoming', is_read: false, created_at: new Date().toISOString(), priority: 'EMERGENCY' as const };
    const batch = (serverTime: number) => ({ referrals: [{ referral: emergency, notifications: [note] }], serverTime });

    failing.add('referrals');
    let complete = await applyBatch(batch(5000), KEY);
    check('an incoming EMERGENCY referral whose save fails → the batch is not complete', complete === false);
    check('…the referral cursor does not move, so the next catch-up asks for it again', local.getItem(KEY) === null, String(local.getItem(KEY)));
    check('…and nothing claims it is on this device', !(await getReferral(emergency.id)) && !useReferralStore.getState().referrals.some(r => r.id === emergency.id));

    failing.clear();
    failing.add('notifications');
    complete = await applyBatch(batch(5500), KEY);
    check('the referral saved but its notification not → still not complete, the cursor stays', complete === false && local.getItem(KEY) === null, String(local.getItem(KEY)));

    failing.clear();
    complete = await applyBatch(batch(6000), KEY);
    check('once saves work again, the same batch is stored and the cursor moves', complete && local.getItem(KEY) === '6000' && Boolean(await getReferral(emergency.id)), String(local.getItem(KEY)));
    complete = await applyBatch(batch(6500), KEY);
    check('a referral already held, with nothing new, counts as stored', complete && local.getItem(KEY) === '6500', String(local.getItem(KEY)));
    stop();
    IDBObjectStore.prototype.put = put;
}

// ── 3. audit ────────────────────────────────────────────────────────────────
print('\n3. AUDIT');
{
    const base = SEED_REFERRALS[0];
    const last = base.timeline.at(-1)!;
    const note = 'Mother Sunita Gunjal, 9876543210, refused transfer — husband away';
    const event = { ...last, id: `${base.id}-audit-note`, at: new Date().toISOString(), note };
    await saveReferral({ ...base, timeline: [...base.timeline, event] });
    const row = (await getAuditLog(1000)).find(e => e.id === `audit:${event.id}`);
    check('the event is audited', Boolean(row), JSON.stringify(row));
    check('…with the note\'s length', JSON.parse(row?.after ?? '{}').noteLength === note.length, row?.after);
    check('…and none of its text — no name, no phone number', !row?.after?.includes('Sunita') && !row?.after?.includes('9876543210') && !('note' in JSON.parse(row?.after ?? '{}')), row?.after);
}

print('');
if (failures) print(`${failures} check(s) FAILED`);
else print('All checks passed — the patient and referral cursors stay put when a save is reported failed.\n');
// The transport's BroadcastChannel would keep the process alive.
process.exit(failures ? 1 : 0);
