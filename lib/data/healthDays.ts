/**
 * The health days that government facilities observe, and the next of them
 * counted from today.
 *
 * The dates are those of the Union health ministry's "Calendar of Important
 * Health Days" for health and wellness centres:
 * https://aam.mohfw.gov.in/download/document/e7ab4f530a1456960d5e1828f1119122.pdf
 * The free antenatal check-up on the 9th of every month is the Pradhan Mantri
 * Surakshit Matritva Abhiyan: https://pmsma.mohfw.gov.in/about-scheme/
 * Deworming, ages and places: https://pib.gov.in/PressReleasePage.aspx?PRID=1602706
 */

import type { Localized } from './patientServices';

export interface HealthDay {
    /** 1 = January. */
    month: number;
    day: number;
    /** The last day, for one that lasts a week. */
    until?: number;
    name: Localized;
    /** For whom, or where, when there is something to go to. */
    note?: Localized;
}

const DEWORMING: Pick<HealthDay, 'name' | 'note'> = {
    name: { en: 'National Deworming Day', hi: 'राष्ट्रीय कृमि मुक्ति दिवस', mr: 'राष्ट्रीय जंतनाशक दिन' },
    note: { en: 'Ages 1 to 19, at schools and anganwadis', hi: '1 से 19 वर्ष, स्कूल व आंगनवाड़ी में', mr: '1 ते 19 वर्षे, शाळा व अंगणवाडीत' },
};

export const HEALTH_DAYS: readonly HealthDay[] = [
    { month: 1, day: 30, name: { en: 'Anti-Leprosy Day', hi: 'कुष्ठ रोग निवारण दिवस', mr: 'कुष्ठरोग निवारण दिन' } },
    { month: 2, day: 4, name: { en: 'World Cancer Day', hi: 'विश्व कैंसर दिवस', mr: 'जागतिक कर्करोग दिन' } },
    { month: 2, day: 10, ...DEWORMING },
    { month: 3, day: 8, name: { en: 'International Women’s Day', hi: 'अंतरराष्ट्रीय महिला दिवस', mr: 'जागतिक महिला दिन' } },
    { month: 3, day: 24, name: { en: 'World Tuberculosis Day', hi: 'विश्व क्षय रोग दिवस', mr: 'जागतिक क्षयरोग दिन' } },
    { month: 4, day: 7, name: { en: 'World Health Day', hi: 'विश्व स्वास्थ्य दिवस', mr: 'जागतिक आरोग्य दिन' } },
    { month: 4, day: 11, name: { en: 'National Safe Motherhood Day', hi: 'राष्ट्रीय सुरक्षित मातृत्व दिवस', mr: 'राष्ट्रीय सुरक्षित मातृत्व दिन' } },
    { month: 4, day: 24, until: 30, name: { en: 'World Immunization Week', hi: 'विश्व टीकाकरण सप्ताह', mr: 'जागतिक लसीकरण सप्ताह' } },
    { month: 5, day: 12, name: { en: 'International Nurses Day', hi: 'अंतरराष्ट्रीय नर्स दिवस', mr: 'जागतिक परिचारिका दिन' } },
    { month: 5, day: 28, name: { en: 'Menstrual Hygiene Day', hi: 'मासिक धर्म स्वच्छता दिवस', mr: 'मासिक पाळी स्वच्छता दिन' } },
    { month: 5, day: 31, name: { en: 'World No Tobacco Day', hi: 'विश्व तंबाकू निषेध दिवस', mr: 'जागतिक तंबाखू विरोधी दिन' } },
    { month: 6, day: 14, name: { en: 'World Blood Donor Day', hi: 'विश्व रक्तदाता दिवस', mr: 'जागतिक रक्तदाता दिन' } },
    { month: 6, day: 21, name: { en: 'International Yoga Day', hi: 'अंतरराष्ट्रीय योग दिवस', mr: 'आंतरराष्ट्रीय योग दिन' } },
    { month: 7, day: 11, name: { en: 'World Population Day', hi: 'विश्व जनसंख्या दिवस', mr: 'जागतिक लोकसंख्या दिन' } },
    { month: 7, day: 28, name: { en: 'World Hepatitis Day', hi: 'विश्व हेपेटाइटिस दिवस', mr: 'जागतिक हिपॅटायटिस दिन' } },
    { month: 8, day: 1, until: 7, name: { en: 'World Breastfeeding Week', hi: 'विश्व स्तनपान सप्ताह', mr: 'जागतिक स्तनपान सप्ताह' } },
    { month: 8, day: 10, ...DEWORMING },
    { month: 9, day: 1, until: 7, name: { en: 'National Nutrition Week', hi: 'राष्ट्रीय पोषण सप्ताह', mr: 'राष्ट्रीय पोषण सप्ताह' } },
    { month: 9, day: 29, name: { en: 'World Heart Day', hi: 'विश्व हृदय दिवस', mr: 'जागतिक हृदय दिन' } },
    { month: 10, day: 1, name: { en: 'World Elderly Day', hi: 'विश्व वृद्धजन दिवस', mr: 'जागतिक ज्येष्ठ नागरिक दिन' } },
    { month: 10, day: 10, name: { en: 'World Mental Health Day', hi: 'विश्व मानसिक स्वास्थ्य दिवस', mr: 'जागतिक मानसिक आरोग्य दिन' } },
    { month: 11, day: 7, name: { en: 'National Cancer Awareness Day', hi: 'राष्ट्रीय कैंसर जागरूकता दिवस', mr: 'राष्ट्रीय कर्करोग जागृती दिन' } },
    { month: 11, day: 12, name: { en: 'World Pneumonia Day', hi: 'विश्व निमोनिया दिवस', mr: 'जागतिक न्यूमोनिया दिन' } },
    { month: 11, day: 14, name: { en: 'World Diabetes Day', hi: 'विश्व मधुमेह दिवस', mr: 'जागतिक मधुमेह दिन' } },
    { month: 11, day: 15, until: 21, name: { en: 'Newborn Week', hi: 'नवजात शिशु सप्ताह', mr: 'नवजात शिशू सप्ताह' } },
    { month: 12, day: 1, name: { en: 'World AIDS Day', hi: 'विश्व एड्स दिवस', mr: 'जागतिक एड्स दिन' } },
    { month: 12, day: 12, name: { en: 'Universal Health Coverage Day', hi: 'सार्वभौमिक स्वास्थ्य कवरेज दिवस', mr: 'सार्वत्रिक आरोग्य संरक्षण दिन' } },
];

/** The 9th of every month. */
const ANTENATAL: Pick<HealthDay, 'name' | 'note'> = {
    name: { en: 'Free antenatal check-up (PMSMA)', hi: 'नि:शुल्क प्रसवपूर्व जाँच (PMSMA)', mr: 'मोफत प्रसूतिपूर्व तपासणी (PMSMA)' },
    note: { en: 'Second and third trimester', hi: 'दूसरी व तीसरी तिमाही', mr: 'दुसरी व तिसरी तिमाही' },
};

export interface ComingDay extends Pick<HealthDay, 'name' | 'note'> {
    starts: Date;
    /** The same as `starts` for a single day. */
    ends: Date;
}

/** The next `count` of them, soonest first. A day that is today, and a week that is running, are still to come. */
export function comingHealthDays(count: number, from: Date = new Date()): ComingDay[] {
    const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const yearly = HEALTH_DAYS.map(({ month, day, until = day, name, note }) => {
        const year = new Date(today.getFullYear(), month - 1, until) < today ? today.getFullYear() + 1 : today.getFullYear();
        return { name, note, starts: new Date(year, month - 1, day), ends: new Date(year, month - 1, until) };
    });
    const ninth = new Date(today.getFullYear(), today.getMonth() + (today.getDate() > 9 ? 1 : 0), 9);
    return [...yearly, { ...ANTENATAL, starts: ninth, ends: ninth }]
        .sort((a, b) => a.starts.getTime() - b.starts.getTime())
        .slice(0, count);
}
