/**
 * Facility records and device check-ins — `npm run verify:facility-sync`
 *
 * A lost phone must not take its facility's day with it. OPD queue tokens,
 * appointments, stock lines, laboratory orders, maintenance tickets and the
 * bed report go to the district service through the same outbox as patients
 * (lib/sync/outbox.ts), a replacement device restores them (lib/sync/restore.ts),
 * and every device reports how much it is still holding back
 * (lib/sync/heartbeat.ts), so a phone that goes quiet with records on it is
 * visible while there may be time to find it.
 *
 *   1. WHO         only the facility's own staff (or a district role) queue an
 *                  upload; a citizen's own phone, or a worker posted elsewhere,
 *                  does not
 *   2. QUEUED      a save queues one upload per record, under its own key, with
 *                  its latest state, the time it was changed and an id of its own
 *   3. SENT        each goes up in the service's wire format, verbatim, and
 *                  leaves the queue; a refusal for this sign-in keeps it
 *   4. RACE        an edit made while the older copy is on its way is not lost
 *                  when that upload succeeds or fails: it stays queued, goes next
 *   5. NEWER WINS  a replacement device takes the district's copy only of a
 *                  record it lacks or holds an older copy of, never over a
 *                  change of its own still waiting to upload
 *   6. RESTORE     the same, end to end, for each kind — audited as a restore,
 *                  and never a record the payload files under another facility
 *   7. WHO         only roles that work with a kind restore it
 *   8. CHECK-IN    counts and times only: no record, name or id leaves in it
 *   9. WARNING     records on this device only for too long are flagged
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

type Call = { method: string; url: string; auth: string | null; body: any };
const calls: Call[] = [];
const accepted = () => new Response('{"accepted":true,"duplicate":false,"updated":false}', { status: 202 });
let answer: (call: Call) => Response | Promise<Response> = accepted;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const call = { method: init?.method ?? 'GET', url: String(input), auth: headers.get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return answer(call);
}) as typeof fetch;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const online = (value: boolean) => Object.defineProperty(globalThis.navigator, 'onLine', { value, configurable: true, writable: true });

const DB = await import('../lib/db');
const { flushOutbox, mayUploadFor, queueFacilityRecord, outboxSummary, lastUploadAt, uploadStatusOf } = await import('../lib/sync/outbox');
const { setIdentityProvider, fetchFacilityRecords } = await import('../lib/sync/cloudRecords');
const { districtCopyWanted, countFacilityRecordsWanted, restoreFacilityRecords, restorableKinds, FACILITY_RECORD_KINDS } = await import('../lib/sync/restore');
const { buildReport, checkIn } = await import('../lib/sync/heartbeat');
const { unsentWarning, unsentWarnHours } = await import('../lib/sync/unsentWarning');
type QueueEntry = import('../types/facility').QueueEntry;
type MedicineStockItem = import('../types/facility').MedicineStockItem;
type DiagnosticOrder = import('../types/facility').DiagnosticOrder;
type Appointment = import('../types/appointment').Appointment;
type MaintenanceTicket = import('../types/resources').MaintenanceTicket;
type FacilityResources = import('../types/resources').FacilityResources;

const FAC = 'phc-bhamragad';
const OTHER = 'phc-perimili';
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
function labOrder(id: string, status: DiagnosticOrder['status'], updatedAt: string, facilityId = FAC): DiagnosticOrder {
    return {
        id, patientId: `p-${id}`, patientName: 'Kamala Pawar', patientAge: 41, facilityId, facilityName: 'PHC Bhamragad', testName: 'Haemoglobin',
        category: 'Hematology', orderedBy: 'Dr Test', orderedAt: at(200), status, updatedAt,
    };
}
function ticket(id: string, status: MaintenanceTicket['status'], updatedAt: string, facilityId = FAC): MaintenanceTicket {
    return {
        id, facilityId, target: { kind: 'EQUIPMENT', equipment: 'OXYGEN' }, units: 1, severity: 'OUT_OF_ORDER',
        description: 'Concentrator will not start', status, reportedAt: at(400), reportedBy: 'Dr Test', updatedAt,
    };
}
function beds(occupied: number, updatedAt: string, facilityId = FAC): FacilityResources {
    return {
        facilityId, wards: [{ ward: 'GENERAL', total: 10, occupied }], equipment: [{ kind: 'OXYGEN', units: 2 }],
        shift: 'MORNING', staffOnDuty: [{ specialty: 'GENERAL_MEDICINE', count: 1 }], updatedAt, updatedBy: 'Dr Test',
    };
}
const queued = async (key: string) => (await DB.getSyncQueue()).find(i => i.id === key);
const pending = async () => (await DB.getSyncQueue()).filter(i => /^(queue|appointment|stock|diagnostic|ticket|resource):/.test(i.id));
const settle = () => new Promise(r => setTimeout(r, 30));

// The outbox registers this in startOutbox(), which needs a window.
DB.onFacilityRecordSaved((kind, record) => void queueFacilityRecord(kind, record));

// ─────────────────────────────────────────────────────────────────────────────
print('\n1. WHO QUEUES AN UPLOAD');
check('nobody signed in: no', !mayUploadFor({ actorRole: 'SYSTEM' }, FAC));
check('the facility’s own Medical Officer: yes', mayUploadFor({ actorRole: 'MO', actorFacilityId: FAC }, FAC));
check('a worker posted elsewhere: no', !mayUploadFor({ actorRole: 'MO', actorFacilityId: OTHER }, FAC));
check('the District Health Officer: yes', mayUploadFor({ actorRole: 'DHO', actorFacilityId: null }, FAC));
online(false);
await DB.saveAppointment(booking('apt-001', 'REQUESTED', at(30)));
await settle();
check('a booking made with nobody signed in is saved', (await DB.getAppointments()).some(a => a.id === 'apt-001'));
check('…and queues nothing that could never be sent', (await pending()).length === 0);

// ─────────────────────────────────────────────────────────────────────────────
print('\n2. QUEUED');
DB.setCurrentActor('u-mo', 'MO', 'Dr Test', FAC);
const t1 = token('tok-001', 'WAITING', at(20));
const s1 = stockLine('stk-001', 240, at(25));
await DB.saveQueueEntry(t1);
await DB.saveMedicine(s1);
await settle();
const [qt, qs] = [await queued('queue:tok-001'), await queued('stock:stk-001')];
check('a token and a stock line each wait under their own key, as their own kinds', qt?.entityType === 'QUEUE' && qs?.entityType === 'MEDICINE');
check('…stamped with when they were changed, not when they were queued', qt?.createdAt === t1.updatedAt && qs?.createdAt === s1.updatedAt);
check('…each change with an id of its own', Boolean(qt?.changeId && qs?.changeId) && qt?.changeId !== qs?.changeId);
await DB.updateQueueStatus('tok-001', 'IN_CONSULTATION', 'Dr Test');
await DB.updateQueueStatus('tok-001', 'COMPLETED');
await DB.updateAppointmentStatus('apt-001', 'CONFIRMED');
await settle();
check('a token called then completed is one pending upload, carrying its latest state',
    (await pending()).filter(i => i.id === 'queue:tok-001').length === 1 && (await queued('queue:tok-001'))?.data?.status === 'COMPLETED');
check('a booking the staff confirm is queued too', (await queued('appointment:apt-001'))?.entityType === 'APPOINTMENT' && (await queued('appointment:apt-001'))?.data?.status === 'CONFIRMED');
await DB.saveDiagnostic(labOrder('dx-001', 'ORDERED', at(12)));
await DB.saveDiagnostic({ ...labOrder('dx-001', 'COMPLETED', at(11)), resultSummary: '9.2 g/dL' });
await DB.saveMaintenanceTicket(ticket('mt-001', 'OPEN', at(10)), 'REPORTED');
await DB.saveMaintenanceTicket(ticket('mt-001', 'ASSIGNED', at(9)), 'ASSIGNED');
await DB.saveResources(beds(4, at(8)), 'GENERAL BEDS → 4/10');
await DB.adjustOccupancy(FAC, 'GENERAL', 1, DB.getCurrentActor(), 'ref-test');
await settle();
const lab = (await pending()).filter(i => i.id === 'diagnostic:dx-001');
check('a laboratory order and its result are one pending upload, with the result',
    lab.length === 1 && lab[0].entityType === 'DIAGNOSTIC' && lab[0].data.resultSummary === '9.2 g/dL', JSON.stringify(lab.map(i => i.data?.status)));
const repair = (await pending()).filter(i => i.id === 'ticket:mt-001');
check('a maintenance ticket reported then assigned is one pending upload, assigned',
    repair.length === 1 && repair[0].entityType === 'MAINTENANCE' && repair[0].data.status === 'ASSIGNED', JSON.stringify(repair.map(i => i.data?.status)));
const bedReport = (await pending()).filter(i => i.id === `resource:${FAC}`);
check('the bed report is keyed by the facility, and an admission updates the one pending upload',
    bedReport.length === 1 && bedReport[0].entityType === 'RESOURCES' && bedReport[0].data.wards[0].occupied === 5, JSON.stringify(bedReport.map(i => i.data?.wards)));
await DB.saveDiagnostic(labOrder('dx-elsewhere', 'ORDERED', at(5), OTHER));
await DB.saveMaintenanceTicket(ticket('mt-elsewhere', 'OPEN', at(5), OTHER), 'REPORTED');
await DB.saveResources(beds(1, at(5), OTHER), 'GENERAL BEDS → 1/10');
await settle();
check('another facility’s order, ticket or bed report is saved but not queued by this facility’s staff',
    !(await pending()).some(i => /elsewhere|phc-perimili/.test(i.id)), (await pending()).map(i => i.id).join());
check('nothing is sent while offline', calls.length === 0, `${calls.length} request(s)`);
const summary = await outboxSummary();
check('the outbox summary counts them, and knows the oldest', summary?.pending === 6 && summary.blocked === 0 && summary.oldestPendingAt === s1.updatedAt, JSON.stringify(summary));
check('…and no upload has happened yet', summary?.lastUploadAt === null);

// ─────────────────────────────────────────────────────────────────────────────
print('\n3. SENT');
online(true);
const queuedToken = await queued('queue:tok-001');
await flushOutbox();
check('online but signed out: nothing is sent, and it all stays queued', calls.length === 0 && (await pending()).length === 6);
setIdentityProvider(() => ({ Authorization: 'Bearer test-token' }));
const sent = await flushOutbox();
const byKind = (kind: string) => calls.find(c => c.body?.kind === kind);
check('all six reach the district service', sent === 6 && calls.length === 6, `sent ${sent}, calls ${calls.length}`);
check('…at the facility-records route, with the token', calls.every(c => c.method === 'POST' && c.url.endsWith('/api/v1/records/facility') && c.auth === 'Bearer test-token'));
const qCall = byKind('queue');
check('the token goes verbatim, filed under its facility',
    qCall?.body?.id === 'tok-001' && qCall.body.facility_id === FAC && qCall.body.payload?.status === 'COMPLETED' && qCall.body.payload?.patientName === 'Sunita Pawar');
check('…with the time it was changed, which the service keeps the newest copy by', qCall?.body?.updated_at === queuedToken?.createdAt && qCall?.body?.updated_at === qCall?.body?.payload?.updatedAt);
check('the bed report goes up keyed by its facility, as the device holds it',
    byKind('resource')?.body?.id === FAC && byKind('resource')?.body?.payload?.wards[0].occupied === 5 && !('id' in (byKind('resource')?.body?.payload ?? {})));
check('…and all leave the queue', (await DB.getSyncQueue()).length === 0 && (await uploadStatusOf('QUEUE', 'tok-001')) === 'UPLOADED' && (await uploadStatusOf('RESOURCES', FAC)) === 'UPLOADED');
check('the device remembers when it last got a record out', Boolean(lastUploadAt()) && Date.now() - Date.parse(lastUploadAt()!) < 60_000);
answer = () => new Response('refused', { status: 403 });
await DB.saveMedicine(stockLine('stk-001', 235, at(1)));
await settle();
await flushOutbox();
const held = await queued('stock:stk-001');
check('a refusal for this sign-in keeps it queued, not set aside', Boolean(held) && !held!.blockedReason && (await uploadStatusOf('MEDICINE', 'stk-001')) === 'PENDING');
answer = () => new Response('{"detail":"filed under another facility"}', { status: 409 });
await DB.addToSyncQueue({ ...held!, nextAttemptAt: undefined });
await flushOutbox();
check('a record the service will never take is set aside, and says so', Boolean((await queued('stock:stk-001'))?.blockedReason) && (await uploadStatusOf('MEDICINE', 'stk-001')) === 'BLOCKED');
await DB.removeFromSyncQueue('stock:stk-001');
answer = accepted;

// ─────────────────────────────────────────────────────────────────────────────
print('\n4. RACE');
calls.length = 0;
let raced = false;
answer = async call => {
    if (call.body?.id === 'tok-002' && call.body.payload.status === 'WAITING' && !raced) {
        raced = true;
        // The doctor finishes the consultation while the first copy is on its way.
        await DB.saveQueueEntry(token('tok-002', 'COMPLETED', at(1)));
        await settle();
        return accepted();
    }
    return json({ detail: 'service restarting' }, 503);
};
online(false);
await DB.saveQueueEntry(token('tok-002', 'WAITING', at(10)));
await settle();
online(true);
await flushOutbox();
const left = await queued('queue:tok-002');
check('the older copy was sent', calls.some(c => c.body?.id === 'tok-002' && c.body.payload.status === 'WAITING'));
check('the edit made meanwhile is still queued, not settled away with it', left?.data?.status === 'COMPLETED', JSON.stringify(left?.data?.status));
check('…it went next (the service was down, so it waits for a retry)', calls.some(c => c.body?.id === 'tok-002' && c.body.payload.status === 'COMPLETED') && Boolean(left?.nextAttemptAt));
answer = accepted;
await DB.addToSyncQueue({ ...left!, nextAttemptAt: undefined });
await flushOutbox();
check('…and goes up on the next pass', !(await queued('queue:tok-002')));
raced = false;
answer = async call => {
    if (!raced && call.body?.id === 'dx-race') {
        raced = true;
        await DB.saveDiagnostic(labOrder('dx-race', 'COMPLETED', at(1)));
        await settle();
    }
    return new Response('busy', { status: 503 });
};
online(false);
await DB.saveDiagnostic(labOrder('dx-race', 'ORDERED', at(9)));
await settle();
online(true);
await flushOutbox();
check('a result saved while the order’s upload failed is not put back to the order', (await queued('diagnostic:dx-race'))?.data.status === 'COMPLETED', String((await queued('diagnostic:dx-race'))?.data.status));
await DB.removeFromSyncQueue('diagnostic:dx-race');
answer = accepted;

// ─────────────────────────────────────────────────────────────────────────────
print('\n5. NEWER WINS');
check('a record the device lacks is taken', districtCopyWanted(at(5), undefined, false));
check('an older copy on the device is replaced', districtCopyWanted(at(5), { updatedAt: at(50) }, false));
check('a newer copy on the device is kept', !districtCopyWanted(at(50), { updatedAt: at(5) }, false));
check('the same copy is not taken again', !districtCopyWanted(t1.updatedAt!, { updatedAt: t1.updatedAt }, false));
check('a change of its own still waiting to upload is never overwritten', !districtCopyWanted(at(1), { updatedAt: at(50) }, true));
check('a device copy from an older build (no stamp) gives way to a stamped one', districtCopyWanted(at(5), {}, false));
check('a service copy with no time does not replace anything', !districtCopyWanted('', { updatedAt: at(50) }, false));

// ─────────────────────────────────────────────────────────────────────────────
print('\n6. RESTORE');
// What this (replacement) device already holds, and has no upload waiting for but one.
online(false);
DB.setCurrentActor('system', 'SYSTEM');
await DB.saveQueueEntry(token('tok-old', 'WAITING', at(120)));     // the district has a newer copy
await DB.saveQueueEntry(token('tok-mine', 'WAITING', at(5)));      // newer here than at the district
await DB.saveMaintenanceTicket(ticket('mt-mine', 'ASSIGNED', at(5)), 'ASSIGNED');
DB.setCurrentActor('u-mo', 'MO', 'Dr Test', FAC);
await DB.saveQueueEntry(token('tok-unsent', 'COMPLETED', at(90))); // older, but changed here and waiting
await settle();
online(true);
calls.length = 0;
const service: Record<string, { id: string; version: string; record: unknown }[]> = {
    queue: [
        { id: 'tok-elsewhere', version: at(10), record: token('tok-elsewhere', 'WAITING', at(10), OTHER) },
        { id: 'tok-mine', version: at(60), record: token('tok-mine', 'NO_SHOW', at(60)) },
        { id: 'tok-new', version: at(30), record: token('tok-new', 'WAITING', at(30)) },
        { id: 'tok-old', version: at(40), record: token('tok-old', 'IN_CONSULTATION', at(40)) },
        { id: 'tok-unsent', version: at(10), record: token('tok-unsent', 'NO_SHOW', at(10)) },
    ],
    appointment: [{ id: 'apt-restored', version: at(15), record: booking('apt-restored', 'CONFIRMED', at(15)) }],
    stock: [{ id: 'stk-restored', version: at(15), record: stockLine('stk-restored', 75, at(15)) }],
    diagnostic: [{ id: 'dx-restored', version: at(15), record: labOrder('dx-restored', 'SAMPLE_COLLECTED', at(15)) }],
    ticket: [
        { id: 'mt-mine', version: at(50), record: ticket('mt-mine', 'OPEN', at(50)) },
        { id: 'mt-restored', version: at(15), record: ticket('mt-restored', 'OPEN', at(15)) },
    ],
    resource: [{ id: FAC, version: at(0), record: beds(7, at(0)) }],
};
const asked: URL[] = [];
answer = call => {
    if (call.method !== 'GET') return accepted();
    const url = new URL(call.url);
    asked.push(url);
    if (!url.pathname.endsWith('/api/v1/records/facility') || url.searchParams.get('facility_id') !== FAC) return json({ detail: 'not yours' }, 403);
    const kind = url.searchParams.get('kind') ?? '';
    const rows = service[kind] ?? [];
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Number(url.searchParams.get('limit') ?? 500);
    const page = rows.slice(offset, offset + limit);
    return json({
        kind, facility_id: FAC, total: rows.length, offset, count: page.length,
        ids: page.map(r => r.id), updated_at: page.map(r => r.version),
        records: url.searchParams.get('ids_only') === 'true' ? [] : page.map(r => r.record),
    });
};
const counted = await countFacilityRecordsWanted(FAC, FACILITY_RECORD_KINDS);
check('the device counts what it should take before downloading anything',
    counted.ok && counted.counts.queue?.total === 5 && counted.counts.queue.wanted === 3 && counted.counts.stock?.wanted === 1 && counted.counts.appointment?.wanted === 1
    && counted.counts.diagnostic?.wanted === 1 && counted.counts.ticket?.wanted === 1 && counted.counts.resource?.wanted === 1
    && asked.every(u => u.searchParams.get('ids_only') === 'true'), JSON.stringify(counted));
const windowOf = (kind: string) => asked.find(u => u.searchParams.get('kind') === kind)?.searchParams.get('since_days');
check('the day’s records are asked for over a month, standing state over a year',
    ['queue', 'appointment', 'diagnostic'].every(k => windowOf(k) === '30') && ['stock', 'ticket', 'resource'].every(k => windowOf(k) === '365'),
    FACILITY_RECORD_KINDS.map(k => `${k}=${windowOf(k)}`).join(' '));
const restoredQueue = await restoreFacilityRecords(FAC, 'queue');
check('it takes the token it lacked and the one it held an older copy of', restoredQueue.ok && restoredQueue.restored === 2, JSON.stringify(restoredQueue));
check('…the lacking one, as the district has it', (await DB.getQueueEntry('tok-new'))?.status === 'WAITING');
check('…the older one, brought up to date', (await DB.getQueueEntry('tok-old'))?.status === 'IN_CONSULTATION');
check('it keeps its own newer copy', (await DB.getQueueEntry('tok-mine'))?.status === 'WAITING');
check('…and its own change still waiting to upload', (await DB.getQueueEntry('tok-unsent'))?.status === 'COMPLETED' && (await queued('queue:tok-unsent'))?.data?.status === 'COMPLETED');
check('a record whose payload names another facility is not taken', !(await DB.getQueueEntry('tok-elsewhere')));
const again = await countFacilityRecordsWanted(FAC, ['queue']);
check('asked again, it wants nothing more it can take', again.ok && (again.counts.queue?.wanted ?? 9) <= 1, JSON.stringify(again));
const others = [];
for (const kind of FACILITY_RECORD_KINDS.filter(k => k !== 'queue')) others.push(await restoreFacilityRecords(FAC, kind));
check('stock counts, bookings, laboratory orders, repairs and the bed report come back too',
    others.every(r => r.ok && r.restored === 1)
    && (await DB.getMedicine('stk-restored'))?.currentStock === 75
    && (await DB.getAppointment('apt-restored'))?.status === 'CONFIRMED'
    && (await DB.getAllDiagnostics()).find(d => d.id === 'dx-restored')?.status === 'SAMPLE_COLLECTED'
    && (await DB.getMaintenanceTickets()).some(t => t.id === 'mt-restored')
    && (await DB.getAllResources()).find(r => r.facilityId === FAC)?.wards[0].occupied === 7, JSON.stringify(others));
check('…a repair it already held keeps its own state', (await DB.getMaintenanceTickets()).find(t => t.id === 'mt-mine')?.status === 'ASSIGNED');
check('…and another facility’s bed report is left alone', (await DB.getAllResources()).find(r => r.facilityId === OTHER)?.wards[0].occupied === 1);
await (await DB.getDB()).delete('facilityResources', FAC);
const noReport = await countFacilityRecordsWanted(FAC, ['resource']);
check('a device with no bed report at all counts it as missing', noReport.ok && noReport.counts.resource?.wanted === 1);
const audit = await DB.getAuditLog(300);
check('…audited as restored from the district, not as a count, a booking or a report made here',
    ['stk-restored', 'apt-restored', 'mt-restored', FAC].every(id => audit.some(e => e.entityId === id && e.action === 'RESTORED FROM DISTRICT'))
    && !audit.some(e => (e.entityId === 'apt-restored' && e.action === 'BOOK') || (e.entityId === 'mt-restored' && e.action !== 'RESTORED FROM DISTRICT')));
await settle();
check('restoring uploads nothing back', calls.every(c => c.method === 'GET') && (await pending()).map(i => i.id).join() === 'queue:tok-unsent', (await pending()).map(i => i.id).join());
answer = () => json({ detail: 'Forbidden' }, 403);
const refusedRestore = await restoreFacilityRecords(FAC, 'stock');
check('a refusal is reported, not taken as "nothing to restore"', !refusedRestore.ok && refusedRestore.reason === 'forbidden');
answer = () => json({ total: 'many' });
const malformed = await fetchFacilityRecords('stock', FAC);
check('…and so is an answer in the wrong shape', !malformed.ok && malformed.reason === 'error');

// ─────────────────────────────────────────────────────────────────────────────
print('\n7. WHO RESTORES');
const kindsOf = (role: string) => restorableKinds(role as never).join();
check('a Medical Officer restores every kind', kindsOf('MO') === 'queue,appointment,stock,diagnostic,ticket,resource', kindsOf('MO'));
check('a hospital administrator restores the repairs and the bed report', kindsOf('HOSPITAL_ADMIN') === 'ticket,resource', kindsOf('HOSPITAL_ADMIN'));
check('a specialist restores the laboratory orders', kindsOf('SPECIALIST').split(',').includes('diagnostic') && !kindsOf('SPECIALIST').includes('queue'), kindsOf('SPECIALIST'));
check('an ANM restores none of them (the role works with none)', kindsOf('ANM') === '', kindsOf('ANM'));
check('nobody signed in restores nothing', restorableKinds(null).length === 0);

// ─────────────────────────────────────────────────────────────────────────────
print('\n8. CHECK-IN');
calls.length = 0;
answer = () => json({ accepted: true, duplicate: false, updated: false }, 202);
const tenHoursAgo = at(600);
const report = buildReport({ pending: 4, blocked: 1, oldestPendingAt: tenHoursAgo, lastUploadAt: at(5) }, true, 'device-abc-123');
check('the report carries counts, times and whether the device encrypts', report.device_id === 'device-abc-123' && report.pending === 4 && report.blocked === 1 && report.encrypted === true && report.oldest_pending_at === tenHoursAgo, JSON.stringify(report));
check('…whether the relay holds its recovery copy, and the secret that proves it is this device — nothing else',
    Object.keys(report).sort().join() === 'app_version,blocked,device_id,device_secret,encrypted,last_upload_at,oldest_pending_at,pending,recoverable'
    && /^[0-9a-f]{64}$/.test(report.device_secret), Object.keys(report).sort().join());
check('the secret stays the same from one check-in to the next', buildReport({ pending: 0, blocked: 0, oldestPendingAt: null, lastUploadAt: null }, true).device_secret === report.device_secret);
online(false);
check('offline, no check-in is attempted', !(await checkIn()) && calls.length === 0);
online(true);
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
print('\n9. WARNING');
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
