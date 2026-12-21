/**
 * Facility records and device check-ins — `npm run verify:facility-sync`
 *
 * Until now a lost phone took its facility's OPD queue, stock counts and
 * bookings with it: only patients and referrals went to the district service.
 * The outbox now carries those too (lib/sync/outbox.ts), a replacement device
 * restores them (lib/sync/restore.ts), and every device reports how much it is
 * still holding back (lib/sync/heartbeat.ts), so a phone that goes quiet with
 * records on it is visible while there may be time to find it.
 *
 *   1. QUEUED      a token, a stock line and a booking each wait under their own
 *                  key, with the time they were changed and an id of their own
 *   2. SENT        each goes to its own endpoint, verbatim, and leaves the queue
 *   3. RACE        an edit made while the older copy is on its way is not lost
 *                  when that upload succeeds: it stays queued and goes next
 *   4. NEWER WINS  a replacement device takes the district's copy only of a
 *                  record it lacks or holds an older copy of, never over a
 *                  change of its own still waiting to upload
 *   5. RESTORE     the same, end to end, for each kind — audited as a restore,
 *                  and never a record the payload files under another facility
 *   6. WHO         only roles that manage a kind restore it
 *   7. CHECK-IN    counts and times only: no record, name or id leaves in it
 *   8. WARNING     records on this device only for too long are flagged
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
for (const level of ['info', 'warn', 'error', 'log', 'debug'] as const) console[level] = () => {};

// Node has a navigator with no onLine, and (before Node 25) no localStorage; a browser has both.
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });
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

type Call = { method: string; url: string; body: any };
const calls: Call[] = [];
let answer: (call: Call) => Response | Promise<Response> = () => new Response('{}', { status: 202 });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return answer(call);
}) as typeof fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const DB = await import('../lib/db');
const { flushOutbox, queueQueueEntry, queueStockLine, queueAppointment, outboxSummary, lastUploadAt } = await import('../lib/sync/outbox');
const { setIdentityProvider } = await import('../lib/sync/cloudRecords');
const { districtCopyWanted, countFacilityRecordsWanted, restoreFacilityRecords, restorableKinds } = await import('../lib/sync/restore');
const { buildReport, checkIn } = await import('../lib/sync/heartbeat');
const { unsentWarning, unsentWarnHours } = await import('../lib/sync/unsentWarning');
type QueueEntry = import('../types/facility').QueueEntry;
type MedicineStockItem = import('../types/facility').MedicineStockItem;
type Appointment = import('../types/appointment').Appointment;

setIdentityProvider(() => ({ Authorization: 'Bearer test-token' }));
const FAC = 'phc-bhamragad';
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function token(id: string, status: QueueEntry['status'], updatedAt: string, facilityId = FAC): QueueEntry {
    return {
        id, tokenNumber: `T-${id.slice(-3)}`, sequence: 1, patientId: `p-${id}`, patientName: 'Sunita Pawar', patientAge: 34,
        patientGender: 'F', facilityId, facilityName: 'PHC Bhamragad', registeredAt: at(90), priority: 'YELLOW' as never,
        chiefComplaint: 'Fever for three days', status, updatedAt,
    };
}
function stockLine(id: string, currentStock: number, updatedAt: string): MedicineStockItem {
    return {
        id, facilityId: FAC, facilityName: 'PHC Bhamragad', name: 'Paracetamol 500 mg', category: 'Analgesic', dosageForm: 'Tablet',
        currentStock, unit: 'tabs', minimumRequiredStock: 100, isEssentialIPHS: true, batchNumber: 'B-1', expiryDate: '2027-12-31',
        status: currentStock >= 100 ? 'ADEQUATE' : 'LOW', lastRestocked: '2026-12-01', updatedAt,
    };
}
function booking(id: string, status: Appointment['status'], updatedAt: string): Appointment {
    return {
        id, patientId: `p-${id}`, patientName: 'Ramesh Kale', facilityId: FAC, facilityName: 'PHC Bhamragad', department: 'General OPD',
        requestedDate: '2026-12-22', slot: '09:00–10:00', status, createdVia: 'ASHA_BOOKED', createdAt: at(300), updatedAt,
    };
}
const queued = async (key: string) => (await DB.getSyncQueue()).find(i => i.id === key);

// ─────────────────────────────────────────────────────────────────────────────
print('\n1. QUEUED');
Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true, writable: true });
const t1 = token('tok-001', 'WAITING', at(20));
const s1 = stockLine('stk-001', 240, at(25));
const a1 = booking('apt-001', 'REQUESTED', at(30));
await queueQueueEntry(t1);
await queueStockLine(s1);
await queueAppointment(a1);
const [qt, qs, qa] = [await queued('queue:tok-001'), await queued('stock:stk-001'), await queued('appointment:apt-001')];
check('a token, a stock line and a booking each wait under their own key', Boolean(qt && qs && qa));
check('…as their own kinds', qt?.entityType === 'QUEUE' && qs?.entityType === 'MEDICINE' && qa?.entityType === 'APPOINTMENT');
check('…stamped with when they were changed, not when they were queued', qt?.createdAt === t1.updatedAt && qs?.createdAt === s1.updatedAt && qa?.createdAt === a1.updatedAt);
check('…each change with an id of its own', Boolean(qt?.changeId && qs?.changeId && qa?.changeId) && new Set([qt?.changeId, qs?.changeId, qa?.changeId]).size === 3);
check('nothing is sent while offline', calls.length === 0, `${calls.length} request(s)`);
const t1b = { ...t1, status: 'IN_CONSULTATION' as const, updatedAt: at(15) };
await queueQueueEntry(t1b);
check('a second change to the token replaces the first in the queue: one upload, the latest',
    (await DB.getSyncQueue()).filter(i => i.id === 'queue:tok-001').length === 1 && (await queued('queue:tok-001'))?.data?.status === 'IN_CONSULTATION');
const summary = await outboxSummary();
check('the outbox summary counts them, and knows the oldest', summary?.pending === 3 && summary.blocked === 0 && summary.oldestPendingAt === a1.updatedAt, JSON.stringify(summary));
check('…and no upload has happened yet', summary?.lastUploadAt === null);

// ─────────────────────────────────────────────────────────────────────────────
print('\n2. SENT');
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });
answer = () => json({ accepted: true, duplicate: false, updated: false }, 202);
const sent = await flushOutbox();
const byPath = (path: string) => calls.find(c => c.method === 'POST' && c.url.endsWith(path));
check('all three reach the district service', sent === 3, String(sent));
const qCall = byPath('/api/v1/records/queue');
check('the token goes to its own endpoint, verbatim, filed under its facility',
    qCall?.body?.id === 'tok-001' && qCall.body.facility_id === FAC && qCall.body.status === 'IN_CONSULTATION' && qCall.body.payload?.patientName === 'Sunita Pawar');
check('…with the time it was changed, which the service keeps the newest copy by', qCall?.body?.updated_at === t1b.updatedAt);
check('the stock line and the booking go to theirs', byPath('/api/v1/records/stock')?.body?.payload?.currentStock === 240 && byPath('/api/v1/records/appointments')?.body?.id === 'apt-001');
check('…and all leave the queue', (await DB.getSyncQueue()).length === 0);
check('the device remembers when it last got a record out', Boolean(lastUploadAt()) && Date.now() - Date.parse(lastUploadAt()!) < 60_000);

// ─────────────────────────────────────────────────────────────────────────────
print('\n3. RACE');
calls.length = 0;
const t2 = token('tok-002', 'WAITING', at(10));
const t2later = { ...t2, status: 'COMPLETED' as const, updatedAt: at(1) };
let raced = false;
answer = async call => {
    if (call.body?.id === 'tok-002' && call.body.status === 'WAITING' && !raced) {
        raced = true;
        // The doctor finishes the consultation while the first copy is on its way.
        await queueQueueEntry(t2later);
        return json({ accepted: true, duplicate: false, updated: false }, 202);
    }
    return json({ detail: 'service restarting' }, 503);
};
Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true, writable: true });
await queueQueueEntry(t2);
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });
await flushOutbox();
const left = await queued('queue:tok-002');
check('the older copy was sent', calls.some(c => c.body?.id === 'tok-002' && c.body.status === 'WAITING'));
check('the edit made meanwhile is still queued, not settled away with it', left?.data?.status === 'COMPLETED', JSON.stringify(left?.data?.status));
check('…it went next (the service was down, so it waits for a retry)', calls.some(c => c.body?.id === 'tok-002' && c.body.status === 'COMPLETED') && Boolean(left?.nextAttemptAt));
answer = () => json({ accepted: true, duplicate: false, updated: false }, 202);
await DB.addToSyncQueue({ ...left!, nextAttemptAt: undefined });
await flushOutbox();
check('…and goes up on the next pass', !(await queued('queue:tok-002')));

// ─────────────────────────────────────────────────────────────────────────────
print('\n4. NEWER WINS');
check('a record the device lacks is taken', districtCopyWanted(at(5), undefined, false));
check('an older copy on the device is replaced', districtCopyWanted(at(5), { updatedAt: at(50) }, false));
check('a newer copy on the device is kept', !districtCopyWanted(at(50), { updatedAt: at(5) }, false));
check('the same copy is not taken again', !districtCopyWanted(t1.updatedAt!, { updatedAt: t1.updatedAt }, false));
check('a change of its own still waiting to upload is never overwritten', !districtCopyWanted(at(1), { updatedAt: at(50) }, true));
check('a device copy from an older build (no stamp) gives way to a stamped one', districtCopyWanted(at(5), {}, false));
check('a service copy with no time does not replace anything', !districtCopyWanted('', { updatedAt: at(50) }, false));

// ─────────────────────────────────────────────────────────────────────────────
print('\n5. RESTORE');
calls.length = 0;
// What this (replacement) device already holds.
await DB.saveQueueEntry(token('tok-old', 'WAITING', at(120)));     // the district has a newer copy
await DB.saveQueueEntry(token('tok-mine', 'WAITING', at(5)));      // newer here than at the district
await DB.saveQueueEntry(token('tok-unsent', 'WAITING', at(90)));   // older, but changed here and waiting
Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true, writable: true });
await queueQueueEntry({ ...token('tok-unsent', 'COMPLETED', at(2)) });
await DB.saveQueueEntry(token('tok-unsent', 'COMPLETED', at(2)));
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });
const service: Record<string, { id: string; version: string; record: unknown }[]> = {
    queue: [
        { id: 'tok-new', version: at(30), record: token('tok-new', 'WAITING', at(30)) },
        { id: 'tok-old', version: at(40), record: token('tok-old', 'IN_CONSULTATION', at(40)) },
        { id: 'tok-mine', version: at(60), record: token('tok-mine', 'NO_SHOW', at(60)) },
        { id: 'tok-unsent', version: at(10), record: token('tok-unsent', 'NO_SHOW', at(10)) },
        { id: 'tok-elsewhere', version: at(10), record: token('tok-elsewhere', 'WAITING', at(10), 'phc-perimili') },
    ],
    stock: [{ id: 'stk-restored', version: at(15), record: stockLine('stk-restored', 75, at(15)) }],
    appointments: [{ id: 'apt-restored', version: at(15), record: booking('apt-restored', 'CONFIRMED', at(15)) }],
};
answer = call => {
    if (call.method !== 'GET') return json({ accepted: true, duplicate: false, updated: false }, 202);
    const url = new URL(call.url);
    const kind = url.pathname.split('/').pop()!;
    const rows = service[kind] ?? [];
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 500);
    const page = rows.slice(offset, offset + limit);
    if (url.searchParams.get('facility_id') !== FAC) return json({ detail: 'not yours' }, 403);
    return json({
        kind, facility_id: FAC, total: rows.length, offset, count: page.length,
        ids: page.map(r => r.id), updated_at: page.map(r => r.version),
        records: url.searchParams.get('ids_only') === 'true' ? [] : page.map(r => r.record),
    });
};
const counted = await countFacilityRecordsWanted(FAC, ['queue', 'stock', 'appointments']);
check('the device counts what it should take before downloading anything',
    counted.ok && counted.counts.queue?.total === 5 && counted.counts.stock?.wanted === 1 && counted.counts.appointments?.wanted === 1
    && calls.every(c => c.url.includes('ids_only=true')), JSON.stringify(counted));
const restoredQueue = await restoreFacilityRecords(FAC, 'queue');
check('it takes the token it lacked and the one it held an older copy of', restoredQueue.ok && restoredQueue.restored === 2, JSON.stringify(restoredQueue));
check('…the lacking one, as the district has it', (await DB.getQueueEntry('tok-new'))?.status === 'WAITING');
check('…the older one, brought up to date', (await DB.getQueueEntry('tok-old'))?.status === 'IN_CONSULTATION');
check('it keeps its own newer copy', (await DB.getQueueEntry('tok-mine'))?.status === 'WAITING');
check('…and its own change still waiting to upload', (await DB.getQueueEntry('tok-unsent'))?.status === 'COMPLETED' && (await queued('queue:tok-unsent'))?.data?.status === 'COMPLETED');
check('a record whose payload names another facility is not taken', !(await DB.getQueueEntry('tok-elsewhere')));
const again = await countFacilityRecordsWanted(FAC, ['queue']);
check('asked again, it wants nothing more it can take', again.ok && (again.counts.queue?.wanted ?? 9) <= 1, JSON.stringify(again));
const restoredStock = await restoreFacilityRecords(FAC, 'stock');
const restoredAppt = await restoreFacilityRecords(FAC, 'appointments');
check('stock counts and bookings come back too',
    restoredStock.ok && restoredStock.restored === 1 && (await DB.getMedicine('stk-restored'))?.currentStock === 75
    && restoredAppt.ok && restoredAppt.restored === 1 && (await DB.getAppointment('apt-restored'))?.status === 'CONFIRMED');
const audit = await DB.getAuditLog(200);
check('…audited as restored from the district, not as a count or a booking made here',
    audit.some(e => e.entityId === 'stk-restored' && e.action === 'RESTORED FROM DISTRICT')
    && audit.some(e => e.entityId === 'apt-restored' && e.action === 'RESTORED FROM DISTRICT')
    && !audit.some(e => e.entityId === 'apt-restored' && e.action === 'BOOK'));
check('restoring uploads nothing back', calls.every(c => c.method === 'GET'));
answer = () => json({ detail: 'Forbidden' }, 403);
const refusedRestore = await restoreFacilityRecords(FAC, 'stock');
check('a refusal is reported, not taken as "nothing to restore"', !refusedRestore.ok && refusedRestore.reason === 'forbidden');

// ─────────────────────────────────────────────────────────────────────────────
print('\n6. WHO');
check('a Medical Officer restores the queue, stock and bookings', restorableKinds('MO' as never).join() === 'queue,stock,appointments', restorableKinds('MO' as never).join());
check('an ANM restores none of them (the role manages none)', restorableKinds('ANM' as never).length === 0, restorableKinds('ANM' as never).join());
check('nobody signed in restores nothing', restorableKinds(null).length === 0);

// ─────────────────────────────────────────────────────────────────────────────
print('\n7. CHECK-IN');
calls.length = 0;
answer = () => json({ accepted: true, duplicate: false, updated: false }, 202);
const tenHoursAgo = at(600);
const report = buildReport({ pending: 4, blocked: 1, oldestPendingAt: tenHoursAgo, lastUploadAt: at(5) }, true, 'device-abc-123');
check('the report carries counts, times and whether the device encrypts', report.device_id === 'device-abc-123' && report.pending === 4 && report.blocked === 1 && report.encrypted === true && report.oldest_pending_at === tenHoursAgo, JSON.stringify(report));
check('…whether the relay holds its recovery copy, and the secret that proves it is this device — nothing else',
    Object.keys(report).sort().join() === 'app_version,blocked,device_id,device_secret,encrypted,last_upload_at,oldest_pending_at,pending,recoverable'
    && /^[0-9a-f]{64}$/.test(report.device_secret), Object.keys(report).sort().join());
check('the secret stays the same from one check-in to the next', buildReport({ pending: 0, blocked: 0, oldestPendingAt: null, lastUploadAt: null }, true).device_secret === report.device_secret);
Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true, writable: true });
check('offline, no check-in is attempted', !(await checkIn()) && calls.length === 0);
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true, writable: true });
setIdentityProvider(() => ({}));
check('signed out, none either', !(await checkIn()) && calls.length === 0);
setIdentityProvider(() => ({ Authorization: 'Bearer test-token' }));
check('signed in and online, the device checks in', await checkIn());
const hb = calls.find(c => c.url.endsWith('/api/v1/devices/heartbeat'));
const hbText = JSON.stringify(hb?.body ?? {});
check('…with what it is holding: one change waiting (the unsent token)', hb?.body?.pending === 1 && hb.body.blocked === 0, hbText);
check('…and no record, name or id in it', !/tok-|Sunita|Pawar|p-tok|patient/i.test(hbText), hbText);
check('…saying this device does not encrypt (no vault here)', hb?.body?.encrypted === false);
// Another device already checks in under this id (it named it first, or this one lost its secret).
calls.length = 0;
let conflicts = 1;
answer = call => (call.url.endsWith('/api/v1/devices/heartbeat') && conflicts-- > 0
    ? new Response('{"detail":"This device id belongs to another device"}', { status: 409 })
    : json({ accepted: true, duplicate: false, updated: false }, 202));
const refusedId = String(hb?.body?.device_id);
check('a device refused as another’s checks in again under a new id and secret, never shut out',
    (await checkIn()) && calls.length === 2 && calls[1].body?.device_id !== refusedId && calls[1].body?.device_secret !== hb?.body?.device_secret,
    JSON.stringify(calls.map(c => c.body?.device_id)));
check('…and keeps them', buildReport({ pending: 0, blocked: 0, oldestPendingAt: null, lastUploadAt: null }, true).device_id === calls[1].body?.device_id);
answer = () => json({ accepted: true, duplicate: false, updated: false }, 202);

// ─────────────────────────────────────────────────────────────────────────────
print('\n8. WARNING');
const now = Date.now();
const waiting = (hours: number, pending = 3, blocked = 0) => ({ pending, blocked, oldestPendingAt: new Date(now - hours * 3_600_000).toISOString(), lastUploadAt: null });
check('nothing waiting: no warning', unsentWarning({ pending: 0, blocked: 0, oldestPendingAt: null, lastUploadAt: null }, now, 12) === null);
check('waiting less than the line: no warning (waiting for signal is normal)', unsentWarning(waiting(11.5), now, 12) === null);
const warned = unsentWarning(waiting(30, 3, 2), now, 12);
check('waiting past the line: warned, with how many and how long', warned?.records === 5 && warned.hours === 30 && warned.refused === 2, JSON.stringify(warned));
check('the outbox unreadable (vault locked): no warning rather than a wrong one', unsentWarning(null, now, 12) === null);
check('NEXT_PUBLIC_UNSENT_WARN_HOURS=0 turns it off', unsentWarning(waiting(300), now, unsentWarnHours('0')) === null);
check('…unset or nonsense means 12 hours, a number sets it', unsentWarnHours(undefined) === 12 && unsentWarnHours('') === 12 && unsentWarnHours('soon') === 12 && unsentWarnHours('-4') === 12 && unsentWarnHours('6') === 6);
// A record changed again before it was ever sent has still been on this device only since its first change.
const twoDaysAgo = new Date(now - 48 * 3_600_000).toISOString();
const waitingItem = { id: 'patient:p-waiting-long', patientId: 'p-waiting-long', entityType: 'PATIENT' as const, data: { id: 'p-waiting-long' }, retryCount: 0 };
await DB.addToSyncQueue({ ...waitingItem, createdAt: twoDaysAgo, changeId: 'w-1' });
await DB.addToSyncQueue({ ...waitingItem, createdAt: new Date(now).toISOString(), changeId: 'w-2' });
const longWait = await outboxSummary();
check('editing a never-sent record keeps how long it has waited (the warning does not reset)',
    longWait?.oldestPendingAt === twoDaysAgo && (unsentWarning(longWait, now, 12)?.hours ?? 0) >= 48, JSON.stringify(longWait));
check('…while the queued change is the latest one', (await DB.getSyncQueue()).find(i => i.id === waitingItem.id)?.changeId === 'w-2');
await DB.removeFromSyncQueue(waitingItem.id);

print(failures === 0 ? '\nAll facility-sync checks passed.' : `\n${failures} facility-sync check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
