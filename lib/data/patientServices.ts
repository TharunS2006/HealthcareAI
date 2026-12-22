/**
 * When clinics run and what is free, for the public pages and the assistant.
 *
 * Clinic days belong to a level of care, not to one centre: they are the usual
 * days under NHM/IPHS norms, and one table avoids inventing seven calendars.
 * The dates shown are worked out from today, never written down here, because
 * a written date goes stale. Everything here is fixed reference data, so the
 * pages work with no network.
 */

import { FacilityType, MedicineStockItem } from '@/types/facility';

export interface Localized {
    en: string;
    hi: string;
    mr: string;
}

export interface ServiceScheduleEntry {
    /** Stable key for React lists and tests. */
    key: string;
    /** 0 = Sunday … 6 = Saturday. The recurring clinic/camp weekday. */
    weekday: number;
    /** Clinic window, e.g. "9:00 AM – 1:00 PM". Same across languages (numeric). */
    time: string;
    label: Localized;
}

/** The usual clinic days at each level. A centre's opening hours are in its own record. */
export const TIER_SERVICE_SCHEDULE: Record<FacilityType, ServiceScheduleEntry[]> = {
    SC: [
        { key: 'sc-anc', weekday: 3, time: '9:00 AM – 12:00 PM',
          label: { en: 'Antenatal clinic (ANC)', hi: 'प्रसवपूर्व जाँच (ANC)', mr: 'प्रसूतिपूर्व तपासणी (ANC)' } },
        { key: 'sc-imm', weekday: 5, time: '9:00 AM – 1:00 PM',
          label: { en: 'Village Health and Nutrition Day', hi: 'ग्राम स्वास्थ्य एवं पोषण दिवस', mr: 'ग्राम आरोग्य व पोषण दिवस' } },
    ],
    PHC: [
        { key: 'phc-anc', weekday: 2, time: '9:00 AM – 1:00 PM',
          label: { en: 'Antenatal clinic (ANC)', hi: 'प्रसवपूर्व जाँच (ANC)', mr: 'प्रसूतिपूर्व तपासणी (ANC)' } },
        { key: 'phc-imm', weekday: 4, time: '9:00 AM – 1:00 PM',
          label: { en: 'Vaccination', hi: 'टीकाकरण', mr: 'लसीकरण' } },
        { key: 'phc-ncd', weekday: 1, time: '10:00 AM – 2:00 PM',
          label: { en: 'NCD clinic (BP, diabetes)', hi: 'NCD क्लिनिक (बीपी, मधुमेह)', mr: 'NCD क्लिनिक (बीपी, मधुमेह)' } },
    ],
    CHC: [
        { key: 'chc-anc', weekday: 2, time: '9:00 AM – 2:00 PM',
          label: { en: 'High-risk pregnancy clinic', hi: 'उच्च जोखिम गर्भावस्था क्लिनिक', mr: 'अतिजोखीम गरोदरपण तपासणी' } },
        { key: 'chc-spec', weekday: 5, time: '10:00 AM – 3:00 PM',
          label: { en: 'Specialist clinic', hi: 'विशेषज्ञ क्लिनिक', mr: 'तज्ज्ञ तपासणी' } },
        { key: 'chc-imm', weekday: 4, time: '9:00 AM – 1:00 PM',
          label: { en: 'Vaccination', hi: 'टीकाकरण', mr: 'लसीकरण' } },
    ],
    SDH: [
        { key: 'sdh-spec', weekday: 1, time: '9:00 AM – 4:00 PM',
          label: { en: 'Gynaecology and paediatrics', hi: 'स्त्री रोग व बाल रोग', mr: 'स्त्रीरोग व बालरोग' } },
        { key: 'sdh-surg', weekday: 4, time: '9:00 AM – 1:00 PM',
          label: { en: 'Planned surgery', hi: 'नियोजित सर्जरी', mr: 'नियोजित शस्त्रक्रिया' } },
    ],
    DH: [
        { key: 'dh-spec', weekday: 1, time: '9:00 AM – 4:00 PM',
          label: { en: 'All specialities (all working days)', hi: 'सभी विशेषज्ञ (सभी कार्य दिवस)', mr: 'सर्व तज्ज्ञ (सर्व कामकाजाचे दिवस)' } },
        { key: 'dh-dial', weekday: 3, time: '8:00 AM – 2:00 PM',
          label: { en: 'Dialysis and NCD clinic', hi: 'डायलिसिस व NCD क्लिनिक', mr: 'डायलिसिस व NCD क्लिनिक' } },
    ],
};

/** "9:00 AM – 1:00 PM" as people say it: "9 am to 1 pm", "सकाळी 9 ते दुपारी 1". */
export function clinicHours(time: string, language: keyof Localized): string {
    const [from, to] = time.split('–').map(part => part.trim());
    const spoken = (part: string) => {
        const [, hour, minutes, half] = /^(\d+):(\d+) (AM|PM)$/.exec(part) ?? [];
        if (!hour) return part;
        const clock = minutes === '00' ? hour : `${hour}:${minutes}`;
        if (language === 'en') return `${clock} ${half.toLowerCase()}`;
        const morning = half === 'AM';
        const evening = half === 'PM' && Number(hour) >= 4 && Number(hour) < 12;
        const partOfDay = language === 'hi'
            ? (morning ? 'सुबह' : evening ? 'शाम' : 'दोपहर')
            : (morning ? 'सकाळी' : evening ? 'संध्याकाळी' : 'दुपारी');
        return `${partOfDay} ${clock}`;
    };
    if (!to) return time;
    return language === 'en' ? `${spoken(from)} to ${spoken(to)}` : language === 'hi' ? `${spoken(from)} से ${spoken(to)} बजे` : `${spoken(from)} ते ${spoken(to)}`;
}

/**
 * The next calendar date on which a given weekday falls, counting from today.
 *
 * Returns today when today already matches. Every clinic and camp date shown to a
 * citizen is computed through here rather than hard-coded, so the schedule stays
 * correct without anyone editing it.
 */
export function nextOccurrence(weekday: number, from: Date = new Date()): Date {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
    const delta = (weekday - d.getDay() + 7) % 7; // 0 when today matches
    d.setDate(d.getDate() + delta);
    return d;
}

/** One thing a patient does not pay for: what it is, and the terms in a sentence. */
export interface Entitlement extends Localized {
    what: Localized;
}

export interface EntitlementFacts {
    /** Care at a public facility of this tier is free of user charge under NHM/IPHS. */
    freeAtPublicFacility: boolean;
    lines: Entitlement[];
}

/**
 * What a patient is entitled to at a given facility tier. General facts, not a
 * decision about any one person's cover.
 *
 * OPD, essential medicines, antenatal care and immunisation are free at every
 * tier under the National Health Mission. PMJAY cover is for hospital
 * treatment, so it is listed from CHC up: promising it at a sub-centre would
 * send someone to the wrong place.
 */
export function getEntitlements(tier: FacilityType): EntitlementFacts {
    const lines: Entitlement[] = [
        {
            what: { en: 'OPD consultation', hi: 'ओपीडी परामर्श', mr: 'ओपीडी सल्ला' },
            en: 'Free at all government health facilities.',
            hi: 'सभी सरकारी स्वास्थ्य केंद्रों पर नि:शुल्क।',
            mr: 'सर्व शासकीय आरोग्य संस्थांमध्ये मोफत.',
        },
        {
            what: { en: 'Essential medicines', hi: 'आवश्यक दवाएँ', mr: 'अत्यावश्यक औषधे' },
            en: 'Free, as per the IPHS essential medicines list.',
            hi: 'IPHS आवश्यक दवा सूची के अनुसार नि:शुल्क।',
            mr: 'IPHS अत्यावश्यक औषध यादीनुसार मोफत.',
        },
        {
            what: { en: 'Maternal and child health', hi: 'मातृ एवं शिशु स्वास्थ्य', mr: 'माता व बाल आरोग्य' },
            en: 'Antenatal check-ups (ANC) and child vaccination are free.',
            hi: 'प्रसवपूर्व जाँच (ANC) और बच्चों का टीकाकरण नि:शुल्क।',
            mr: 'प्रसूतिपूर्व तपासणी (ANC) व बालकांचे लसीकरण मोफत.',
        },
        {
            what: { en: 'Ambulance', hi: 'एम्बुलेंस', mr: 'रुग्णवाहिका' },
            en: '108 and 102 are free, including transfer to a higher facility on referral.',
            hi: '108 व 102 नि:शुल्क, रेफर होने पर बड़े अस्पताल तक भी।',
            mr: '108 व 102 मोफत, संदर्भित केल्यास मोठ्या रुग्णालयापर्यंतही.',
        },
    ];
    if (tier === 'CHC' || tier === 'SDH' || tier === 'DH') {
        lines.splice(3, 0, {
            what: { en: 'Hospital treatment', hi: 'अस्पताल में उपचार', mr: 'रुग्णालयातील उपचार' },
            en: 'Up to ₹5 lakh per family per year under Ayushman Bharat (PMJAY), on production of the PMJAY or ABHA card.',
            hi: 'आयुष्मान भारत (PMJAY) के अंतर्गत प्रति परिवार प्रति वर्ष ₹5 लाख तक, PMJAY या ABHA कार्ड दिखाने पर।',
            mr: 'आयुष्मान भारत (PMJAY) अंतर्गत प्रति कुटुंब प्रति वर्ष ₹5 लाखांपर्यंत, PMJAY किंवा ABHA कार्ड दाखवल्यावर.',
        });
    }
    return { freeAtPublicFacility: true, lines };
}

export interface FreeMedicineSummary {
    total: number;
    inStock: number;
    /** A few representative in-stock free essential medicine names. */
    /** What is in stock, by name. */
    names: string[];
}

/**
 * Which IPHS essential medicines are free, and currently in stock, at a facility.
 *
 * The caller passes the stock records it actually holds — the device's medicine
 * store, never the demonstration seed. Counts only lines reported in stock: a
 * citizen told a drug is free should not arrive to find none of it.
 */
export function freeEssentialMedicinesAt(
    facilityId: string,
    medicines: readonly MedicineStockItem[]
): FreeMedicineSummary {
    const atFacility = medicines.filter(m => m.facilityId === facilityId && m.isEssentialIPHS);
    const inStock = atFacility.filter(m => m.status !== 'OUT_OF_STOCK');
    return {
        total: atFacility.length,
        inStock: inStock.length,
        names: inStock.map(m => m.name),
    };
}
