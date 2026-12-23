/** What each high-risk flag on a patient's record is called, in the reader's language. */

import type { Language } from '@/stores/languageStore';
import type { HighRiskFlag } from '@/types/patient';

const RISK: Record<HighRiskFlag['type'], Record<Language, string>> = {
    MATERNAL: { en: 'High-risk pregnancy', hi: 'उच्च जोखिम गर्भावस्था', mr: 'अतिजोखमीचे गरोदरपण' },
    CHILD_U5: { en: 'Child under five', hi: 'पाँच साल से छोटा बच्चा', mr: 'पाच वर्षांखालील बालक' },
    NCD_DIABETES: { en: 'Diabetes', hi: 'मधुमेह', mr: 'मधुमेह' },
    NCD_HYPERTENSION: { en: 'High blood pressure', hi: 'उच्च रक्तचाप', mr: 'उच्च रक्तदाब' },
    TB: { en: 'Tuberculosis', hi: 'टीबी', mr: 'क्षयरोग' },
    MALNUTRITION: { en: 'Malnutrition', hi: 'कुपोषण', mr: 'कुपोषण' },
    OTHER: { en: 'High-risk', hi: 'उच्च जोखिम', mr: 'अतिजोखीम' },
};

export const riskName = (type: HighRiskFlag['type'], language: Language): string => RISK[type]?.[language] ?? type;
