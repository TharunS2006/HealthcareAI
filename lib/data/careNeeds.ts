/**
 * What people come to a health centre for, in their own words, and how to find
 * it in a facility's recorded services and equipment. Lets someone search the
 * directory in Marathi or Hindi although the records are in English.
 */

import type { Facility } from '@/types/facility';
import type { Language } from '@/stores/languageStore';

export interface CareNeed {
    key: string;
    label: Record<Language, string>;
    match: RegExp;
    /** Other words for it that someone may type. */
    also?: string[];
}

export const CARE_NEEDS: readonly CareNeed[] = [
    { key: 'delivery', label: { en: 'Delivery', hi: 'प्रसव', mr: 'प्रसूती' }, match: /deliver|obstetric|maternal|antenatal/i, also: ['pregnan', 'maternity', 'गर्भ', 'गरोदर', 'बाळंत'] },
    { key: 'vaccination', label: { en: 'Vaccination', hi: 'टीकाकरण', mr: 'लसीकरण' }, match: /immuni[sz]ation/i, also: ['vaccin', 'टीका', 'लस'] },
    { key: 'bp-sugar', label: { en: 'BP and diabetes screening', hi: 'बीपी व मधुमेह जाँच', mr: 'बीपी व मधुमेह तपासणी' }, match: /\bNCD\b|\bBP\b|glucomet/i, also: ['diabetes', 'pressure', 'मधुमेह', 'रक्तदाब', 'शुगर', 'साखर'] },
    { key: 'malaria', label: { en: 'Malaria test', hi: 'मलेरिया जाँच', mr: 'मलेरिया तपासणी' }, match: /malaria/i, also: ['fever', 'बुखार', 'ताप', 'हिवताप'] },
    { key: 'x-ray', label: { en: 'X-ray', hi: 'एक्स-रे', mr: 'एक्स-रे' }, match: /x-?ray/i, also: ['xray', 'fracture', 'एक्सरे'] },
    { key: 'sonography', label: { en: 'Sonography', hi: 'सोनोग्राफी', mr: 'सोनोग्राफी' }, match: /ultrasound/i, also: ['ultrasound', 'scan'] },
    { key: 'operation', label: { en: 'Surgery', hi: 'सर्जरी', mr: 'शस्त्रक्रिया' }, match: /surgery|operation/i, also: ['surger', 'operation', 'सर्जरी', 'ऑपरेशन'] },
    { key: 'ct-scan', label: { en: 'CT scan', hi: 'सीटी स्कैन', mr: 'सीटी स्कॅन' }, match: /\bCT\b/i, also: ['ct'] },
    { key: 'dialysis', label: { en: 'Dialysis', hi: 'डायलिसिस', mr: 'डायलिसिस' }, match: /dialysis/i, also: ['kidney', 'किडनी', 'मूत्रपिंड'] },
    { key: 'blood', label: { en: 'Blood bank', hi: 'ब्लड बैंक', mr: 'रक्तपेढी' }, match: /blood (bank|storage)/i, also: ['blood', 'रक्त'] },
];

/** Can this facility meet this need, going by its record? */
export function meetsNeed(facility: Pick<Facility, 'services' | 'equipment'>, need: CareNeed): boolean {
    return [...facility.services, ...facility.equipment].some(entry => need.match.test(entry));
}

/**
 * The need a whole question names ("एक्स-रे कुठे होतो?"). Only its plain name
 * counts, not the other words for it: "blood pressure" is not the blood bank.
 */
export function needNamedIn(question: string): CareNeed | undefined {
    const q = question.toLowerCase();
    return CARE_NEEDS.find(need => need.match.test(q) || Object.values(need.label).some(label => q.includes(label.toLowerCase())));
}

/** The needs that what someone typed could mean, in any of the three languages. */
export function needsMatching(query: string): CareNeed[] {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return CARE_NEEDS.filter(need =>
        Object.values(need.label).some(label => label.toLowerCase().includes(q)) ||
        need.also?.some(word => word.includes(q) || q.includes(word))
    );
}
