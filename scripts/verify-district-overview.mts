/**
 * District totals: the app's rules and the district service's agree —
 * `npm run verify:district-overview`
 *
 * The command centre shows district figures computed by the district service
 * from every uploaded record (backend/app/district.py, the code behind
 * GET /api/v1/district/overview). When the service cannot be reached it falls
 * back to the same rules over the records on the device
 * (lib/analytics/districtFigures.ts). Two copies of one set of rules drift
 * apart unless something holds them together: this runs both on the same
 * records — the demonstration data plus cases chosen to catch a slip (half-up
 * rounding, an open referral, a negative wait, a line not marked essential,
 * an overdue maternal recall) — and requires the same answer, field by field.
 *
 * Needs python3 with the backend's requirements (as verify:facility-records).
 */

import { spawnSync } from 'node:child_process';

const print = console.log.bind(console);
let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) print(` PASS ${label}`);
    else {
        failures += 1;
        print(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

const { districtFigures } = await import('../lib/analytics/districtFigures');
const { seedPatients, SEED_QUEUE, SEED_MEDICINES } = await import('../lib/data/facilities');
const SEED_PATIENTS = seedPatients();
const SEED_REFERRALS = (await import('../lib/data/referralSeed')).seedReferrals();
type Patient = import('../types/patient').Patient;
type ReferralRecord = import('../types/patient').ReferralRecord;
type QueueEntry = import('../types/facility').QueueEntry;
type MedicineStockItem = import('../types/facility').MedicineStockItem;

const at = (iso: string) => new Date(iso).toISOString();
const base = SEED_PATIENTS[0];
const extraPatients: Patient[] = [
    { ...base, id: 'px-none', triageStatus: undefined as never, highRiskFlags: [] },
    { ...base, id: 'px-maternal-late', triageStatus: 'YELLOW', highRiskFlags: [{ type: 'MATERNAL', overdueDays: 9 } as never] },
    { ...base, id: 'px-maternal-due', triageStatus: 'GREEN', highRiskFlags: [{ type: 'MATERNAL', overdueDays: 0 } as never] },
    { ...base, id: 'px-maternal-nodays', triageStatus: 'GREEN', highRiskFlags: [{ type: 'MATERNAL' } as never] },
    { ...base, id: 'px-red', triageStatus: 'RED', highRiskFlags: [] },
];
const ref0 = SEED_REFERRALS[0];
const told = (id: string, code: string, when: string, about: string = ref0.toFacilityId) => ({ id, action: 'REPORT', at: at(when), report: { code, source: 'HOSPITAL_PHONE', about } });
const extraReferrals: ReferralRecord[] = [
    { ...ref0, id: 'rx-created', patientId: 'px-red', status: 'CREATED', inTransitAt: undefined },
    { ...ref0, id: 'rx-transit', patientId: 'px-maternal-late', status: 'ACCEPTED', inTransitAt: at('2026-12-20T10:00:00Z') },
    { ...ref0, id: 'rx-accepted', patientId: 'px-none', status: 'ACCEPTED', inTransitAt: undefined },
    { ...ref0, id: 'rx-rejected', patientId: 'px-maternal-due', status: 'REJECTED' },
    { ...ref0, id: 'rx-discharged', patientId: 'px-maternal-due', status: 'DISCHARGED' },
    // Hospitals that keep no record in the app: the outcome is a report.
    ...(['WILL_TAKE', 'CANNOT_TAKE', 'ARRIVED', 'ADMITTED', 'TREATED', 'ELSEWHERE', 'NOT_GONE', 'DIED'] as const).map((code, i) => ({
        ...ref0, id: `rx-told-${code}`, patientId: i % 2 ? 'px-red' : 'px-maternal-late', status: 'SENT', inTransitAt: undefined,
        timeline: [told('a', 'WILL_TAKE', '2026-12-20T09:00:00Z'), told('b', code, '2026-12-20T10:00:00.250Z')],
    })),
    // The hospital's own record outweighs a report; a report from before a re-routing is about the other hospital.
    { ...ref0, id: 'rx-told-late', patientId: 'px-red', status: 'ADMITTED', timeline: [told('a', 'NOT_GONE', '2026-12-20T09:00:00Z')] },
    { ...ref0, id: 'rx-told-accepted', patientId: 'px-red', status: 'ACCEPTED', inTransitAt: at('2026-12-20T10:00:00Z'), timeline: [told('a', 'CANNOT_TAKE', '2026-12-20T09:00:00Z')] },
    { ...ref0, id: 'rx-told-rerouted', patientId: 'px-none', status: 'SENT', timeline: [{ id: 'r', action: 'REROUTE', at: at('2026-12-20T08:30:00Z') }, told('a', 'CANNOT_TAKE', '2026-12-20T09:00:00Z', 'phc-elsewhere')] },
    { ...ref0, id: 'rx-told-back', patientId: 'px-none', status: 'SENT', routeHistory: [{ facilityId: ref0.toFacilityId } as never], timeline: [told('a', 'CANNOT_TAKE', '2026-12-20T09:00:00Z'), { id: 'r', action: 'REROUTE', at: at('2026-12-20T09:30:00Z') }] },
] as ReferralRecord[];
const q0 = SEED_QUEUE[0];
const extraQueue: QueueEntry[] = [
    // 25 and 28 minutes: a mean of 26.5 — half up gives 27, Python's round() would give 26.
    { ...q0, id: 'qx-1', status: 'COMPLETED', registeredAt: at('2026-12-21T09:00:00Z'), calledAt: at('2026-12-21T09:25:00Z') },
    { ...q0, id: 'qx-2', status: 'COMPLETED', registeredAt: at('2026-12-21T09:00:00Z'), calledAt: at('2026-12-21T09:28:00Z') },
    // Called before registration (a device clock wrong): not a wait.
    { ...q0, id: 'qx-neg', status: 'COMPLETED', registeredAt: at('2026-12-21T10:00:00Z'), calledAt: at('2026-12-21T09:00:00Z') },
    { ...q0, id: 'qx-nocall', status: 'COMPLETED', registeredAt: at('2026-12-21T10:00:00Z'), calledAt: undefined },
    { ...q0, id: 'qx-waiting', status: 'WAITING', calledAt: undefined },
];
const m0 = SEED_MEDICINES[0];
const extraMedicines: MedicineStockItem[] = [
    { ...m0, id: 'mx-not-essential', isEssentialIPHS: false, status: 'OUT_OF_STOCK' },
    { ...m0, id: 'mx-low', isEssentialIPHS: true, status: 'LOW' },
];

/** What each side reads: the records as JSON, exactly as a device uploads them. */
function wire<T>(rows: readonly T[]): T[] {
    return JSON.parse(JSON.stringify(rows)) as T[];
}

const PYTHON = `
import json, sys
sys.path.insert(0, "backend")
from app import district
d = json.load(sys.stdin)
print(json.dumps(district.figures(d["patients"], d["referrals"], d["queue"], d["medicines"])))
`;

function service(records: { patients: unknown[]; referrals: unknown[]; queue: unknown[]; medicines: unknown[] }) {
    const run = spawnSync('python3', ['-c', PYTHON], { input: JSON.stringify(records), encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`python3 failed: ${run.stderr}`);
    const f = JSON.parse(run.stdout);
    // The service's names, in the app's shape.
    return {
        patients: f.patients,
        triage: f.triage,
        highRiskPatients: f.high_risk_patients,
        openReferrals: f.open_referrals,
        inTransit: f.in_transit,
        referralsDecided: f.completion.decided,
        referralsCompleted: f.completion.completed,
        referralCompletionPct: f.completion.pct,
        dangerSigns: {
            detected: f.danger_signs.detected,
            escalated: f.danger_signs.escalated,
            reachedDefinitiveCare: f.danger_signs.reached_definitive_care,
            awaitingEscalation: f.danger_signs.awaiting_escalation,
            inTransit: f.danger_signs.in_transit,
            escalationRate: f.danger_signs.escalation_rate,
            completionRate: f.danger_signs.completion_rate,
        },
        queue: { waiting: f.queue.waiting, consulted: f.queue.consulted, avgWaitMinutes: f.queue.avg_wait_minutes },
        medicines: { essentialLines: f.medicines.essential_lines, adequate: f.medicines.adequate, availabilityPct: f.medicines.availability_pct },
        maternal: { flagged: f.maternal.flagged, onSchedule: f.maternal.on_schedule, pct: f.maternal.pct },
    };
}

function compare(label: string, records: { patients: Patient[]; referrals: ReferralRecord[]; queue: QueueEntry[]; medicines: MedicineStockItem[] }): void {
    const sent = { patients: wire(records.patients), referrals: wire(records.referrals), queue: wire(records.queue), medicines: wire(records.medicines) };
    const app = districtFigures(sent.patients, sent.referrals, sent.queue, sent.medicines);
    const svc = service(sent);
    print(`\n${label}`);
    const walk = (a: unknown, b: unknown, path: string) => {
        if (a && typeof a === 'object' && b && typeof b === 'object') {
            for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) walk((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], path ? `${path}.${key}` : key);
            return;
        }
        check(`${path}: ${JSON.stringify(a)}`, a === b, `the app says ${JSON.stringify(a)}, the district service ${JSON.stringify(b)}`);
    };
    walk(app, svc, '');
}

compare('1. THE DEMONSTRATION DATA', { patients: SEED_PATIENTS, referrals: SEED_REFERRALS, queue: SEED_QUEUE, medicines: SEED_MEDICINES });
compare('2. WITH THE EDGE CASES', {
    patients: [...SEED_PATIENTS, ...extraPatients],
    referrals: [...SEED_REFERRALS, ...extraReferrals],
    queue: [...SEED_QUEUE, ...extraQueue],
    medicines: [...SEED_MEDICINES, ...extraMedicines],
});
compare('3. NOTHING AT ALL', { patients: [], referrals: [], queue: [], medicines: [] });

const halfUp = districtFigures([], [], wire([
    { ...q0, id: 'h-1', status: 'COMPLETED', registeredAt: at('2026-12-21T09:00:00Z'), calledAt: at('2026-12-21T09:26:00Z') },
    { ...q0, id: 'h-2', status: 'COMPLETED', registeredAt: at('2026-12-21T09:00:00Z'), calledAt: at('2026-12-21T09:27:00Z') },
]), []);
const halfUpSvc = service({ patients: [], referrals: [], queue: wire([
    { ...q0, id: 'h-1', status: 'COMPLETED', registeredAt: at('2026-12-21T09:00:00Z'), calledAt: at('2026-12-21T09:26:00Z') },
    { ...q0, id: 'h-2', status: 'COMPLETED', registeredAt: at('2026-12-21T09:00:00Z'), calledAt: at('2026-12-21T09:27:00Z') },
]), medicines: [] });
print('\n4. ROUNDING');
check('a mean wait of 26.5 minutes is 27 on both (half up, as Math.round — not to even)', halfUp.queue.avgWaitMinutes === 27 && halfUpSvc.queue.avgWaitMinutes === 27,
    `${halfUp.queue.avgWaitMinutes} / ${halfUpSvc.queue.avgWaitMinutes}`);

print(failures === 0 ? '\nThe app and the district service agree on every district figure.' : `\n${failures} district figure(s) DISAGREE.`);
process.exit(failures === 0 ? 0 : 1);
