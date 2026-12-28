/**
 * Triage: the IPHS / NHM danger-sign rules, and nothing else.
 *
 * A patient's readings, the danger signs ticked on the form and those reported
 * in the complaint are checked against fixed limits, which decide RED, YELLOW
 * or GREEN. It is a protocol, not artificial intelligence: every result names
 * the finding behind it, and the same readings give the same level on every
 * device, with no network.
 *
 * Until December 2026 a small neural network ran beside the rules. It was
 * trained on made-up samples labelled by these same rules, so it could not
 * know more than they do, and it never changed a result. It was removed.
 *
 * Findings are explicit flags (criticalFlags / cautionFlags), not matched from
 * text: matching silently missed shock, hypoglycaemia and altered sensorium.
 *
 * Decision support; the limits need review by clinicians before real use
 * (docs/pilot/VALIDATION_PROTOCOL.md).
 */

import { Vitals, TriageStatus, TriagePriority, FacilityType } from '@/types/patient';
import { unrecognisedComplaint } from '@/lib/triage/complaint';
import { assessDangerSigns, cohortOf, dangerSign, type DangerCohort } from '@/lib/triage/dangerSigns';
import { missingReadings, vitalLimits } from '@/lib/triage/readings';
import { triageAction, triageReasons } from '@/lib/triage/words';

/**
 * Who decided. Every result is 'RULE_ENGINE'. The other two values remain
 * because records triaged by earlier builds carry them.
 */
export type TriageDecisionSource =
    | 'NEURAL_NETWORK'    // earlier builds: the network's answer accepted as it was
    | 'CLINICAL_OVERRIDE' // earlier builds: a danger-sign rule outranked the network
    | 'RULE_ENGINE';      // the danger-sign rules decided

export interface TriageResult {
    status: TriageStatus;
    priority: TriagePriority;
    reasoning: string;
    recommendedFacilityTier: FacilityType;
    recommendedAction: string;
    flagsDetected: string[];
    decisionSource: TriageDecisionSource;
}

interface ClinicalAssessment {
    /** Findings that make the patient RED. */
    criticalFlags: string[];
    /** Findings that make the patient at least YELLOW. */
    cautionFlags: string[];
    reasoning: string;
    flagsDetected: string[];
    isHighRiskMaternal: boolean;
    isHighRiskChild: boolean;
}

/** The findings, from the IPHS / NHM standard treatment guidelines. */
function assessClinically(vitals: Vitals): ClinicalAssessment {
    // A reading that was not taken is NaN, never a healthy stand-in: no
    // threshold fires on it (every comparison with NaN is false), and a missing
    // core reading is itself a finding — see ASSESSMENT_INCOMPLETE below.
    const taken = (n: number | undefined) => (typeof n === 'number' && n > 0 ? n : NaN);
    const spo2 = taken(vitals.spo2);
    const hr = taken(vitals.heartRate);
    const sys = taken(vitals.bloodPressure?.systolic);
    const dia = taken(vitals.bloodPressure?.diastolic);
    const temp = taken(vitals.temperature);
    const glucose = taken(vitals.bloodGlucose);
    const rr = taken(vitals.respiratoryRate);

    const limits = vitalLimits(vitals);
    const isChild = limits.band === 'UNDER_FIVE';
    // Months for the under-five rules; a child entered only in years is taken at the start of that year.
    const ageMonths = vitals.childAgeMonths ?? (vitals.ageYears ?? 0) * 12;
    // Danger signs ticked on the form or reported in the complaint, in English,
    // Hindi or Marathi, with plain negations ("no bleeding") ignored.
    const cohort = cohortOf(vitals, isChild);
    const danger = assessDangerSigns({ ...cohort, ticked: vitals.dangerSigns, text: vitals.injuryType });
    const criticalSign = (...cohorts: DangerCohort[]) =>
        danger.some(d => d.level === 'critical' && ['ANY', ...cohorts].includes(dangerSign(d.id)?.cohort ?? ''));

    // Pregnant, or delivered in the last 42 days: eclampsia, bleeding and
    // infection kill as many mothers after the birth as before it.
    const postpartumFever = Boolean(cohort.postpartum) && temp >= 100.4;
    const isHighRiskMaternal = (cohort.pregnant || Boolean(cohort.postpartum))
        && (sys >= 150 || dia >= 95 || postpartumFever || criticalSign('MATERNAL', 'PREGNANT', 'POSTPARTUM'));
    // Under-fives: low SpO2 or a general danger sign. A young infant (< 2 months)
    // with fever is a possible serious bacterial infection (IMNCI). Fast breathing
    // is judged against the child's age in assessChildVitals, not a single cut-off.
    const youngInfant = isChild && ageMonths < 2;
    const isHighRiskChild = !!(isChild && (
        spo2 < 92 || criticalSign('CHILD') ||
        (youngInfant && vitals.temperature !== undefined && (vitals.temperature >= 99.5 || vitals.temperature < 95.9))
    ));

    const criticalFlags: string[] = [];
    const cautionFlags: string[] = [];

    for (const d of danger) (d.level === 'critical' ? criticalFlags : cautionFlags).push(`DANGER_${d.id}`);

    if (spo2 < 90) criticalFlags.push('SPO2_CRITICAL');
    else if (spo2 < 95) cautionFlags.push('SPO2_LOW');

    if (isChild) {
        assessChildVitals(ageMonths, { hr, sys, rr }, criticalFlags, cautionFlags);
    } else {
        // Adults, and 5-17 year olds against limits for their age (vitalLimits).
        if (hr > limits.hrCriticalAbove) criticalFlags.push('TACHYCARDIA_SEVERE');
        else if (hr < limits.hrCriticalBelow) criticalFlags.push('BRADYCARDIA_SEVERE');
        else if (hr > limits.hrCautionAbove) cautionFlags.push('TACHYCARDIA');

        const [critSys, critDia] = limits.bpCritical ?? [Infinity, Infinity];
        const [cautSys, cautDia] = limits.bpCaution ?? [Infinity, Infinity];
        if (sys < limits.sysCriticalBelow) criticalFlags.push('HYPOTENSION_SHOCK');
        else if (sys >= critSys || dia >= critDia) criticalFlags.push('HYPERTENSION_SEVERE');
        else if (sys >= cautSys || dia >= cautDia) cautionFlags.push('HYPERTENSION');

        if (rr >= limits.rrCriticalAtOrAbove) criticalFlags.push('RESP_RATE_CRITICAL');
        else if (rr <= limits.rrCriticalAtOrBelow) criticalFlags.push('RESP_RATE_LOW');
        else if (rr >= limits.rrCautionAtOrAbove) cautionFlags.push('RESP_RATE_HIGH');
    }

    // A reading that could not be taken cannot be assumed normal: at least
    // YELLOW, and the slip says which one is missing (triageReasons), so that it
    // is taken at the next level.
    const missing = missingReadings(vitals);
    if (missing.length > 0) cautionFlags.push('ASSESSMENT_INCOMPLETE');

    if (postpartumFever) criticalFlags.push('POSTPARTUM_FEVER');
    else if (temp >= 102.5) cautionFlags.push('HIGH_FEVER');

    if (glucose <= 55) criticalFlags.push('HYPOGLYCEMIA_CRITICAL');
    else if (glucose >= 280) criticalFlags.push('HYPERGLYCEMIA_CRITICAL');
    else if (glucose >= 180) cautionFlags.push('HYPERGLYCEMIA');

    // The specific sign is already flagged above; these say what it means for referral.
    if (isHighRiskMaternal) criticalFlags.push('HIGH_RISK_MATERNAL');
    if (isHighRiskChild) criticalFlags.push('HIGH_RISK_PEDIATRIC');

    if (vitals.consciousness === 'UNRESPONSIVE' || vitals.consciousness === 'PAIN') criticalFlags.push('CONSCIOUSNESS_CRITICAL');
    else if (vitals.consciousness === 'VOICE') cautionFlags.push('CONSCIOUSNESS_ALTERED');

    // A complaint the rules cannot read is not a routine one (./complaint.ts).
    // Beside a RED result it would only distract.
    if (criticalFlags.length === 0 && unrecognisedComplaint(vitals.injuryType, cohort) !== null) cautionFlags.push('COMPLAINT_NOT_RECOGNISED');

    const flagsDetected = [...criticalFlags, ...cautionFlags];
    return {
        criticalFlags,
        cautionFlags,
        flagsDetected,
        reasoning: `${triageReasons(vitals, flagsDetected).join('. ')}.`,
        isHighRiskMaternal,
        isHighRiskChild,
    };
}

/** The level to refer a decided status to. CHC is the First Referral Unit; mothers and children at risk need the CEmONC or SNCU at the DH. */
const tierFor = (status: TriageStatus, atRisk: boolean): FacilityType =>
    status === 'RED' ? (atRisk ? 'DH' : 'CHC') : status === 'YELLOW' ? 'CHC' : 'PHC';

/**
 * Pulse, breathing and blood pressure for an under-five, against limits for
 * the child's age instead of an adult's: a 6-month-old's normal pulse of 140
 * is not "severe tachycardia", and a 1-year-old breathing 45 a minute is.
 *
 *   fast breathing   WHO/IMNCI: >= 60 under 2 months (a danger sign at that
 *                    age), >= 50 at 2-11 months, >= 40 at 12-59 months.
 *                    Very fast (>= 70) is critical at any age.
 *   pulse            upper limits of the usual awake range (about 160 for an
 *                    infant, 140 for a 1-5 year old) for caution, 20 above for
 *                    critical; below 80 (infant) or 60 (older) is critical.
 *   low BP           PALS hypotension: systolic < 70 in infancy, < 70 + 2 x age
 *                    in years from 1 year.
 *
 * Decision support; these limits need clinical validation before real use.
 */
function assessChildVitals(
    ageMonths: number,
    v: { hr: number; sys: number; rr: number },
    critical: string[], caution: string[],
): void {
    const limits = vitalLimits({ childAgeMonths: ageMonths });
    const fastBreathing = limits.rrCautionAtOrAbove;
    const hrCaution = limits.hrCautionAbove;
    const hrBrady = limits.hrCriticalBelow;
    const minSystolic = limits.sysCriticalBelow;

    if (v.hr > hrCaution + 20) critical.push('TACHYCARDIA_SEVERE');
    else if (v.hr < hrBrady) critical.push('BRADYCARDIA_SEVERE');
    else if (v.hr > hrCaution) caution.push('TACHYCARDIA');

    if (v.sys < minSystolic) critical.push('HYPOTENSION_SHOCK');

    if (v.rr >= 70 || (ageMonths < 2 && v.rr >= fastBreathing)) critical.push('RESP_RATE_CRITICAL');
    else if (v.rr >= fastBreathing) caution.push('RESP_RATE_HIGH');
    else if (v.rr <= 10) critical.push('RESP_RATE_LOW');
}

const PRIORITY_BY_STATUS: Record<TriageStatus, TriagePriority> = {
    RED: 'EMERGENCY',
    YELLOW: 'URGENT',
    GREEN: 'ROUTINE',
};

/** Classify a patient by the danger-sign rules. */
export function classifyTriage(vitals: Vitals): TriageResult {
    const { criticalFlags, cautionFlags, flagsDetected, reasoning, isHighRiskMaternal, isHighRiskChild } = assessClinically(vitals);

    // A rule is not a probability, so no confidence figure is attached to it.
    const status: TriageStatus =
        criticalFlags.length > 0 ? 'RED' : cautionFlags.length > 0 ? 'YELLOW' : 'GREEN';

    return {
        status,
        priority: PRIORITY_BY_STATUS[status],
        reasoning,
        recommendedFacilityTier: tierFor(status, isHighRiskMaternal || isHighRiskChild),
        recommendedAction: triageAction(status, flagsDetected),
        flagsDetected,
        decisionSource: 'RULE_ENGINE',
    };
}
