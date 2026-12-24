/**
 * High-risk follow-up: the recall list, built from patients' own records.
 *
 * Every task is one high-risk flag on one patient (types/patient.ts
 * HighRiskFlag): its type decides the cohort, its severity the priority, its
 * next follow-up date when it is due. Recording a visit is saved on the flag
 * and moves the next date on by the cohort's interval, so the list survives a
 * reload and reads the same on every device the record reaches.
 *
 * Suggested actions are checks a field worker makes and reports — never a
 * medicine or a dose, which is the treating clinician's decision.
 *
 * scripts/verify-followup.mts checks this.
 */

import type { Language } from '@/stores/languageStore';
import type { HighRiskFlag, Patient } from '@/types/patient';

export type Cohort = 'MATERNAL' | 'CHILD' | 'CHRONIC';

export interface RecallTask {
    id: string;
    patientId: string;
    flagIndex: number;
    patientName: string;
    age: number;
    gender: 'M' | 'F' | 'O';
    cohort: Cohort;
    condition: string;
    village: string;
    fieldWorker: string;
    /** Whole days from today to the due date: negative overdue, 0 today; null when no date is set. */
    dueInDays: number | null;
    dueDate: string | null;
    priority: 'CRITICAL' | 'HIGH' | 'ROUTINE';
    phone: string;
    actionNeeded: string;
    lastVisitAt: string | null;
    /** A visit has been recorded since the previous due date. */
    visited: boolean;
    registeredAtFacilityId?: string;
}

/**
 * Days between visits after one is recorded — defaults drawn from programme
 * practice (high-risk ANC under PMSMA, community follow-up of SAM, monthly NCD
 * and TB review); the next date is shown, so a worker can see and act on it.
 */
export const FOLLOW_UP_INTERVAL_DAYS: Record<Cohort, number> = { MATERNAL: 14, CHILD: 7, CHRONIC: 30 };

const COHORT_OF: Record<HighRiskFlag['type'], Cohort> = {
    MATERNAL: 'MATERNAL',
    CHILD_U5: 'CHILD',
    MALNUTRITION: 'CHILD',
    NCD_DIABETES: 'CHRONIC',
    NCD_HYPERTENSION: 'CHRONIC',
    TB: 'CHRONIC',
    OTHER: 'CHRONIC',
};

type Words = Record<Language, string>;

const LABEL_OF: Record<HighRiskFlag['type'], Words> = {
    MATERNAL: { en: 'High-risk pregnancy', hi: 'उच्च जोखिम गर्भावस्था', mr: 'अतिजोखमीचे गरोदरपण' },
    CHILD_U5: { en: 'Under-five child at risk', hi: 'पाँच साल से छोटा बच्चा, जोखिम में', mr: 'पाच वर्षांखालील बालक, जोखमीत' },
    MALNUTRITION: { en: 'Malnutrition', hi: 'कुपोषण', mr: 'कुपोषण' },
    NCD_DIABETES: { en: 'Diabetes', hi: 'मधुमेह', mr: 'मधुमेह' },
    NCD_HYPERTENSION: { en: 'High blood pressure', hi: 'उच्च रक्तचाप', mr: 'उच्च रक्तदाब' },
    TB: { en: 'Tuberculosis treatment', hi: 'टीबी का इलाज', mr: 'क्षयरोग उपचार' },
    OTHER: { en: 'High-risk follow-up', hi: 'उच्च जोखिम फॉलो-अप', mr: 'अतिजोखमीचा पाठपुरावा' },
};

/** What the field worker checks and reports: observations, not treatment. */
const ACTION_OF: Record<HighRiskFlag['type'], Words> = {
    MATERNAL: {
        en: 'Check blood pressure and danger signs (headache, blurred vision, bleeding, swelling, baby moving less). Confirm the next check-up and that the family has the 102 number.',
        hi: 'रक्तचाप और ख़तरे के संकेत देखें (सिरदर्द, धुंधला दिखना, रक्तस्राव, सूजन, बच्चे की हलचल कम)। अगली जाँच पक्की करें और देखें कि परिवार के पास 102 नंबर है।',
        mr: 'रक्तदाब व धोक्याची लक्षणे पाहा (डोकेदुखी, अंधुक दिसणे, रक्तस्राव, सूज, बाळाची हालचाल कमी). पुढील तपासणी निश्चित करा आणि कुटुंबाकडे 102 क्रमांक आहे याची खात्री करा.',
    },
    CHILD_U5: {
        en: 'Weigh the child, count the breathing rate, look for danger signs and check the immunisation card.',
        hi: 'बच्चे का वज़न लें, साँस की गति गिनें, ख़तरे के संकेत देखें और टीकाकरण कार्ड जाँचें।',
        mr: 'बालकाचे वजन घ्या, श्वासाचा वेग मोजा, धोक्याची लक्षणे पाहा आणि लसीकरण कार्ड तपासा.',
    },
    MALNUTRITION: {
        en: 'Measure the arm (MUAC) and weight. Look for swelling of both feet and ask about appetite. Refer at once if the child is unwell.',
        hi: 'बाँह का घेरा (MUAC) और वज़न लें। दोनों पैरों की सूजन देखें, भूख के बारे में पूछें। बच्चा बीमार हो तो तुरंत रेफर करें।',
        mr: 'दंडाचा घेर (MUAC) व वजन घ्या. दोन्ही पायांवर सूज पाहा, भूक विचारा. बालक आजारी असल्यास लगेच संदर्भित करा.',
    },
    NCD_DIABETES: {
        en: 'Check blood sugar and the feet, and ask whether the prescribed medicines are being taken. Note any symptoms for the Medical Officer.',
        hi: 'रक्त शर्करा और पैर जाँचें, पूछें कि लिखी दवाएँ ली जा रही हैं या नहीं। कोई लक्षण हो तो चिकित्सा अधिकारी के लिए लिखें।',
        mr: 'रक्तातील साखर व पाय तपासा, लिहून दिलेली औषधे घेतात का ते विचारा. लक्षणे असल्यास वैद्यकीय अधिकाऱ्यांसाठी नोंदवा.',
    },
    NCD_HYPERTENSION: {
        en: 'Check blood pressure and ask whether the prescribed medicines are being taken. Note headache, chest pain or breathlessness.',
        hi: 'रक्तचाप जाँचें, पूछें कि लिखी दवाएँ ली जा रही हैं या नहीं। सिरदर्द, सीने में दर्द या साँस फूलना लिखें।',
        mr: 'रक्तदाब तपासा, लिहून दिलेली औषधे घेतात का ते विचारा. डोकेदुखी, छातीत दुखणे किंवा धाप लागणे नोंदवा.',
    },
    TB: {
        en: 'Check that the treatment doses are being taken, and record weight and cough. Arrange the follow-up sputum test when it is due.',
        hi: 'देखें कि इलाज की ख़ुराकें ली जा रही हैं, वज़न और खाँसी लिखें। समय होने पर बलगम की जाँच कराएँ।',
        mr: 'उपचाराच्या मात्रा घेतल्या जात आहेत का ते पाहा, वजन व खोकला नोंदवा. वेळ झाल्यावर थुंकीची तपासणी करून घ्या.',
    },
    OTHER: {
        en: 'Visit, record vital signs and report any change to the Medical Officer.',
        hi: 'मिलें, जाँच के आँकड़े लिखें और कोई बदलाव हो तो चिकित्सा अधिकारी को बताएँ।',
        mr: 'भेट द्या, तपासणीचे आकडे नोंदवा आणि बदल असल्यास वैद्यकीय अधिकाऱ्यांना कळवा.',
    },
};

const DAY = 86_400_000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

export function recallTasksFrom(patients: readonly Patient[], now = new Date(), language: Language = 'en'): RecallTask[] {
    const tasks: RecallTask[] = [];
    for (const patient of patients) {
        (patient.highRiskFlags ?? []).forEach((flag, flagIndex) => {
            const cohort = COHORT_OF[flag.type] ?? 'CHRONIC';
            const due = flag.nextFollowUpDate ? new Date(flag.nextFollowUpDate) : null;
            const validDue = due && !Number.isNaN(due.getTime()) ? due : null;
            const last = flag.lastVisitAt ? new Date(flag.lastVisitAt) : null;
            const validLast = last && !Number.isNaN(last.getTime()) ? last : null;
            const intervalStart = validDue ? validDue.getTime() - FOLLOW_UP_INTERVAL_DAYS[cohort] * DAY : null;
            tasks.push({
                id: `${patient.id}:${flagIndex}`,
                patientId: patient.id,
                flagIndex,
                patientName: patient.name,
                age: patient.age,
                gender: patient.gender,
                cohort,
                condition: flag.notes?.trim() || (LABEL_OF[flag.type] ?? LABEL_OF.OTHER)[language],
                village: patient.village || '',
                fieldWorker: patient.chw_name || '',
                dueInDays: validDue ? Math.round((startOfDay(validDue) - startOfDay(now)) / DAY) : null,
                dueDate: validDue ? validDue.toISOString() : null,
                priority: flag.severity === 'HIGH' ? 'CRITICAL' : flag.severity === 'MEDIUM' ? 'HIGH' : 'ROUTINE',
                phone: patient.phone || '',
                actionNeeded: (ACTION_OF[flag.type] ?? ACTION_OF.OTHER)[language],
                lastVisitAt: validLast ? validLast.toISOString() : null,
                visited: Boolean(validLast && intervalStart !== null && validLast.getTime() >= intervalStart),
                registeredAtFacilityId: patient.registeredAtFacilityId,
            });
        });
    }
    // Most urgent first: overdue and due soonest, then by priority.
    const rank = { CRITICAL: 0, HIGH: 1, ROUTINE: 2 };
    return tasks.sort((a, b) =>
        Number(a.visited) - Number(b.visited)
        || (a.dueInDays ?? Infinity) - (b.dueInDays ?? Infinity)
        || rank[a.priority] - rank[b.priority]);
}

/** The patient with a visit recorded on one flag, and its next follow-up moved on. */
export function recordFollowUpVisit(patient: Patient, flagIndex: number, now = new Date()): Patient {
    const flags = patient.highRiskFlags ?? [];
    const flag = flags[flagIndex];
    if (!flag) throw new Error(`Patient ${patient.id} has no high-risk flag ${flagIndex}`);
    const cohort = COHORT_OF[flag.type] ?? 'CHRONIC';
    const next = new Date(now.getTime() + FOLLOW_UP_INTERVAL_DAYS[cohort] * DAY);
    return {
        ...patient,
        isSynced: false,
        highRiskFlags: flags.map((f, i) => (i === flagIndex ? { ...f, lastVisitAt: now.toISOString(), nextFollowUpDate: next.toISOString(), overdueDays: 0 } : f)),
    };
}
