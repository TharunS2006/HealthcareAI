/**
 * The command centre's district figures, and where they come from.
 *
 * The figures used to be counted from whatever records the District Health
 * Officer's own device held — so they depended on which device was looking and
 * when it last synced, and the officer's phone had to carry every patient in
 * the district to show them. The district service now computes them from every
 * record the devices uploaded (GET /api/v1/district/overview, rules in
 * backend/app/district.py), and an officer's device holds only the patients the
 * district acts on.
 *
 * districtFigures() is the same rules over the records on a device: what the
 * dashboard shows, labelled as such, when the service cannot be reached.
 * scripts/verify-district-overview.mts runs both on the same records and
 * requires the same answers, so the two cannot drift apart unnoticed.
 *
 * @module lib/analytics/districtFigures
 */

import { computeDangerSignTelemetry } from '@/lib/analytics/facilityMetrics';
import { isOpenReferral } from '@/lib/referrals/workflow';
import type { DistrictOverview } from '@/lib/sync/cloudRecords';
import type { MedicineStockItem, QueueEntry } from '@/types/facility';
import type { Patient, ReferralRecord } from '@/types/patient';

export interface DistrictFigures {
    patients: number;
    triage: { red: number; yellow: number; green: number; unrecorded: number };
    /** RED, or any high-risk flag. */
    highRiskPatients: number;
    openReferrals: number;
    /** Accepted and dispatched (102/108), not yet arrived. */
    inTransit: number;
    referralsDecided: number;
    referralsCompleted: number;
    /** Of decided referrals, the share that reached the receiving facility; null with none decided. */
    referralCompletionPct: number | null;
    dangerSigns: {
        detected: number;
        escalated: number;
        reachedDefinitiveCare: number;
        awaitingEscalation: number;
        inTransit: number;
        escalationRate: number;
        completionRate: number;
    };
    queue: { waiting: number; consulted: number; avgWaitMinutes: number | null };
    medicines: { essentialLines: number; adequate: number; availabilityPct: number | null };
    maternal: { flagged: number; onSchedule: number; pct: number | null };
}

const pct = (numerator: number, denominator: number): number | null =>
    denominator === 0 ? null : Math.round((numerator / denominator) * 100);

const isHighRisk = (p: Pick<Patient, 'triageStatus' | 'highRiskFlags'>): boolean =>
    p.triageStatus === 'RED' || (p.highRiskFlags?.length ?? 0) > 0;

/** The figures over a set of records — the district service's rules, applied on the device. */
export function districtFigures(
    patients: readonly Patient[],
    referrals: readonly ReferralRecord[],
    queue: readonly QueueEntry[],
    medicines: readonly MedicineStockItem[],
): DistrictFigures {
    const triage = { red: 0, yellow: 0, green: 0, unrecorded: 0 };
    for (const p of patients) {
        if (p.triageStatus === 'RED') triage.red += 1;
        else if (p.triageStatus === 'YELLOW') triage.yellow += 1;
        else if (p.triageStatus === 'GREEN') triage.green += 1;
        else triage.unrecorded += 1;
    }

    // Completion: of referrals that have reached a decision, the share whose
    // patient got there. Still-open referrals are left out of the denominator
    // rather than counted as failures.
    const decided = referrals.filter(r => !isOpenReferral(r.status) && r.status !== 'CREATED');
    const completed = decided.filter(r => r.status === 'PATIENT_ARRIVED' || r.status === 'ADMITTED' || r.status === 'DISCHARGED').length;

    // Measured from the clock — registration to call — over tokens that were seen.
    const waits = queue
        .filter(q => q.status === 'COMPLETED' && q.registeredAt && q.calledAt)
        .map(q => (new Date(q.calledAt!).getTime() - new Date(q.registeredAt).getTime()) / 60000)
        .filter(mins => Number.isFinite(mins) && mins >= 0);

    const essential = medicines.filter(m => m.isEssentialIPHS === true);
    const adequate = essential.filter(m => m.status === 'ADEQUATE').length;

    const maternalFlagged = patients.filter(p => p.highRiskFlags?.some(f => f.type === 'MATERNAL'));
    const onSchedule = maternalFlagged.filter(p => p.highRiskFlags?.some(f => f.type === 'MATERNAL' && (f.overdueDays ?? 0) <= 0)).length;

    const ds = computeDangerSignTelemetry(patients as Patient[], referrals as ReferralRecord[]);

    return {
        patients: patients.length,
        triage,
        highRiskPatients: patients.filter(isHighRisk).length,
        openReferrals: referrals.filter(r => isOpenReferral(r.status)).length,
        inTransit: referrals.filter(r => r.status === 'ACCEPTED' && Boolean(r.inTransitAt)).length,
        referralsDecided: decided.length,
        referralsCompleted: completed,
        referralCompletionPct: pct(completed, decided.length),
        dangerSigns: {
            detected: ds.dangerSignsDetected,
            escalated: ds.escalated,
            reachedDefinitiveCare: ds.reachedDefinitiveCare,
            awaitingEscalation: ds.awaitingEscalation,
            inTransit: ds.inTransit,
            escalationRate: ds.escalationRate,
            completionRate: ds.completionRate,
        },
        queue: {
            waiting: queue.filter(q => q.status === 'WAITING').length,
            consulted: waits.length,
            avgWaitMinutes: waits.length === 0 ? null : Math.round(waits.reduce((sum, m) => sum + m, 0) / waits.length),
        },
        medicines: { essentialLines: essential.length, adequate, availabilityPct: pct(adequate, essential.length) },
        maternal: { flagged: maternalFlagged.length, onSchedule, pct: pct(onSchedule, maternalFlagged.length) },
    };
}

/** The district service's answer, in the same shape. */
export function figuresFromOverview(o: DistrictOverview): DistrictFigures {
    return {
        patients: o.records.patients,
        triage: { ...o.triage },
        highRiskPatients: o.high_risk_patients,
        openReferrals: o.open_referrals,
        inTransit: o.in_transit,
        referralsDecided: o.referrals_decided,
        referralsCompleted: o.referrals_completed,
        referralCompletionPct: o.referral_completion_pct,
        dangerSigns: {
            detected: o.danger_signs.detected,
            escalated: o.danger_signs.escalated,
            reachedDefinitiveCare: o.danger_signs.reached_definitive_care,
            awaitingEscalation: o.danger_signs.awaiting_escalation,
            inTransit: o.danger_signs.in_transit,
            escalationRate: o.danger_signs.escalation_rate,
            completionRate: o.danger_signs.completion_rate,
        },
        queue: { waiting: o.queue.waiting, consulted: o.queue.consulted, avgWaitMinutes: o.queue.avg_wait_minutes },
        medicines: { essentialLines: o.medicines.essential_lines, adequate: o.medicines.adequate, availabilityPct: o.medicines.availability_pct },
        maternal: { flagged: o.maternal_high_risk, onSchedule: o.maternal_followup_on_schedule ?? 0, pct: o.maternal_followup_on_schedule_pct },
    };
}
