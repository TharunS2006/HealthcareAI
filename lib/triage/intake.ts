/**
 * OPD intake: what the worker typed, turned into a patient's vitals — or a
 * list of what is missing or impossible.
 *
 * Nothing is invented. A reading the worker did not take is absent, never a
 * healthy default: triage run on a made-up SpO2 of 96% or a blood pressure of
 * 120/80 can send a sick patient home. The readings every OPD triage needs
 * (SpO2, pulse, both blood-pressure numbers, respiratory rate, AVPU) must be
 * entered; temperature and glucose are recorded only if measured.
 *
 * A sub-centre does not always have a working oximeter or a cuff that fits.
 * SpO2, blood pressure and respiratory rate can each be marked "could not be
 * measured": the patient is still registered and triaged, the reading stays
 * absent, and triage then never rates them routine (lib/triage/model.ts).
 * Pulse and AVPU need no equipment and are always required.
 *
 * scripts/verify-intake.mts checks this.
 */

import type { Vitals } from '@/types/patient';
import { dangerSignsFor, type DangerSignId } from '@/lib/triage/dangerSigns';

export type Avpu = NonNullable<Vitals['consciousness']>;

/** The form's fields, as typed. */
export interface IntakeDraft {
    spo2: string;
    pulse: string;
    systolic: string;
    diastolic: string;
    respiratoryRate: string;
    temperature: string;
    glucose: string;
    avpu: Avpu | '';
    pregnant: boolean;
    gestationalWeeks: string;
    child: boolean;
    childAgeMonths: string;
    complaint: string;
    /** Danger signs ticked on the form; only those that apply to the patient's cohort are kept. */
    dangerSigns: DangerSignId[];
    /** Readings the worker marked "could not be measured". */
    unmeasured?: Unmeasurable[];
}

export type Unmeasurable = NonNullable<Vitals['notMeasured']>[number];

export const EMPTY_INTAKE: IntakeDraft = {
    spo2: '', pulse: '', systolic: '', diastolic: '', respiratoryRate: '',
    temperature: '', glucose: '', avpu: '',
    pregnant: false, gestationalWeeks: '', child: false, childAgeMonths: '', complaint: '', dangerSigns: [], unmeasured: [],
};

/** What a field needs to be — the key names the field for the form. */
export interface IntakeProblem {
    field: keyof IntakeDraft;
    message: string;
}

/**
 * Plausible ranges for a living patient. Wide on purpose: they reject a typing
 * slip (SpO2 900, BP 12/80), never a critically ill patient's real reading.
 */
const RANGES = {
    spo2: [50, 100, 'SpO2 (%)'],
    pulse: [20, 250, 'Pulse (beats/min)'],
    systolic: [50, 260, 'Systolic BP (mmHg)'],
    diastolic: [20, 180, 'Diastolic BP (mmHg)'],
    respiratoryRate: [4, 80, 'Respiratory rate (/min)'],
    temperature: [90, 110, 'Temperature (°F)'],
    glucose: [20, 700, 'Blood glucose (mg/dL)'],
    gestationalWeeks: [4, 44, 'Weeks of pregnancy'],
    childAgeMonths: [0, 60, 'Child age (months)'],
} as const;

type RangedField = keyof typeof RANGES;

function read(draft: IntakeDraft, field: RangedField, required: boolean, problems: IntakeProblem[]): number | undefined {
    const raw = String(draft[field]).trim();
    const [min, max, label] = RANGES[field];
    if (raw === '') {
        if (required) problems.push({ field, message: `${label} — not entered` });
        return undefined;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max) {
        problems.push({ field, message: `${label} — ${raw} is outside ${min}–${max}` });
        return undefined;
    }
    return value;
}

/**
 * Parse and check the intake. Vitals only when there is nothing to fix.
 * `ageYears` is the age from the registration form; with it the vitals are
 * judged against limits for that age.
 */
export function readIntake(draft: IntakeDraft, ageYears?: number): { vitals: Vitals | null; problems: IntakeProblem[] } {
    const problems: IntakeProblem[] = [];
    const skip = new Set(draft.unmeasured ?? []);
    const spo2 = skip.has('spo2') ? undefined : read(draft, 'spo2', true, problems);
    const heartRate = read(draft, 'pulse', true, problems);
    const systolic = skip.has('bloodPressure') ? undefined : read(draft, 'systolic', true, problems);
    const diastolic = skip.has('bloodPressure') ? undefined : read(draft, 'diastolic', true, problems);
    const respiratoryRate = skip.has('respiratoryRate') ? undefined : read(draft, 'respiratoryRate', true, problems);
    const temperature = read(draft, 'temperature', false, problems);
    const bloodGlucose = read(draft, 'glucose', false, problems);
    const gestationalWeeks = draft.pregnant ? read(draft, 'gestationalWeeks', false, problems) : undefined;
    const childAgeMonths = draft.child ? read(draft, 'childAgeMonths', true, problems) : undefined;

    if (systolic !== undefined && diastolic !== undefined && diastolic >= systolic) {
        problems.push({ field: 'diastolic', message: `Blood pressure ${systolic}/${diastolic} — diastolic must be lower than systolic` });
    }
    if (!draft.avpu) problems.push({ field: 'avpu', message: 'Consciousness (AVPU) — not chosen' });
    if (draft.pregnant && draft.child) problems.push({ field: 'child', message: 'A patient cannot be both pregnant and an under-five child' });

    // The age and the under-five box must agree, or the child is judged on the
    // wrong limits: a two-year-old on a schoolchild's, or a nine-year-old on a toddler's.
    const age = typeof ageYears === 'number' && Number.isFinite(ageYears) && ageYears >= 0 ? ageYears : undefined;
    if (age !== undefined && draft.child && age > 5) {
        problems.push({ field: 'child', message: `Age is ${age} years — untick "child under five", or correct the age` });
    }
    if (age !== undefined && !draft.child && age < 5) {
        problems.push({ field: 'child', message: `Age is ${age} years — tick "child under five" and enter the age in months` });
    }

    if (problems.length > 0 || heartRate === undefined || !draft.avpu) {
        return { vitals: null, problems };
    }
    const notMeasured: Unmeasurable[] = [];
    if (spo2 === undefined) notMeasured.push('spo2');
    if (systolic === undefined || diastolic === undefined) notMeasured.push('bloodPressure');
    if (respiratoryRate === undefined) notMeasured.push('respiratoryRate');

    const applicable = new Set(dangerSignsFor({ pregnant: draft.pregnant, child: draft.child }).map(d => d.id));
    const ticked = (draft.dangerSigns ?? []).filter(id => applicable.has(id));

    const vitals: Vitals = {
        // 0 is "not recorded" throughout the app; see Vitals.notMeasured.
        spo2: spo2 ?? 0,
        heartRate,
        ...(systolic !== undefined && diastolic !== undefined ? { bloodPressure: { systolic, diastolic } } : {}),
        ...(respiratoryRate !== undefined ? { respiratoryRate } : {}),
        ...(age !== undefined ? { ageYears: age } : {}),
        ...(notMeasured.length ? { notMeasured } : {}),
        consciousness: draft.avpu,
        injuryType: draft.complaint.trim(),
        ...(temperature !== undefined ? { temperature } : {}),
        ...(bloodGlucose !== undefined ? { bloodGlucose } : {}),
        ...(draft.pregnant ? { isPregnant: true, ...(gestationalWeeks !== undefined ? { gestationalWeeks } : {}) } : {}),
        ...(childAgeMonths !== undefined ? { childAgeMonths } : {}),
        ...(ticked.length ? { dangerSigns: ticked } : {}),
    };
    return { vitals, problems };
}
