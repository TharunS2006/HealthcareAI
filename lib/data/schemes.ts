/**
 * Government health schemes a patient in the district can use, for the home
 * page. Each benefit is as the Press Information Bureau or the scheme's own
 * site states it:
 *   JSSK             pib.gov.in PRID 1843841
 *   PMSMA            pmsma.mohfw.gov.in/about-scheme
 *   Immunisation     pib.gov.in PRID 2140343
 *   Ni-kshay Poshan  pib.gov.in PRID 2062928
 *   PM-JAY           pib.gov.in PRID 2241085
 *   NCD screening    pib.gov.in PRID 2104884
 */

import type { Language } from '@/stores/languageStore';

type Words = Record<Language, string>;

export interface Scheme {
    name: Words;
    beneficiaries: Words;
    benefits: Words;
}

export const SCHEMES: readonly Scheme[] = [
    {
        name: { en: 'Janani Shishu Suraksha Karyakram (JSSK)', hi: 'जननी शिशु सुरक्षा कार्यक्रम (JSSK)', mr: 'जननी शिशु सुरक्षा कार्यक्रम (JSSK)' },
        beneficiaries: { en: 'Pregnant women; sick infants up to 1 year', hi: 'गर्भवती महिलाएँ; 1 वर्ष तक के बीमार शिशु', mr: 'गरोदर महिला; 1 वर्षापर्यंतची आजारी अर्भके' },
        benefits: { en: 'Free delivery including caesarean section, medicines, tests, diet, blood and transport', hi: 'सिज़ेरियन सहित नि:शुल्क प्रसव, दवाएँ, जाँच, आहार, रक्त और परिवहन', mr: 'सिझेरियनसह मोफत प्रसूती, औषधे, तपासण्या, आहार, रक्त व वाहतूक' },
    },
    {
        name: { en: 'Pradhan Mantri Surakshit Matritva Abhiyan (PMSMA)', hi: 'प्रधानमंत्री सुरक्षित मातृत्व अभियान (PMSMA)', mr: 'प्रधानमंत्री सुरक्षित मातृत्व अभियान (PMSMA)' },
        beneficiaries: { en: 'Pregnant women, second and third trimester', hi: 'गर्भवती महिलाएँ, दूसरी व तीसरी तिमाही', mr: 'गरोदर महिला, दुसरी व तिसरी तिमाही' },
        benefits: { en: 'Free antenatal check-up on the 9th of every month', hi: 'हर माह की 9 तारीख को नि:शुल्क प्रसवपूर्व जाँच', mr: 'दर महिन्याच्या 9 तारखेला मोफत प्रसूतिपूर्व तपासणी' },
    },
    {
        name: { en: 'Universal Immunisation Programme', hi: 'सार्वभौमिक टीकाकरण कार्यक्रम', mr: 'सार्वत्रिक लसीकरण कार्यक्रम' },
        beneficiaries: { en: 'Pregnant women, infants and children', hi: 'गर्भवती महिलाएँ, शिशु और बच्चे', mr: 'गरोदर महिला, अर्भके व बालके' },
        benefits: { en: 'Free vaccination against 12 diseases', hi: '12 बीमारियों के नि:शुल्क टीके', mr: '12 आजारांच्या मोफत लसी' },
    },
    {
        name: { en: 'Ni-kshay Poshan Yojana', hi: 'नि-क्षय पोषण योजना', mr: 'नि-क्षय पोषण योजना' },
        beneficiaries: { en: 'TB patients under treatment', hi: 'उपचाराधीन टीबी मरीज़', mr: 'उपचार सुरू असलेले क्षयरुग्ण' },
        benefits: { en: '₹1,000 a month for nutrition until treatment ends', hi: 'उपचार पूरा होने तक पोषण के लिए ₹1,000 प्रति माह', mr: 'उपचार पूर्ण होईपर्यंत पोषणासाठी दरमहा ₹1,000' },
    },
    {
        name: { en: 'Ayushman Bharat PM-JAY', hi: 'आयुष्मान भारत PM-JAY', mr: 'आयुष्मान भारत PM-JAY' },
        beneficiaries: { en: 'Eligible families; all citizens aged 70 and above', hi: 'पात्र परिवार; 70 वर्ष व अधिक आयु के सभी नागरिक', mr: 'पात्र कुटुंबे; 70 वर्षे व त्यावरील सर्व नागरिक' },
        benefits: { en: 'Hospital treatment up to ₹5 lakh per family per year', hi: 'प्रति परिवार प्रति वर्ष ₹5 लाख तक अस्पताल में उपचार', mr: 'प्रति कुटुंब प्रति वर्ष ₹5 लाखांपर्यंत रुग्णालयीन उपचार' },
    },
    {
        name: { en: 'Screening for non-communicable diseases', hi: 'गैर-संचारी रोगों (NCD) की जाँच', mr: 'असंसर्गजन्य आजार (NCD) तपासणी' },
        beneficiaries: { en: 'Persons aged 30 and above', hi: '30 वर्ष व अधिक आयु के व्यक्ति', mr: '30 वर्षे व त्यावरील व्यक्ती' },
        benefits: { en: 'Check for hypertension, diabetes and common cancers', hi: 'उच्च रक्तचाप, मधुमेह और सामान्य कैंसर की जाँच', mr: 'उच्च रक्तदाब, मधुमेह व सामान्य कर्करोगांची तपासणी' },
    },
];
