/**
 * Ids, clocks and merges — `npm run verify:sync-merge`
 *
 *   1. IDS    patient and referral ids carry enough randomness for a district
 *   2. CLOCK  a device told the relay's time stamps its changes on it
 *   3. MERGE  two copies edited apart keep both edits
 *   4. RELAY  the relay merges the same way and hands back the kept copy
 */

import type { AddressInfo } from 'node:net';

const { newPatientId, newReferralId } = await import('../lib/ids');
const clock = await import('../lib/sync/clock');
const { stampChange, patientVersion } = await import('../lib/sync/patientVersion');
const { mergePatients } = await import('../lib/sync/patientMerge');
const { patientProblem } = await import('../server/relay/patientShape');
const { createRelay } = await import('../server/relay/app');
const { MemoryStore } = await import('../server/relay/store');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else { failures += 1; console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`); }
}

console.log('\n1. IDS');
{
    const ids = new Set(Array.from({ length: 20000 }, () => newPatientId()));
    const one = newPatientId();
    check('a patient id is PAT- and 16 hex digits (64 random bits, was 32)', /^PAT-[0-9A-F]{16}$/.test(one), one);
    check('an unidentified emergency patient keeps the PAT-EMG- prefix', /^PAT-EMG-[0-9A-F]{16}$/.test(newPatientId('EMERGENCY')));
    check('20,000 ids, no two alike', ids.size === 20000);
    check('a referral id is REF-YYMMDD- and 10 hex digits (was 5)', /^REF-261110-[0-9A-F]{10}$/.test(newReferralId(new Date(2026, 10, 10))), newReferralId(new Date(2026, 10, 10)));
    check('the relay accepts the new ids, and still the old short ones', patientProblem({ id: one, timestamp: new Date().toISOString() }) === null && patientProblem({ id: 'PAT-1A2B3C4D', timestamp: new Date().toISOString() }) === null);
}

console.log('\n2. CLOCK');
{
    clock.resetClockForTests();
    const real = Date.UTC(2026, 10, 10, 9, 0, 0);
    check('never told the relay\'s time: the device clock is used as it is', clock.syncedNow(real).getTime() === real && clock.clockProblem() === null);
    clock.noteServerTime(real + 40_000, real);
    check('40 seconds apart is network delay, not a wrong clock', clock.syncedNow(real).getTime() === real && clock.clockProblem() === null);
    const wrong = real + 365 * 86400_000; // the tablet thinks it is next year
    clock.noteServerTime(real, wrong);
    check('a tablet a year ahead, told the relay\'s time, stamps changes with the real time', Math.abs(clock.syncedNow(wrong).getTime() - real) < 1000);
    check('…and its next change, an hour later by its own clock, is an hour later', clock.syncedNow(wrong + 3600_000).getTime() === real + 3600_000);
    check('…and the worker is told the device date is wrong', /365 days ahead/.test(clock.clockProblem() ?? ''), clock.clockProblem() ?? '');
    const stamped = stampChange({ timestamp: new Date(real).toISOString() }, clock.syncedNow(wrong));
    check('stampChange uses the corrected time', patientVersion(stamped) === real);
    clock.noteServerTime(real, real - 3 * 3600_000);
    check('a tablet three hours behind is corrected forward', clock.syncedNow(real - 3 * 3600_000).getTime() === real && /3 hours behind/.test(clock.clockProblem() ?? ''));
    clock.noteServerTime('soon', real); clock.noteServerTime(-5, real);
    check('nonsense from the wire changes nothing', /3 hours behind/.test(clock.clockProblem() ?? ''));
    clock.noteServerTime(real, real);
    check('once the device date is set right the correction goes away', clock.clockProblem() === null);
    clock.resetClockForTests();
}

const t0 = Date.UTC(2026, 10, 10, 6, 0, 0);
const at = (minutes: number) => new Date(t0 + minutes * 60_000).toISOString();
const visit = (visitId: string, minutes: number) => ({ visitId, patientId: 'PAT-MERGE0000000001', date: at(minutes), chiefComplaint: 'fever' });
const review = (reviewerId: string, minutes: number, clinician: 'RED' | 'YELLOW' | 'GREEN') => ({ at: at(minutes), reviewerId, clinician, tool: 'GREEN', facilityId: 'phc-x' });
const flag = (type: string, minutes: number, extra: Record<string, unknown> = {}) => ({ type, identifiedDate: at(minutes), severity: 'HIGH', nextFollowUpDate: at(minutes + 10000), ...extra });
const base = {
    id: 'PAT-MERGE0000000001', name: 'Sunita', age: 27, timestamp: at(0), updatedAt: at(0), triageStatus: 'GREEN', triagePriority: 'ROUTINE',
    vitals: { spo2: 98, heartRate: 80, injuryType: 'ANC visit' }, phone: '9000000001',
    visits: [visit('v1', 0)], triageReviews: [] as ReturnType<typeof review>[], highRiskFlags: [] as ReturnType<typeof flag>[],
};

console.log('\n3. MERGE');
{
    // The sub-centre adds a follow-up visit and a phone number at +10; the PHC, out of touch, records a clinician's triage and a risk flag at +20.
    const sc = { ...base, updatedAt: at(10), phone: '9000000002', visits: [visit('v1', 0), visit('v2', 10)] };
    const phc = { ...base, updatedAt: at(20), name: 'Sunita Devi', triageReviews: [review('u-mo', 20, 'YELLOW')], highRiskFlags: [flag('MATERNAL', 20)], triageStatus: 'YELLOW', triagePriority: 'URGENT' };

    const atSc = mergePatients(sc, phc);
    const atPhc = mergePatients(phc, sc);
    check('whole-record last-write-wins would have dropped the sub-centre\'s visit; the merge keeps it', atSc.patient.visits.map(v => v.visitId).join() === 'v1,v2' && atSc.combined);
    check('…and keeps the PHC\'s triage review and risk flag', atSc.patient.triageReviews.length === 1 && atSc.patient.highRiskFlags.length === 1);
    check('single fields come from the later copy (the PHC\'s name; its phone, not the earlier edit)', atSc.patient.name === 'Sunita Devi' && atSc.patient.phone === '9000000001');
    check('both devices arrive at the same record, whichever merges', JSON.stringify(atSc.patient) === JSON.stringify(atPhc.patient));
    check('the combined record is one millisecond newer than either, so every holder takes it', patientVersion(atSc.patient) === patientVersion(phc) + 1);
    const again = mergePatients(atSc.patient, sc);
    const again2 = mergePatients(atSc.patient, phc);
    check('either original arriving again changes nothing (no loop)', !again.changed && !again.combined && !again2.changed);
    check('a holder of an original takes the combined record whole', mergePatients(sc, atSc.patient).changed && !mergePatients(sc, atSc.patient).combined && mergePatients(sc, atSc.patient).patient === atSc.patient);

    // Raise only.
    const reviewedEarlier = { ...base, updatedAt: at(5), triageStatus: 'RED', triagePriority: 'EMERGENCY', triageReviews: [review('u-mo', 5, 'RED')] };
    const editedLater = { ...base, updatedAt: at(30), phone: '9000000003' };
    const raised = mergePatients(editedLater, reviewedEarlier).patient;
    check('a clinician\'s RED that the later copy never saw still raises the record to RED', raised.triageStatus === 'RED' && raised.triagePriority === 'EMERGENCY' && raised.phone === '9000000003');
    const lowerReview = { ...base, updatedAt: at(5), triageReviews: [review('u-mo', 5, 'GREEN')] };
    const laterRed = { ...base, updatedAt: at(30), triageStatus: 'RED', triagePriority: 'EMERGENCY' };
    check('…and a lower one never lowers it', mergePatients(laterRed, lowerReview).patient.triageStatus === 'RED' && mergePatients(laterRed, lowerReview).patient.triageReviews.length === 1);

    // A follow-up updates a flag in place: same flag, not a second one.
    const flagged = { ...base, updatedAt: at(40), highRiskFlags: [flag('MATERNAL', 20)] };
    const followedUp = { ...base, updatedAt: at(50), highRiskFlags: [flag('MATERNAL', 20, { lastVisitAt: at(50), overdueDays: 0 })] };
    const one = mergePatients(flagged, followedUp);
    check('a follow-up recorded on a flag updates that flag, it does not duplicate it', one.patient.highRiskFlags.length === 1 && 'lastVisitAt' in one.patient.highRiskFlags[0] && !one.combined);

    check('a plain newer copy still simply replaces an older one', mergePatients(base, { ...base, updatedAt: at(3), name: 'S' }).patient.name === 'S');
    check('a plain older copy is still ignored', !mergePatients({ ...base, updatedAt: at(3), name: 'S' }, base).changed);
    check('the same copy again is ignored, whatever its device-only sync flag says', !mergePatients({ ...base, isSynced: true }, { ...base, isSynced: false }).changed);
    check('the first copy to arrive is kept as it is', mergePatients(undefined, base).patient === base && mergePatients(undefined, base).changed);
}

console.log('\n4. RELAY');
{
    const SECRET = 'verify-sync-merge-secret-' + 'm'.repeat(24);
    const store = new MemoryStore();
    const relay = createRelay({ store, secret: SECRET });
    const server = relay.app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const anm = SEED_USERS.find(u => u.role === 'ANM')!;
    const post = async (path: string, body: unknown, token?: string) => {
        const res = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
    };
    const token = (await post('/api/auth/login', { userId: anm.id, pin: DEMO_PIN })).body.token as string;
    const now = Date.now();
    const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    const record = { ...base, registeredAtFacilityId: anm.facilityId, timestamp: ago(60), updatedAt: ago(60), visits: [{ ...visit('v1', 0), date: ago(60) }] };
    await post('/api/sync/patient', record, token);
    // Device B (newer edit) reaches the relay first; device A's older edit, with a visit B never saw, arrives after.
    const b = await post('/api/sync/patient', { ...record, updatedAt: ago(10), name: 'Sunita Devi', triageReviews: [{ ...review('u-mo', 0, 'YELLOW'), at: ago(10) }] }, token);
    const a = await post('/api/sync/patient', { ...record, updatedAt: ago(30), visits: [...record.visits, { ...visit('v2', 0), date: ago(30) }] }, token);
    const kept = (await store.listPatients())[0].patient as unknown as typeof record & { triageReviews: unknown[] };
    check('the newer edit is accepted', b.status === 202 && b.body.stale === false && b.body.combined === false);
    check('the older edit, arriving late with a visit of its own, is not thrown away', a.status === 202 && a.body.stale === false && a.body.combined === true, JSON.stringify({ s: a.body.stale, c: a.body.combined }));
    check('the relay holds one record with both visits, the review, and the later name', kept.visits.length === 2 && kept.triageReviews.length === 1 && kept.name === 'Sunita Devi');
    check('…and hands that record back to the late sender', a.body.record?.visits?.length === 2 && a.body.record?.name === 'Sunita Devi');
    const replay = await post('/api/sync/patient', { ...record, updatedAt: ago(30), visits: [...record.visits, { ...visit('v2', 0), date: ago(30) }] }, token);
    check('the same late copy sent again is old news (stale), with the kept record returned', replay.body.stale === true && replay.body.record?.visits?.length === 2);
    check('still one patient on the relay', (await store.listPatients()).length === 1);
    await new Promise(resolve => server.close(resolve));
}

if (failures > 0) { console.log(`\n${failures} sync merge check(s) FAILED.`); process.exit(1); }
console.log('\nAll sync merge checks passed.');
process.exit(0);
