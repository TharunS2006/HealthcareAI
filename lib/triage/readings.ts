/**
 * The limits a reading is judged against, and what a missing one means. One
 * place, so that the triage rules (lib/triage/model.ts), the registration form,
 * a patient's record and the pre-arrival board all mark the same numbers.
 */

import type { Vitals } from '@/types/patient';

/**
 * Pulse, breathing and blood-pressure limits for the patient's age.
 *
 *   under five   WHO/IMNCI fast breathing and PALS limits (assessChildVitals
 *                in lib/triage/model.ts).
 *   5-12 years   pulse > 120 caution, > 140 or < 60 critical; breathing >= 30
 *                caution, >= 40 or <= 10 critical; systolic below 70 + 2 x age
 *                (below 90 from ten years) critical: PALS hypotension; blood
 *                pressure >= 120/80 caution, >= 140/90 critical.
 *   13-17 years  pulse > 110 caution, > 130 or < 50 critical; breathing >= 25
 *                caution, >= 36 or <= 8 critical; systolic < 90 critical;
 *                blood pressure >= 130/80 caution, >= 160/100 critical.
 *   adult        the IPHS limits in lib/chat/knowledgeBase.ts.
 *
 * An adult's limits miss a sick child: a seven-year-old with a pulse of 128
 * and breathing 32 a minute is "normal" for an adult. The bands are drawn from
 * PALS and the AAP 2017 blood-pressure guideline, rounded for a rule a health
 * worker can check by hand. Decision support; they need clinical validation
 * before real use. Without an age the adult limits apply.
 */
export interface VitalLimits {
    band: 'UNDER_FIVE' | 'CHILD_5_12' | 'ADOLESCENT_13_17' | 'ADULT';
    hrCriticalAbove: number;
    hrCautionAbove: number;
    hrCriticalBelow: number;
    rrCriticalAtOrAbove: number;
    rrCautionAtOrAbove: number;
    rrCriticalAtOrBelow: number;
    /** Systolic below this is shock. */
    sysCriticalBelow: number;
    /** [systolic, diastolic]: at or above either is critical / caution. Absent for under-fives. */
    bpCritical?: [number, number];
    bpCaution?: [number, number];
}

/** The patient's age, as the vitals carry it. */
export type AgeOf = Pick<Vitals, 'ageYears' | 'childAgeMonths'>;

export function vitalLimits(who: AgeOf): VitalLimits {
    const months = who.childAgeMonths;
    const years = who.ageYears;
    // `!== undefined`, not truthiness: a newborn is entered as 0 months.
    const underFive = (months !== undefined && months >= 0 && months <= 60) || (months === undefined && years !== undefined && years >= 0 && years < 5);
    if (underFive) {
        const m = months ?? (years as number) * 12;
        const infant = m < 12;
        const fastBreathing = m < 2 ? 60 : infant ? 50 : 40;
        const hrCaution = infant ? 160 : 140;
        return {
            band: 'UNDER_FIVE',
            hrCriticalAbove: hrCaution + 20, hrCautionAbove: hrCaution, hrCriticalBelow: infant ? 80 : 60,
            rrCriticalAtOrAbove: m < 2 ? fastBreathing : 70, rrCautionAtOrAbove: fastBreathing, rrCriticalAtOrBelow: 10,
            sysCriticalBelow: infant ? 70 : 70 + 2 * Math.floor(m / 12),
        };
    }
    if (years !== undefined && years >= 5 && years <= 12) {
        return {
            band: 'CHILD_5_12',
            hrCriticalAbove: 140, hrCautionAbove: 120, hrCriticalBelow: 60,
            rrCriticalAtOrAbove: 40, rrCautionAtOrAbove: 30, rrCriticalAtOrBelow: 10,
            sysCriticalBelow: years < 10 ? 70 + 2 * years : 90,
            bpCritical: [140, 90], bpCaution: [120, 80],
        };
    }
    if (years !== undefined && years >= 13 && years <= 17) {
        return {
            band: 'ADOLESCENT_13_17',
            hrCriticalAbove: 130, hrCautionAbove: 110, hrCriticalBelow: 50,
            rrCriticalAtOrAbove: 36, rrCautionAtOrAbove: 25, rrCriticalAtOrBelow: 8,
            sysCriticalBelow: 90,
            bpCritical: [160, 100], bpCaution: [130, 80],
        };
    }
    return {
        band: 'ADULT',
        hrCriticalAbove: 130, hrCautionAbove: 105, hrCriticalBelow: 48,
        rrCriticalAtOrAbove: 36, rrCautionAtOrAbove: 27, rrCriticalAtOrBelow: 8,
        sysCriticalBelow: 86, // systolic <= 85
        bpCritical: [160, 100], bpCaution: [140, 90],
    };
}

/** The readings triage needs before it may call anyone routine. */
export type CoreReading = 'spo2' | 'pulse' | 'respiratoryRate' | 'bloodPressure';

/**
 * Which of them this patient has no value for. A reading that could not be
 * taken cannot be assumed normal, so triage then never comes out GREEN on the
 * vitals alone. Blood pressure counts from five years up: a cuff that fits an
 * under-five is rare, and the IMNCI rules do not need one.
 */
export function missingReadings(vitals: Vitals): CoreReading[] {
    const taken = (n: number | undefined) => typeof n === 'number' && n > 0;
    const missing: CoreReading[] = [];
    if (!taken(vitals.spo2)) missing.push('spo2');
    if (!taken(vitals.heartRate)) missing.push('pulse');
    if (!taken(vitals.respiratoryRate)) missing.push('respiratoryRate');
    if (vitalLimits(vitals).band !== 'UNDER_FIVE' && !(taken(vitals.bloodPressure?.systolic) && taken(vitals.bloodPressure?.diastolic))) missing.push('bloodPressure');
    return missing;
}

export type Severity = 'critical' | 'caution' | undefined;

type Limit = { critical: (n: number) => boolean; caution: (n: number) => boolean };

const LIMITS = {
    spo2: () => ({ critical: n => n < 90, caution: n => n < 95 }),
    pulse: l => ({ critical: n => n > l.hrCriticalAbove || n < l.hrCriticalBelow, caution: n => n > l.hrCautionAbove }),
    systolic: l => ({ critical: n => n < l.sysCriticalBelow || n >= (l.bpCritical?.[0] ?? Infinity), caution: n => n >= (l.bpCaution?.[0] ?? Infinity) }),
    diastolic: l => ({ critical: n => n >= (l.bpCritical?.[1] ?? Infinity), caution: n => n >= (l.bpCaution?.[1] ?? Infinity) }),
    breathing: l => ({ critical: n => n >= l.rrCriticalAtOrAbove || n <= l.rrCriticalAtOrBelow, caution: n => n >= l.rrCautionAtOrAbove }),
    temperature: () => ({ critical: () => false, caution: n => n >= 102.5 }),
    glucose: () => ({ critical: n => n <= 55 || n >= 280, caution: n => n >= 180 }),
} satisfies Record<string, (limits: VitalLimits) => Limit>;

/** Whether a reading on its own deserves a mark beside it, for a patient of this age. */
export function severityOf(reading: keyof typeof LIMITS, value: number | undefined, who: AgeOf = {}): Severity {
    if (value === undefined || !Number.isFinite(value)) return undefined;
    const limit: Limit = LIMITS[reading](vitalLimits(who));
    return limit.critical(value) ? 'critical' : limit.caution(value) ? 'caution' : undefined;
}

/** Of the two numbers of a blood pressure, the worse one decides. */
export function pressureSeverity(systolic: number | undefined, diastolic: number | undefined, who: AgeOf = {}): Severity {
    const both = [severityOf('systolic', systolic, who), severityOf('diastolic', diastolic, who)];
    return both.includes('critical') ? 'critical' : both.includes('caution') ? 'caution' : undefined;
}

export function consciousnessSeverity(level: Vitals['consciousness'] | ''): Severity {
    return level === 'PAIN' || level === 'UNRESPONSIVE' ? 'critical' : level === 'VOICE' ? 'caution' : undefined;
}
