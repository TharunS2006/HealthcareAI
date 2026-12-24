/**
 * The five levels of public health care in a Maharashtra district, lowest
 * first, in the words a villager and a nurse both use. Pages that name a level
 * take the name from here.
 */

import type { Facility, FacilityType } from '@/types/facility';
import type { Language } from '@/stores/languageStore';

type Words = Record<Language, string>;

export interface Level {
    type: FacilityType;
    /** "PHC": the letters staff use in place of the name. */
    code: string;
    name: Words;
    /** More than one of them, for a list's heading. */
    plural: Words;
    /** What a patient finds there. */
    offers: Words;
    /** The same in a few words, for the home page. */
    brief: Words;
}

export const LEVELS: readonly Level[] = [
    {
        type: 'SC',
        code: 'SC',
        name: { en: 'Sub-Centre', hi: 'उप-केंद्र', mr: 'उपकेंद्र' },
        plural: { en: 'Sub-Centres', hi: 'उप-केंद्र', mr: 'उपकेंद्रे' },
        offers: {
            en: 'Nursing care, vaccination, antenatal check-ups, BP and diabetes screening, basic medicines',
            hi: 'नर्सिंग देखभाल, टीकाकरण, प्रसवपूर्व जाँच, बीपी व मधुमेह जाँच, सामान्य दवाएँ',
            mr: 'परिचारिका सेवा, लसीकरण, प्रसूतिपूर्व तपासणी, बीपी व मधुमेह तपासणी, प्राथमिक औषधे',
        },
        brief: { en: 'Vaccination, antenatal care', hi: 'टीकाकरण, प्रसवपूर्व जाँच', mr: 'लसीकरण, प्रसूतिपूर्व तपासणी' },
    },
    {
        type: 'PHC',
        code: 'PHC',
        name: { en: 'Primary Health Centre', hi: 'प्राथमिक स्वास्थ्य केंद्र', mr: 'प्राथमिक आरोग्य केंद्र' },
        plural: { en: 'Primary Health Centres', hi: 'प्राथमिक स्वास्थ्य केंद्र', mr: 'प्राथमिक आरोग्य केंद्रे' },
        offers: {
            en: 'Medical officer, laboratory tests, normal delivery, inpatient beds',
            hi: 'चिकित्सा अधिकारी, प्रयोगशाला जाँच, सामान्य प्रसव, भर्ती बिस्तर',
            mr: 'वैद्यकीय अधिकारी, प्रयोगशाळा तपासणी, सामान्य प्रसूती, आंतररुग्ण खाटा',
        },
        brief: { en: 'Doctor, laboratory, normal delivery', hi: 'डॉक्टर, प्रयोगशाला, सामान्य प्रसव', mr: 'डॉक्टर, प्रयोगशाळा, सामान्य प्रसूती' },
    },
    {
        type: 'CHC',
        code: 'CHC',
        name: { en: 'Community Health Centre', hi: 'सामुदायिक स्वास्थ्य केंद्र', mr: 'ग्रामीण रुग्णालय' },
        plural: { en: 'Community Health Centres', hi: 'सामुदायिक स्वास्थ्य केंद्र', mr: 'ग्रामीण रुग्णालये' },
        offers: {
            en: 'Inpatient care, 24-hour delivery services, weekly specialist clinics',
            hi: 'भर्ती सेवा, 24 घंटे प्रसव सेवा, साप्ताहिक विशेषज्ञ क्लिनिक',
            mr: 'आंतररुग्ण सेवा, 24 तास प्रसूती सेवा, साप्ताहिक तज्ज्ञ तपासणी',
        },
        brief: { en: '24-hour delivery, weekly specialist clinics', hi: '24 घंटे प्रसव सेवा, साप्ताहिक विशेषज्ञ क्लिनिक', mr: '24 तास प्रसूती सेवा, साप्ताहिक तज्ज्ञ तपासणी' },
    },
    {
        type: 'SDH',
        code: 'SDH',
        name: { en: 'Sub-District Hospital', hi: 'उप-जिला अस्पताल', mr: 'उपजिल्हा रुग्णालय' },
        plural: { en: 'Sub-District Hospitals', hi: 'उप-जिला अस्पताल', mr: 'उपजिल्हा रुग्णालये' },
        offers: {
            en: 'Surgery and caesarean section, X-ray, sonography, blood storage, ICU',
            hi: 'सर्जरी व सिज़ेरियन, एक्स-रे, सोनोग्राफी, रक्त भंडारण, आईसीयू',
            mr: 'शस्त्रक्रिया व सिझेरियन, एक्स-रे, सोनोग्राफी, रक्तसाठा, अतिदक्षता विभाग',
        },
        brief: { en: 'Surgery, X-ray, sonography, ICU', hi: 'सर्जरी, एक्स-रे, सोनोग्राफी, आईसीयू', mr: 'शस्त्रक्रिया, एक्स-रे, सोनोग्राफी, अतिदक्षता विभाग' },
    },
    {
        type: 'DH',
        code: 'DH',
        name: { en: 'District Hospital', hi: 'जिला अस्पताल', mr: 'जिल्हा रुग्णालय' },
        plural: { en: 'District Hospitals', hi: 'जिला अस्पताल', mr: 'जिल्हा रुग्णालये' },
        offers: {
            en: 'All specialities, CT scan, dialysis, blood bank, newborn intensive care',
            hi: 'सभी विशेषज्ञ सेवाएँ, सीटी स्कैन, डायलिसिस, ब्लड बैंक, नवजात गहन चिकित्सा',
            mr: 'सर्व विशेषज्ञ सेवा, सीटी स्कॅन, डायलिसिस, रक्तपेढी, नवजात अतिदक्षता विभाग',
        },
        brief: { en: 'All specialities, CT scan, dialysis', hi: 'सभी विशेषज्ञ सेवाएँ, सीटी स्कैन, डायलिसिस', mr: 'सर्व विशेषज्ञ सेवा, सीटी स्कॅन, डायलिसिस' },
    },
];

export function levelOf(type: FacilityType): Level {
    return LEVELS.find(level => level.type === type) ?? LEVELS[0];
}

/** Where a level stands on the way to the District Hospital: 0 is the Sub-Centre. */
export function levelRank(type: FacilityType): number {
    return LEVELS.findIndex(level => level.type === type);
}

/** The village or town alone: "Primary Health Centre, Dhandarphal" gives "Dhandarphal". */
export function placeOf(facility: Pick<Facility, 'name' | 'nameMarathi'>, language: Language): string {
    const full = language === 'en' ? facility.name : facility.nameMarathi || facility.name;
    return full.split(',').pop()?.trim() || full;
}

/** "Primary Health Centre, Dhandarphal", in the reader's language. */
export function fullName(facility: Pick<Facility, 'name' | 'nameMarathi' | 'type'>, language: Language): string {
    return `${levelOf(facility.type).name[language]}, ${placeOf(facility, language)}`;
}

/** "PHC Dhandarphal": short enough for a table, and how staff say it. */
export function shortName(facility: Pick<Facility, 'name' | 'nameMarathi' | 'type'>, language: Language): string {
    return `${levelOf(facility.type).code} ${placeOf(facility, language)}`;
}
