/**
 * Facility records list services in the words of the IPHS standards
 * ("Emergency Obstetric Care (CEmONC)"). These are the words for them on the
 * public pages, in three languages. A service the Super Admin typed in that is
 * not listed here is shown as they typed it.
 */

import type { Language } from '@/stores/languageStore';

type Words = readonly [en: string, hi: string, mr: string];

const NAMES: Record<string, Words> = {
    'General Medicine': ['General medicine', 'सामान्य चिकित्सा', 'सामान्य उपचार'],
    'General Surgery': ['General surgery', 'सामान्य सर्जरी', 'सामान्य शस्त्रक्रिया'],
    'Obstetrics & Gynaecology': ['Obstetrics and gynaecology', 'प्रसूति व स्त्री रोग', 'प्रसूती व स्त्रीरोग'],
    'Pediatrics & SNCU': ['Paediatrics and newborn care unit (SNCU)', 'बाल रोग व नवजात देखभाल इकाई (SNCU)', 'बालरोग व नवजात काळजी कक्ष (SNCU)'],
    'Orthopedics': ['Orthopaedics', 'अस्थि रोग', 'अस्थिरोग'],
    'Blood Bank': ['Blood bank', 'ब्लड बैंक', 'रक्तपेढी'],
    'CT Scan': ['CT scan', 'सीटी स्कैन', 'सीटी स्कॅन'],
    'Dialysis': ['Dialysis', 'डायलिसिस', 'डायलिसिस'],
    '24x7 Emergency': ['24-hour emergency services', '24 घंटे आपातकालीन सेवा', '24 तास आपत्कालीन सेवा'],
    'First Referral Unit (FRU)': ['First Referral Unit (FRU)', 'प्रथम रेफरल इकाई (FRU)', 'प्रथम संदर्भ केंद्र (FRU)'],
    'Emergency Obstetric Care (CEmONC)': ['Emergency obstetric care, including caesarean section', 'आपातकालीन प्रसूति सेवा, सिज़ेरियन सहित', 'आपत्कालीन प्रसूती सेवा, सिझेरियनसह'],
    'Blood Storage Unit': ['Blood storage unit', 'रक्त भंडारण इकाई', 'रक्त साठवण केंद्र'],
    'Newborn Stabilization Unit (NBSU)': ['Newborn stabilisation unit', 'नवजात स्थिरीकरण इकाई', 'नवजात स्थिरीकरण कक्ष'],
    '24x7 Delivery Care (BEmONC)': ['24-hour delivery services', '24 घंटे प्रसव सेवा', '24 तास प्रसूती सेवा'],
    'Basic Emergency Care': ['Basic emergency care', 'प्राथमिक आपातकालीन सेवा', 'प्राथमिक आपत्कालीन सेवा'],
    'Routine Diagnostics': ['Laboratory tests', 'प्रयोगशाला जाँच', 'प्रयोगशाळा तपासण्या'],
    'Immunization': ['Vaccination', 'टीकाकरण', 'लसीकरण'],
    'Inpatient Care': ['Inpatient care', 'भर्ती सेवा', 'आंतररुग्ण सेवा'],
    'Teleconsultation Link': ['Teleconsultation', 'टेलीपरामर्श', 'टेलिकन्सल्टेशन'],
    'Assisted Teleconsultation': ['Assisted teleconsultation', 'सहायता सहित टेलीपरामर्श', 'सहाय्यासह टेलिकन्सल्टेशन'],
    'OPD Registration': ['OPD', 'ओपीडी', 'ओपीडी'],
    'OPD': ['OPD', 'ओपीडी', 'ओपीडी'],
    'Normal Deliveries': ['Normal delivery', 'सामान्य प्रसव', 'सामान्य प्रसूती'],
    'Antenatal & Postnatal Care': ['Antenatal and postnatal care', 'प्रसवपूर्व व प्रसवोत्तर देखभाल', 'प्रसूतिपूर्व व प्रसूतिपश्चात सेवा'],
    'Sickle Cell Screening': ['Sickle cell screening', 'सिकल सेल जाँच', 'सिकल सेल तपासणी'],
    'Malaria & TB Diagnostics': ['Malaria and TB tests', 'मलेरिया व टीबी जाँच', 'मलेरिया व क्षयरोग तपासणी'],
    'Maternal Health': ['Maternal health services', 'मातृ स्वास्थ्य सेवा', 'माता आरोग्य सेवा'],
    'Vector Borne Disease Control': ['Vector-borne disease control', 'वेक्टर जनित रोग नियंत्रण', 'कीटकजन्य रोग नियंत्रण'],
    'Childhood Immunization': ['Child vaccination', 'बच्चों का टीकाकरण', 'बालकांचे लसीकरण'],
    'First Contact Care': ['Primary medical care', 'प्राथमिक चिकित्सा सेवा', 'प्राथमिक वैद्यकीय सेवा'],
    'NCD Screening (BP/Sugar)': ['NCD screening (BP, diabetes)', 'NCD जाँच (बीपी, मधुमेह)', 'NCD तपासणी (बीपी, मधुमेह)'],
    'ANC Check-up': ['Antenatal check-up (ANC)', 'प्रसवपूर्व जाँच (ANC)', 'प्रसूतिपूर्व तपासणी (ANC)'],
    'Immunization Day': ['Vaccination day', 'टीकाकरण दिवस', 'लसीकरण दिवस'],
    'ASHA Field Kit': ['ASHA home visits', 'आशा द्वारा गृह भेंट', 'आशा सेविकांची गृहभेट'],
    'Basic Triage': ['Basic triage', 'प्रारंभिक ट्राइएज', 'प्राथमिक ट्राइएज'],
    'Maternal Follow-up': ['Antenatal follow-up', 'प्रसवपूर्व फ़ॉलो-अप', 'प्रसूतिपूर्व पाठपुरावा'],
    'Child Malnutrition Screening': ['Child malnutrition screening', 'बाल कुपोषण जाँच', 'बालकांची कुपोषण तपासणी'],
};

export function serviceName(service: string, language: Language): string {
    const words = NAMES[service.trim()];
    if (!words) return service;
    return language === 'hi' ? words[1] : language === 'mr' ? words[2] : words[0];
}
