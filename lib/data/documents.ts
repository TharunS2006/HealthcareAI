/**
 * Official documents a patient or a health worker may ask for. Each link was
 * opened and its title read on 22 December 2026. All three are in English.
 */

import type { Language } from '@/stores/languageStore';

export interface OfficialDocument {
    title: Record<Language, string>;
    /** Who issued it, and when. */
    issued: Record<Language, string>;
    href: string;
    pdf: boolean;
}

export const DOCUMENTS: readonly OfficialDocument[] = [
    {
        title: {
            en: 'Charter of Patients’ Rights and Responsibilities',
            hi: 'मरीज़ों के अधिकारों व ज़िम्मेदारियों का चार्टर',
            mr: 'रुग्णांचे हक्क व जबाबदाऱ्यांची सनद',
        },
        issued: {
            en: 'National Council for Clinical Establishments, 2021',
            hi: 'राष्ट्रीय नैदानिक स्थापना परिषद, 2021',
            mr: 'राष्ट्रीय वैद्यकीय आस्थापना परिषद, 2021',
        },
        href: 'https://clinicalestablishments.mohfw.gov.in/sites/default/files/2023-06/3181.pdf',
        pdf: true,
    },
    {
        title: {
            en: 'Essential Medicine List for Sub-Centres and PHCs',
            hi: 'उप-केंद्र व PHC के लिए आवश्यक दवा सूची',
            mr: 'उपकेंद्र व PHC साठी अत्यावश्यक औषध यादी',
        },
        issued: {
            en: 'National Health Mission, March 2020',
            hi: 'राष्ट्रीय स्वास्थ्य मिशन, मार्च 2020',
            mr: 'राष्ट्रीय आरोग्य अभियान, मार्च 2020',
        },
        href: 'https://qps.nhsrcindia.org/sites/default/files/2022-03/Essential%20Medicine%20List%20HWC%2C%20SHC%20and%20PHC%20%20%20-.pdf',
        pdf: true,
    },
    {
        title: {
            en: 'Maharashtra Right to Public Services Act, 2015',
            hi: 'महाराष्ट्र लोक सेवा अधिकार अधिनियम, 2015',
            mr: 'महाराष्ट्र लोकसेवा हक्क अधिनियम, 2015',
        },
        issued: { en: 'India Code, Act 31 of 2015', hi: 'इंडिया कोड, 2015 का अधिनियम 31', mr: 'इंडिया कोड, 2015 चा अधिनियम 31' },
        href: 'https://www.indiacode.nic.in/handle/123456789/19708',
        pdf: false,
    },
];
