/**
 * OPD intake: what the worker typed, turned into a patient's vitals, or into a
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
 * absent, and triage then never rates them routine (missingReadings in
 * lib/triage/readings.ts).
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
    /** Delivered in the last 42 days. */
    recentDelivery: boolean;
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
    pregnant: false, gestationalWeeks: '', recentDelivery: false, child: false, childAgeMonths: '', complaint: '', dangerSigns: [], unmeasured: [],
};

/** What is wrong with a field; the key names the field for the form. */
export interface IntakeProblem {
    field: keyof IntakeDraft;
    message: string;
}

type Language = 'en' | 'hi' | 'mr';
type Words = Record<Language, string>;

/**
 * Plausible ranges for a living patient. Wide on purpose: they reject a typing
 * slip (SpO2 900, BP 12/80), never a critically ill patient's real reading.
 */
const RANGES: Record<RangedField, [min: number, max: number, label: Words]> = {
    spo2: [50, 100, { en: 'SpO2', hi: 'SpO2', mr: 'SpO2' }],
    pulse: [20, 250, { en: 'Pulse', hi: 'नाड़ी', mr: 'नाडी' }],
    systolic: [50, 260, { en: 'Systolic blood pressure', hi: 'सिस्टोलिक रक्तचाप', mr: 'सिस्टोलिक रक्तदाब' }],
    diastolic: [20, 180, { en: 'Diastolic blood pressure', hi: 'डायस्टोलिक रक्तचाप', mr: 'डायस्टोलिक रक्तदाब' }],
    respiratoryRate: [4, 80, { en: 'Breathing rate', hi: 'साँस की दर', mr: 'श्वासाचा दर' }],
    temperature: [90, 110, { en: 'Temperature', hi: 'तापमान', mr: 'तापमान' }],
    glucose: [20, 700, { en: 'Blood sugar', hi: 'रक्त शर्करा', mr: 'रक्तातील साखर' }],
    gestationalWeeks: [4, 44, { en: 'Weeks of pregnancy', hi: 'गर्भावस्था के सप्ताह', mr: 'गरोदरपणाचे आठवडे' }],
    childAgeMonths: [0, 60, { en: 'The child’s age in months', hi: 'बच्चे की आयु महीनों में', mr: 'बालकाचे वय महिन्यांत' }],
};

type RangedField = 'spo2' | 'pulse' | 'systolic' | 'diastolic' | 'respiratoryRate' | 'temperature' | 'glucose' | 'gestationalWeeks' | 'childAgeMonths';

function read(draft: IntakeDraft, field: RangedField, required: boolean, problems: IntakeProblem[], language: Language): number | undefined {
    const raw = String(draft[field]).trim();
    const [min, max, label] = RANGES[field];
    if (raw === '') {
        if (required) problems.push({ field, message: { en: `${label.en} is not filled in`, hi: `${label.hi} नहीं भरा`, mr: `${label.mr} भरलेले नाही` }[language] });
        return undefined;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value < min || value > max) {
        problems.push({
            field,
            message: {
                en: `${label.en}: ${raw} is not between ${min} and ${max}`,
                hi: `${label.hi}: ${raw}, ${min} और ${max} के बीच नहीं है`,
                mr: `${label.mr}: ${raw} हे ${min} ते ${max} या दरम्यान नाही`,
            }[language],
        });
        return undefined;
    }
    return value;
}

/**
 * Parse and check the intake. Vitals only when there is nothing to fix.
 * `ageYears` is the age from the registration form; with it the vitals are
 * judged against limits for that age. Problems are in the language given.
 */
export function readIntake(draft: IntakeDraft, ageYears?: number, language: Language = 'en'): { vitals: Vitals | null; problems: IntakeProblem[] } {
    const problems: IntakeProblem[] = [];
    const skip = new Set(draft.unmeasured ?? []);
    const spo2 = skip.has('spo2') ? undefined : read(draft, 'spo2', true, problems, language);
    const heartRate = read(draft, 'pulse', true, problems, language);
    const systolic = skip.has('bloodPressure') ? undefined : read(draft, 'systolic', true, problems, language);
    const diastolic = skip.has('bloodPressure') ? undefined : read(draft, 'diastolic', true, problems, language);
    const respiratoryRate = skip.has('respiratoryRate') ? undefined : read(draft, 'respiratoryRate', true, problems, language);
    const temperature = read(draft, 'temperature', false, problems, language);
    const bloodGlucose = read(draft, 'glucose', false, problems, language);
    const gestationalWeeks = draft.pregnant ? read(draft, 'gestationalWeeks', false, problems, language) : undefined;
    const childAgeMonths = draft.child ? read(draft, 'childAgeMonths', true, problems, language) : undefined;

    if (systolic !== undefined && diastolic !== undefined && diastolic >= systolic) {
        problems.push({
            field: 'diastolic',
            message: {
                en: `Blood pressure ${systolic}/${diastolic}: the second number must be the lower one`,
                hi: `रक्तचाप ${systolic}/${diastolic}: दूसरी संख्या छोटी होनी चाहिए`,
                mr: `रक्तदाब ${systolic}/${diastolic}: दुसरी संख्या लहान असावी`,
            }[language],
        });
    }
    if (!draft.avpu) problems.push({ field: 'avpu', message: { en: 'Consciousness (AVPU) is not chosen', hi: 'चेतना (AVPU) नहीं चुनी', mr: 'शुद्धीची पातळी (AVPU) निवडलेली नाही' }[language] });
    if (draft.pregnant && draft.child) {
        problems.push({
            field: 'child',
            message: {
                en: 'A patient cannot be both pregnant and under five',
                hi: 'मरीज़ गर्भवती और पाँच साल से छोटा, दोनों नहीं हो सकता',
                mr: 'रुग्ण गरोदर आणि पाच वर्षांखालील, दोन्ही असू शकत नाही',
            }[language],
        });
    }
    if (draft.recentDelivery && (draft.pregnant || draft.child)) {
        problems.push({
            field: 'recentDelivery',
            message: draft.pregnant
                ? {
                      en: 'Choose either “Pregnant” or “Delivered in the last 42 days”',
                      hi: '“गर्भवती” या “पिछले 42 दिनों में प्रसव” में से एक ही चुनें',
                      mr: '“गरोदर” किंवा “गेल्या 42 दिवसांत प्रसूती” यांपैकी एकच निवडा',
                  }[language]
                : {
                      en: 'A child under five cannot have delivered in the last 42 days',
                      hi: 'पाँच साल से छोटे बच्चे का पिछले 42 दिनों में प्रसव नहीं हो सकता',
                      mr: 'पाच वर्षांखालील बालकाची गेल्या 42 दिवसांत प्रसूती असू शकत नाही',
                  }[language],
        });
    }

    // The age and the under-five box must agree, or the child is judged on the
    // wrong limits: a two-year-old on a schoolchild's, or a nine-year-old on a toddler's.
    const age = typeof ageYears === 'number' && Number.isFinite(ageYears) && ageYears >= 0 ? ageYears : undefined;
    if (age !== undefined && draft.child && age > 5) {
        problems.push({
            field: 'child',
            message: {
                en: `The age is ${age} years: untick “Child under five”, or correct the age`,
                hi: `आयु ${age} वर्ष है: “पाँच साल से छोटा बच्चा” से निशान हटाएँ, या आयु ठीक करें`,
                mr: `वय ${age} वर्षे आहे: “पाच वर्षांखालील बालक” वरची खूण काढा, किंवा वय दुरुस्त करा`,
            }[language],
        });
    }
    if (age !== undefined && !draft.child && age < 5) {
        problems.push({
            field: 'child',
            message: {
                en: `The age is ${age} years: tick “Child under five” and enter the age in months`,
                hi: `आयु ${age} वर्ष है: “पाँच साल से छोटा बच्चा” चुनें और आयु महीनों में भरें`,
                mr: `वय ${age} वर्षे आहे: “पाच वर्षांखालील बालक” निवडा आणि वय महिन्यांत भरा`,
            }[language],
        });
    }

    if (problems.length > 0 || heartRate === undefined || !draft.avpu) {
        return { vitals: null, problems };
    }
    const notMeasured: Unmeasurable[] = [];
    if (spo2 === undefined) notMeasured.push('spo2');
    if (systolic === undefined || diastolic === undefined) notMeasured.push('bloodPressure');
    if (respiratoryRate === undefined) notMeasured.push('respiratoryRate');

    const applicable = new Set(dangerSignsFor({ pregnant: draft.pregnant, child: draft.child, postpartum: draft.recentDelivery }).map(d => d.id));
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
        ...(draft.recentDelivery ? { recentDelivery: true } : {}),
        ...(childAgeMonths !== undefined ? { childAgeMonths } : {}),
        ...(ticked.length ? { dangerSigns: ticked } : {}),
    };
    return { vitals, problems };
}
