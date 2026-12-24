/** The services a centre's level should offer (lib/analytics/facilityMetrics.ts), in the reader's language. */

import type { Language } from '@/stores/languageStore';
import type { ServiceKey } from './facilityMetrics';

const SERVICE: Record<ServiceKey, Record<Language, string>> = {
    outpatient: { en: 'OPD', hi: 'ओपीडी', mr: 'ओपीडी' },
    emergency: { en: 'emergency care', hi: 'आपातकालीन सेवा', mr: 'आपत्कालीन सेवा' },
    surgery: { en: 'surgery', hi: 'शल्य चिकित्सा', mr: 'शस्त्रक्रिया' },
    bloodBank: { en: 'blood bank', hi: 'ब्लड बैंक', mr: 'रक्तपेढी' },
    criticalCare: { en: 'critical or newborn care', hi: 'गहन या नवजात देखभाल', mr: 'अतिदक्षता किंवा नवजात काळजी' },
    obstetricCare: { en: 'delivery services', hi: 'प्रसव सेवा', mr: 'प्रसूती सेवा' },
    laboratory: { en: 'laboratory', hi: 'प्रयोगशाला', mr: 'प्रयोगशाळा' },
    antenatal: { en: 'antenatal care (ANC)', hi: 'प्रसवपूर्व जाँच (ANC)', mr: 'प्रसूतिपूर्व तपासणी (ANC)' },
    immunization: { en: 'immunisation', hi: 'टीकाकरण', mr: 'लसीकरण' },
};

export const neededService = (key: ServiceKey, language: Language) => SERVICE[key][language];
