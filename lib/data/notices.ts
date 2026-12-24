/**
 * Announcements of the Union health ministry and the State, newest first, each
 * with a link to where it was published. The pages were opened and their titles
 * and dates read on 22 December 2026. All are in English.
 */

import type { Language } from '@/stores/languageStore';

export interface PublicNotice {
    /** The day it was published. */
    date: `${number}-${number}-${number}`;
    title: Record<Language, string>;
    issuer: Record<Language, string>;
    href: string;
}

const HEALTH_MINISTRY = { en: 'Ministry of Health and Family Welfare', hi: 'स्वास्थ्य एवं परिवार कल्याण मंत्रालय', mr: 'आरोग्य व कुटुंब कल्याण मंत्रालय' };
const PIB = { en: 'Press Information Bureau', hi: 'पत्र सूचना कार्यालय', mr: 'पत्र सूचना कार्यालय' };
const AKASHVANI = { en: 'Akashvani News', hi: 'आकाशवाणी समाचार', mr: 'आकाशवाणी वृत्त' };

export const NOTICES: readonly PublicNotice[] = [
    {
        date: '2026-12-14',
        title: {
            en: 'Health initiatives and achievements, 2026',
            hi: 'स्वास्थ्य पहल एवं उपलब्धियाँ, 2026',
            mr: 'आरोग्य उपक्रम व कामगिरी, 2026',
        },
        issuer: HEALTH_MINISTRY,
        href: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=2349453&reg=3&lang=1',
    },
    {
        date: '2026-10-13',
        title: {
            en: 'Towards a TB-free India: progress of the campaign',
            hi: 'टीबी मुक्त भारत की ओर: अभियान की प्रगति',
            mr: 'टीबीमुक्त भारताकडे: मोहिमेची प्रगती',
        },
        issuer: PIB,
        href: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=2322820&reg=48&lang=2',
    },
    {
        date: '2026-09-11',
        title: {
            en: 'Free HPV vaccine for girls aged 14: 80 lakh doses given',
            hi: '14 वर्ष की लड़कियों के लिए नि:शुल्क HPV टीका: 80 लाख खुराक दी गईं',
            mr: '14 वर्षांच्या मुलींसाठी मोफत HPV लस: 80 लाख डोस पूर्ण',
        },
        issuer: HEALTH_MINISTRY,
        href: 'https://www.pib.gov.in/PressReleasePage.aspx?PRID=2309109&reg=48&lang=2',
    },
    {
        date: '2026-06-28',
        title: {
            en: 'Pulse Polio drive held across Maharashtra',
            hi: 'महाराष्ट्र भर में पल्स पोलियो अभियान',
            mr: 'राज्यभर पल्स पोलिओ लसीकरण मोहीम',
        },
        issuer: AKASHVANI,
        href: 'https://newsonair.gov.in/maharashtra-conducts-nationwide-pulse-polio-drive/',
    },
    {
        date: '2026-04-07',
        title: {
            en: '‘My Village, Healthy Village’ campaign launched in Maharashtra',
            hi: 'महाराष्ट्र में ‘माझं गाव, आरोग्यसंपन्न गाव’ अभियान का शुभारंभ',
            mr: '‘माझं गाव, आरोग्यसंपन्न गाव’ अभियानाचा शुभारंभ',
        },
        issuer: AKASHVANI,
        href: 'https://newsonair.gov.in/maharashtra-cm-devendra-fadnavis-launches-my-village-healthy-village-campaign-on-occasion-of-world-health-day/',
    },
];
