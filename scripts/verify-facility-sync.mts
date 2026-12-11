/**
 * Facility working records leave the device — `npm run verify:facility-sync`
 *
 * Queue tokens, appointments, stock lines, diagnostic orders, maintenance
 * tickets and the facility's bed/equipment report used to exist on one phone
 * only. They now go to the district service through the same outbox as patients:
 *
 *   1. WHO      only the facility's own staff (or a district role) queue an upload;
 *               a citizen's own phone, or a worker posted elsewhere, does not
 *   2. QUEUE    a save queues one upload per record, carrying its latest state
 *   3. UPLOAD   the outbox sends it in the service's wire format and clears it
 *   4. RESTORE  a replacement device gets back what it lacks, overwrites nothing
 *               it holds, and does not upload what it just restored
 *   5. TOTALS   the district summary is read from the service, and a failure is
 *               a reason, never zeros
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
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });

type Call = { method: string; url: string; auth: string | null; body: any };
const calls: Call[] = [];
let answer: (call: Call) => Response = () => new Response('{"accepted":true}', { status: 202 });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const call = { method: init?.method ?? 'GET', url: String(input), auth: headers.get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null };
    calls.push(call);
    return answer(call);
}) as typeof fetch;

const db = await import('../lib/db');
const outbox = await import('../lib/sync/outbox');
const cloud = await import('../lib/sync/cloudRecords');
const restore = await import('../lib/sync/restore');

const FACILITY = 'phc-bhamragad';
const token = (id: string, status = 'WAITING') => ({
    id, tokenNumber: 'T-001', sequence: 1, patientId: 'p-1', patientName: 'Sunita Wakchaure', patientAge: 30, patientGender: 'F',
    facilityId: FACILITY, facilityName: 'PHC', registeredAt: new Date().toISOString(), priority: 'GREEN', chiefComplaint: 'fever', status,
}) as any;
const stock = (id: string, currentStock: number) => ({
    id, facilityId: FACILITY, facilityName: 'PHC', name: 'ORS', category: 'Rehydration', dosageForm: 'Packet', currentStock, unit: 'packs',
    minimumRequiredStock: 10, isEssentialIPHS: true, batchNumber: 'B1', expiryDate: '2027-01-01', status: 'ADEQUATE', lastRestocked: '2026-11-01',
}) as any;
const appointment = (id: string) => ({
    id, patientId: 'p-2', patientName: 'Asha', facilityId: FACILITY, facilityName: 'PHC', department: 'General OPD',
    requestedDate: '2026-11-12', slot: '09:00–10:00', status: 'REQUESTED', createdVia: 'CITIZEN_PORTAL', createdAt: new Date().toISOString(),
}) as any;
const diagnostic = (id: string, status = 'ORDERED', facilityId = FACILITY) => ({
    id, patientId: 'p-3', patientName: 'Kamala Pawar', patientAge: 41, facilityId, facilityName: 'PHC', testName: 'Haemoglobin',
    category: 'Hematology', orderedBy: 'Dr Test', orderedAt: new Date().toISOString(), status,
}) as any;
const ticket = (id: string, status = 'OPEN', facilityId = FACILITY) => ({
    id, facilityId, target: { kind: 'EQUIPMENT', equipment: 'OXYGEN' }, units: 1, severity: 'OUT_OF_ORDER',
    description: 'Concentrator will not start', status, reportedAt: new Date().toISOString(), reportedBy: 'Dr Test',
}) as any;
const beds = (occupied: number, facilityId = FACILITY) => ({
    facilityId, wards: [{ ward: 'GENERAL', total: 10, occupied }], equipment: [{ kind: 'OXYGEN', units: 2 }],
    shift: 'MORNING', staffOnDuty: [{ specialty: 'GENERAL_MEDICINE', count: 1 }], updatedAt: new Date().toISOString(), updatedBy: 'Dr Test',
}) as any;
const pending = async () => (await db.getSyncQueue()).filter(i => /^(queue|appointment|stock|diagnostic|ticket|resource):/.test(i.id));

// The outbox registers this in startOutbox(), which needs a window.
db.onFacilityRecordSaved((kind, record) => void outbox.queueFacilityRecord(kind, record));
const settle = () => new Promise(r => setTimeout(r, 30));

print('\n1. WHO QUEUES AN UPLOAD');
check('nobody signed in → no', !outbox.mayUploadFor({ actorRole: 'SYSTEM' }, FACILITY));
check('the facility\'s own Medical Officer → yes', outbox.mayUploadFor({ actorRole: 'MO', actorFacilityId: FACILITY }, FACILITY));
check('a worker posted elsewhere → no', !outbox.mayUploadFor({ actorRole: 'MO', actorFacilityId: 'phc-perimili' }, FACILITY));
check('the District Health Officer → yes', outbox.mayUploadFor({ actorRole: 'DHO', actorFacilityId: null }, FACILITY));
cloud.setIdentityProvider(() => ({}));
await db.saveAppointment(appointment('A-1'));
await settle();
check('a booking made with nobody signed in is saved…', (await db.getAppointments()).some(a => a.id === 'A-1'));
check('…and queues nothing that could never be sent', (await pending()).length === 0);

print('\n2. A SAVE QUEUES ONE UPLOAD');
db.setCurrentActor('u-mo', 'MO', 'Dr Test', FACILITY);
await db.saveQueueEntry(token('Q-1'));
await settle();
await db.updateQueueStatus('Q-1', 'IN_CONSULTATION', 'Dr Test');
await db.updateQueueStatus('Q-1', 'COMPLETED');
await settle();
let queued = await pending();
check('a token called then completed is one pending upload', queued.filter(i => i.id === 'queue:Q-1').length === 1, queued.map(i => i.id).join());
check('…carrying its latest state', queued.find(i => i.id === 'queue:Q-1')?.data.status === 'COMPLETED');
await db.saveMedicine(stock('MED-1', 40));
await db.updateAppointmentStatus('A-1', 'CONFIRMED');
await settle();
queued = await pending();
check('a stock change and a staff-confirmed booking are queued too',
    queued.some(i => i.id === 'stock:MED-1' && i.entityType === 'MEDICINE') && queued.some(i => i.id === 'appointment:A-1' && i.entityType === 'APPOINTMENT'), queued.map(i => i.id).join());
await db.saveDiagnostic(diagnostic('DX-1'));
await db.saveDiagnostic(diagnostic('DX-1', 'COMPLETED'));
await db.saveMaintenanceTicket(ticket('MT-1'), 'REPORTED');
await db.saveMaintenanceTicket(ticket('MT-1', 'ASSIGNED'), 'ASSIGNED');
await db.saveResources(beds(4), 'GENERAL BEDS → 4/10');
await db.adjustOccupancy(FACILITY, 'GENERAL', 1, db.getCurrentActor(), 'ref-test');
await settle();
queued = await pending();
const lab = queued.filter(i => i.id === 'diagnostic:DX-1');
check('a diagnostic order and its result are one pending upload, with the result',
    lab.length === 1 && lab[0].entityType === 'DIAGNOSTIC' && lab[0].data.status === 'COMPLETED', JSON.stringify(lab.map(i => i.data?.status)));
const tk = queued.filter(i => i.id === 'ticket:MT-1');
check('a maintenance ticket reported then assigned is one pending upload, assigned',
    tk.length === 1 && tk[0].entityType === 'MAINTENANCE' && tk[0].data.status === 'ASSIGNED', JSON.stringify(tk.map(i => i.data?.status)));
const bedReport = queued.filter(i => i.id === `resource:${FACILITY}`);
check('the bed report is keyed by the facility, and an admission updates the one pending upload',
    bedReport.length === 1 && bedReport[0].entityType === 'RESOURCES' && bedReport[0].data.wards[0].occupied === 5,
    JSON.stringify(bedReport.map(i => i.data?.wards)));
await db.saveDiagnostic(diagnostic('DX-X', 'ORDERED', 'phc-perimili'));
await db.saveMaintenanceTicket(ticket('MT-X', 'OPEN', 'phc-perimili'), 'REPORTED');
const perimiliBefore = (await db.getAllResources()).find(r => r.facilityId === 'phc-perimili');
await db.saveResources(beds(1, 'phc-perimili'), 'GENERAL BEDS → 1/10');
await settle();
queued = await pending();
check('another facility\'s lab order, ticket or bed report is saved but not queued by this facility\'s staff',
    !queued.some(i => /DX-X|MT-X|phc-perimili/.test(i.id)), queued.map(i => i.id).join());
check('no network call was needed to save', calls.length === 0, `${calls.length} call(s)`);

print('\n3. THE OUTBOX SENDS IT');
cloud.setIdentityProvider(() => ({ Authorization: 'Bearer test-token' }));
const sent = await outbox.flushOutbox();
check('all six go up', sent === 6 && calls.length === 6, `sent ${sent}, calls ${calls.length}`);
const q = calls.find(c => c.body?.kind === 'queue');
check('to the facility-records route, with the token', Boolean(q) && q!.url.endsWith('/api/v1/records/facility') && q!.method === 'POST' && q!.auth === 'Bearer test-token');
check('in the wire format the service reads', q?.body.id === 'Q-1' && q?.body.facility_id === FACILITY && q?.body.payload.status === 'COMPLETED' && !Number.isNaN(Date.parse(q?.body.updated_at)));
const dx = calls.find(c => c.body?.kind === 'diagnostic');
check('a diagnostic order goes up with its id and result', dx?.body.id === 'DX-1' && dx?.body.facility_id === FACILITY && dx?.body.payload.status === 'COMPLETED');
const mt = calls.find(c => c.body?.kind === 'ticket');
check('a maintenance ticket goes up with its id', mt?.body.id === 'MT-1' && mt?.body.facility_id === FACILITY && mt?.body.payload.status === 'ASSIGNED');
const rs = calls.find(c => c.body?.kind === 'resource');
check('the bed report goes up keyed by its facility, as the device holds it',
    rs?.body.id === FACILITY && rs?.body.facility_id === FACILITY && rs?.body.payload.wards[0].occupied === 5 && !('id' in (rs?.body.payload ?? {})));
check('and the queue is clear', (await pending()).length === 0);
answer = () => new Response('refused', { status: 403 });
await db.saveMedicine(stock('MED-1', 35));
await settle();
await outbox.flushOutbox();
const held = (await pending()).find(i => i.id === 'stock:MED-1');
check('a refusal for this sign-in keeps it queued, not discarded', Boolean(held) && !held!.blockedReason);
await db.removeFromSyncQueue('stock:MED-1');

// A change saved while the previous version of the same record is still on its
// way up must not be lost when that upload is acknowledged or retried.
calls.length = 0;
let raced = false;
answer = (async (call: Call) => {
    if (!raced && call.body?.id === 'MT-RACE') {
        raced = true;
        await db.saveMaintenanceTicket(ticket('MT-RACE', 'RESOLVED'), 'RESOLVED');
    }
    return new Response('{"accepted":true}', { status: 202 });
}) as unknown as typeof answer;
await db.saveMaintenanceTicket(ticket('MT-RACE', 'OPEN'), 'REPORTED');
await settle();
await outbox.flushOutbox();
await settle();
const raceSent = calls.filter(c => c.body?.id === 'MT-RACE').map(c => c.body.payload.status);
check('a ticket resolved while its report was uploading still goes up resolved',
    raceSent.join() === 'OPEN,RESOLVED' && !(await pending()).some(i => i.id === 'ticket:MT-RACE'), `${raceSent.join()} / ${(await pending()).map(i => i.id).join()}`);
calls.length = 0;
raced = false;
answer = (async (call: Call) => {
    if (!raced && call.body?.id === 'DX-RACE') {
        raced = true;
        await db.saveDiagnostic(diagnostic('DX-RACE', 'COMPLETED'));
    }
    return new Response('busy', { status: 503 });
}) as unknown as typeof answer;
await db.saveDiagnostic(diagnostic('DX-RACE', 'ORDERED'));
await settle();
await outbox.flushOutbox();
await settle();
const raceHeld = (await pending()).find(i => i.id === 'diagnostic:DX-RACE');
check('a lab result saved while the order\'s upload failed is not put back to the order',
    raceHeld?.data.status === 'COMPLETED', String(raceHeld?.data.status));
await db.removeFromSyncQueue('diagnostic:DX-RACE');
answer = () => new Response('{"accepted":true}', { status: 202 });

print('\n4. A REPLACEMENT DEVICE RESTORES');
calls.length = 0;
const atService: Record<string, any[]> = {
    queue: [token('Q-1', 'WAITING'), token('Q-7', 'COMPLETED'), { ...token('Q-8'), facilityId: 'phc-perimili' }],
    appointment: [appointment('A-9')],
    stock: [stock('MED-1', 999), stock('MED-2', 12)],
    diagnostic: [diagnostic('DX-1', 'ORDERED'), diagnostic('DX-9', 'COMPLETED'), diagnostic('DX-8', 'ORDERED', 'phc-perimili')],
    ticket: [ticket('MT-1', 'OPEN'), ticket('MT-9', 'RESOLVED'), ticket('MT-8', 'OPEN', 'phc-perimili')],
    resource: [beds(0), beds(9, 'phc-perimili')],
};
answer = call => {
    const kind = new URL(call.url).searchParams.get('kind') ?? '';
    return new Response(JSON.stringify({ facility_id: FACILITY, kind, count: atService[kind].length, records: atService[kind] }), { status: 200 });
};
const counted = await restore.countMissingWorkingRecords(FACILITY);
check('it counts what the device lacks', counted === 5, String(counted));
const result = await restore.restoreFacilityWorkingRecords(FACILITY);
check('it restores the token, appointment, stock line, lab order and ticket it lacks',
    result.restored.queue === 1 && result.restored.appointment === 1 && result.restored.stock === 1
    && result.restored.diagnostic === 1 && result.restored.ticket === 1 && result.restored.resource === 0 && result.failed.length === 0, JSON.stringify(result));
const windowOf = (kind: string) => calls.find(c => c.url.includes(`kind=${kind}&`))?.url.match(/since_days=(\d+)/)?.[1];
check('the day\'s records are asked for over a month, standing state over a year',
    windowOf('queue') === '30' && windowOf('diagnostic') === '30' && windowOf('ticket') === '365' && windowOf('resource') === '365' && windowOf('stock') === '365',
    ['queue', 'diagnostic', 'stock', 'ticket', 'resource'].map(k => `${k}=${windowOf(k)}`).join(' '));
check('the lab order it already held keeps its result', (await db.getAllDiagnostics()).find(d => d.id === 'DX-1')?.status === 'COMPLETED');
check('the ticket it already held keeps its own state', (await db.getMaintenanceTickets()).find(t => t.id === 'MT-1')?.status === 'ASSIGNED');
check('the bed report it already held keeps its own occupancy',
    (await db.getAllResources()).find(r => r.facilityId === FACILITY)?.wards[0].occupied === 5);
check('another facility\'s lab order, ticket and bed report are not taken',
    !(await db.getAllDiagnostics()).some(d => d.id === 'DX-8') && !(await db.getMaintenanceTickets()).some(t => t.id === 'MT-8')
    && (await db.getAllResources()).find(r => r.facilityId === 'phc-perimili')?.wards[0].occupied === 1,
    JSON.stringify({ perimiliBefore: perimiliBefore?.wards?.[0] }));
// A replacement device in production starts with no bed report at all.
await (await db.getDB()).delete('facilityResources', FACILITY);
check('a device with no bed report counts it as missing', (await restore.countMissingWorkingRecords(FACILITY)) === 1);
const again = await restore.restoreFacilityWorkingRecords(FACILITY);
check('…and restores it, and nothing else twice',
    again.restored.resource === 1 && Object.values(again.restored).reduce((a, b) => a + b, 0) === 1, JSON.stringify(again));
check('the restored bed report is the service\'s copy', (await db.getAllResources()).find(r => r.facilityId === FACILITY)?.wards[0].occupied === 0);
check('the token it already held keeps its own state', (await db.getQueueEntries()).find(e => e.id === 'Q-1')?.status === 'COMPLETED');
check('the stock line it already held keeps its own count', (await db.getAllMedicines()).find(m => m.id === 'MED-1')?.currentStock === 35);
check('a record filed under another facility is not taken', !(await db.getQueueEntries()).some(e => e.id === 'Q-8'));
await settle();
check('nothing restored is queued to upload again', (await pending()).length === 0, (await pending()).map(i => i.id).join());
check('only reads were made', calls.every(c => c.method === 'GET') && calls.every(c => c.url.includes(`facility_id=${FACILITY}`)));
answer = call => (call.url.includes('kind=stock') ? new Response('', { status: 500 }) : new Response(JSON.stringify({ records: [] }), { status: 200 }));
const partial = await restore.restoreFacilityWorkingRecords(FACILITY);
check('one kind failing is reported and does not stop the others', partial.failed.join() === 'stock');
check('a count that cannot be made is null, not zero', (await restore.countMissingWorkingRecords(FACILITY)) === null);

print('\n5. DISTRICT TOTALS COME FROM THE SERVICE');
const summary = { window_days: 30, generated_at: new Date().toISOString(), facilities_reporting: 2, patients: 4, triage: { red: 1, yellow: 1, green: 1 },
    untriaged: 1, referrals_raised: 1, referrals_open: 1, referrals_completed: 0, referrals_cancelled: 0, facilities: [] };
answer = () => new Response(JSON.stringify(summary), { status: 200 });
calls.length = 0;
const got = await cloud.fetchRecordsSummary(7);
check('the summary is read with the window asked for', got.ok && got.summary.patients === 4 && calls[0].url.endsWith('/api/v1/district/records-summary?days=7'));
answer = () => new Response('', { status: 403 });
const refusedRead = await cloud.fetchRecordsSummary();
check('a refusal is a reason, never zeros', !refusedRead.ok && refusedRead.reason === 'forbidden');
answer = () => new Response('{"patients":"many"}', { status: 200 });
check('an answer in the wrong shape is an error', !(await cloud.fetchRecordsSummary()).ok);
cloud.setIdentityProvider(() => ({}));
const noSession = await cloud.fetchRecordsSummary();
check('signed in on this device only: it says so', !noSession.ok && noSession.reason === 'no-session');

print(failures === 0 ? '\nAll facility-sync checks passed' : `\n${failures} check(s) FAILED`);
process.exit(failures === 0 ? 0 : 1);
