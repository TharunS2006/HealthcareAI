/**
 * Why a patient got their colour, and what to do about it, in the reader's
 * language. lib/triage/model.ts decides and lists its findings as flags; this
 * puts each flag beside the reading it came from. The English text is also
 * what the model stores as `reasoning` and `recommendedAction`.
 */

import { unrecognisedComplaint } from '@/lib/triage/complaint';
import { assessDangerSigns, cohortOf, dangerSign, type DangerSignId } from '@/lib/triage/dangerSigns';
import { missingReadings, vitalLimits, type CoreReading } from '@/lib/triage/readings';
import type { Language } from '@/stores/languageStore';
import type { TriageStatus, Vitals } from '@/types/patient';

const speak = (language: Language) => (en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);

/** A reading by name, for a sentence that says which ones are missing. */
export function readingName(reading: CoreReading, language: Language = 'en'): string {
    const say = speak(language);
    switch (reading) {
        case 'spo2': return 'SpO2';
        case 'pulse': return say('pulse', 'नाड़ी', 'नाडी');
        case 'respiratoryRate': return say('respiratory rate', 'श्वसन दर', 'श्वसन दर');
        case 'bloodPressure': return say('blood pressure', 'रक्तचाप', 'रक्तदाब');
    }
}

/** One line per finding: "BP 168/112, very high". */
export function triageReasons(vitals: Vitals, flags: readonly string[], language: Language = 'en'): string[] {
    const say = speak(language);
    const { band } = vitalLimits(vitals);
    const child = band === 'UNDER_FIVE';
    const years = vitals.ageYears;
    const bp = `${say('BP', 'बीपी', 'बीपी')} ${vitals.bloodPressure?.systolic ?? 120}/${vitals.bloodPressure?.diastolic ?? 80}`;
    const pulse = say(`Pulse ${vitals.heartRate}`, `नाड़ी ${vitals.heartRate}`, `नाडी ${vitals.heartRate}`);
    const breathing = say(`Respiratory rate ${vitals.respiratoryRate} per minute`, `श्वसन दर ${vitals.respiratoryRate} प्रति मिनट`, `श्वसन दर ${vitals.respiratoryRate} प्रति मिनिट`);
    const sugar = say(`Blood sugar ${vitals.bloodGlucose}`, `शुगर ${vitals.bloodGlucose}`, `साखर ${vitals.bloodGlucose}`);
    /** Everyone under 18 is judged against limits for their age. */
    const forAge = band === 'ADULT' ? ''
        : child ? say(' for this age', ' (इस उम्र के लिए)', ' (या वयासाठी)')
        : say(` for age ${years} years`, ` (${years} वर्ष की आयु के लिए)`, ` (${years} वर्षे वयासाठी)`);
    const cohort = cohortOf(vitals, child);
    const reported = new Map(assessDangerSigns({ ...cohort, ticked: vitals.dangerSigns, text: vitals.injuryType }).map(d => [d.id, d]));

    const line = (flag: string): string => {
        switch (flag) {
            case 'SPO2_CRITICAL': return say(`SpO2 ${vitals.spo2}%, very low`, `SpO2 ${vitals.spo2}%, बहुत कम`, `SpO2 ${vitals.spo2}%, खूप कमी`);
            case 'SPO2_LOW': return say(`SpO2 ${vitals.spo2}%, low`, `SpO2 ${vitals.spo2}%, कम`, `SpO2 ${vitals.spo2}%, कमी`);
            case 'TACHYCARDIA_SEVERE': return `${pulse}, ${say('very fast', 'बहुत तेज़', 'खूप जलद')}${forAge}`;
            case 'TACHYCARDIA': return `${pulse}, ${say('fast', 'तेज़', 'जलद')}${forAge}`;
            case 'BRADYCARDIA_SEVERE': return `${pulse}, ${say('very slow', 'बहुत धीमी', 'खूप मंद')}${forAge}`;
            case 'HYPOTENSION_SHOCK': return `${bp}, ${say('very low', 'बहुत कम', 'खूप कमी')}${forAge}, ${say('possible shock', 'शॉक की आशंका', 'शॉकची शक्यता')}`;
            case 'HYPERTENSION_SEVERE': return `${bp}, ${say('very high', 'बहुत अधिक', 'खूप जास्त')}${forAge}`;
            case 'HYPERTENSION': return `${bp}, ${say('high', 'अधिक', 'जास्त')}${forAge}`;
            case 'RESP_RATE_CRITICAL': return `${breathing}, ${say('very fast', 'बहुत तेज़', 'खूप जलद')}${forAge}`;
            case 'RESP_RATE_HIGH': return `${breathing}, ${say('fast', 'तेज़', 'जलद')}${forAge}`;
            case 'RESP_RATE_LOW': return `${breathing}, ${say('critically low', 'ख़तरनाक रूप से कम', 'धोकादायक कमी')}`;
            case 'ASSESSMENT_INCOMPLETE': {
                const names = missingReadings(vitals).map(reading => readingName(reading, language)).join(', ');
                return say(
                    `Not measured: ${names}. Measure at the earliest; the patient is not routine until then`,
                    `मापा नहीं गया: ${names}। जल्द से जल्द मापें; तब तक मरीज़ को सामान्य न मानें`,
                    `मोजलेले नाही: ${names}. लवकरात लवकर मोजा; तोपर्यंत रुग्णाला सामान्य समजू नका`
                );
            }
            case 'HIGH_FEVER': return say(`Temperature ${vitals.temperature}°F, high fever`, `तापमान ${vitals.temperature}°F, तेज़ बुखार`, `तापमान ${vitals.temperature}°F, जास्त ताप`);
            case 'POSTPARTUM_FEVER': return say(`Temperature ${vitals.temperature}°F after delivery, possible infection`, `प्रसव के बाद तापमान ${vitals.temperature}°F, संक्रमण की आशंका`, `प्रसूतीनंतर तापमान ${vitals.temperature}°F, संसर्गाची शक्यता`);
            case 'COMPLAINT_NOT_RECOGNISED': {
                const part = unrecognisedComplaint(vitals.injuryType, cohort) ?? vitals.injuryType;
                return say(
                    `Not on the list of everyday complaints: “${part}”. Examine before the patient is treated as routine`,
                    `सामान्य शिकायतों की सूची में नहीं: “${part}”। मरीज़ को सामान्य मानने से पहले जाँच करें`,
                    `नेहमीच्या तक्रारींच्या यादीत नाही: “${part}”. रुग्णाला सामान्य समजण्यापूर्वी तपासणी करा`
                );
            }
            case 'HYPOGLYCEMIA_CRITICAL': return `${sugar}, ${say('very low, give glucose now', 'बहुत कम, अभी ग्लूकोज़ दें', 'खूप कमी, आत्ताच ग्लुकोज द्या')}`;
            case 'HYPERGLYCEMIA_CRITICAL': return `${sugar}, ${say('very high', 'बहुत अधिक', 'खूप जास्त')}`;
            case 'HYPERGLYCEMIA': return `${sugar}, ${say('high', 'अधिक', 'जास्त')}`;
            case 'HIGH_RISK_MATERNAL':
                if (cohort.postpartum) {
                    return (vitals.bloodPressure?.systolic ?? 0) >= 150 || (vitals.bloodPressure?.diastolic ?? 0) >= 95
                        ? say('High-risk mother after delivery, possible pre-eclampsia', 'प्रसव के बाद उच्च जोखिम माता, प्री-एक्लेम्पसिया की आशंका', 'प्रसूतीनंतर अतिजोखमीची माता, प्री-एक्लॅम्पसियाची शक्यता')
                        : say('High-risk mother after delivery', 'प्रसव के बाद उच्च जोखिम माता', 'प्रसूतीनंतर अतिजोखमीची माता');
                }
                return (vitals.bloodPressure?.systolic ?? 0) >= 150 || (vitals.bloodPressure?.diastolic ?? 0) >= 95
                    ? say('High-risk pregnancy, possible pre-eclampsia', 'उच्च जोखिम गर्भावस्था, प्री-एक्लेम्पसिया की आशंका', 'अतिजोखमीचे गरोदरपण, प्री-एक्लॅम्पसियाची शक्यता')
                    : say('High-risk pregnancy', 'उच्च जोखिम गर्भावस्था', 'अतिजोखमीचे गरोदरपण');
            case 'HIGH_RISK_PEDIATRIC': return say('High-risk child under five years', 'पाँच वर्ष से कम आयु का उच्च जोखिम बच्चा', 'पाच वर्षांखालील अतिजोखमीचे बालक');
            case 'CONSCIOUSNESS_CRITICAL':
                return vitals.consciousness === 'PAIN'
                    ? say('Responds only to pain', 'केवल दर्द पर प्रतिक्रिया', 'फक्त वेदनेला प्रतिसाद')
                    : say('Does not respond', 'कोई प्रतिक्रिया नहीं', 'प्रतिसाद नाही');
            case 'CONSCIOUSNESS_ALTERED': return say('Responds only to voice', 'केवल आवाज़ पर प्रतिक्रिया', 'फक्त आवाजाला प्रतिसाद');
            default: {
                const id = flag.replace(/^DANGER_/, '') as DangerSignId;
                const label = dangerSign(id)?.label[language];
                if (!label) return flag;
                const found = reported.get(id);
                return found?.source === 'text' && found.phrase
                    ? `${label}, ${say(`as stated: “${found.phrase}”`, `बताया गया: “${found.phrase}”`, `सांगितल्यानुसार: “${found.phrase}”`)}`
                    : label;
            }
        }
    };
    const lines = [...new Set(flags.map(line))];
    return lines.length > 0 ? lines : [say('All readings within the normal range', 'सभी माप सामान्य सीमा में', 'सर्व मोजमापे सामान्य मर्यादेत')];
}

/** What to do now: where to send the patient, and with what. */
export function triageAction(status: TriageStatus, flags: readonly string[], language: Language = 'en'): string {
    const say = speak(language);
    if (status === 'RED' && flags.includes('HIGH_RISK_MATERNAL')) {
        return say(
            'Call 102 for an ambulance now. Refer to a facility with emergency obstetric care (CEmONC): CHC or District Hospital. Obtain specialist advice by teleconsultation on stabilisation during transfer.',
            'एम्बुलेंस के लिए अभी 102 पर कॉल करें। आपातकालीन प्रसूति सेवा (CEmONC) वाले केंद्र को रेफर करें: CHC या जिला अस्पताल। रास्ते में स्थिति स्थिर रखने के लिए टेलीपरामर्श से विशेषज्ञ की सलाह लें।',
            'रुग्णवाहिकेसाठी आत्ताच 102 वर कॉल करा. आपत्कालीन प्रसूती सेवा (CEmONC) असलेल्या संस्थेकडे संदर्भित करा: CHC किंवा जिल्हा रुग्णालय. प्रवासात प्रकृती स्थिर ठेवण्यासाठी टेलिसल्ल्याने तज्ज्ञांचा सल्ला घ्या.'
        );
    }
    if (status === 'RED' && flags.includes('HIGH_RISK_PEDIATRIC')) {
        return say(
            'Call 108 for an ambulance now. Refer to a District Hospital with a newborn care unit (SNCU) or nutrition rehabilitation centre (NRC). Begin stabilisation of the child.',
            'एम्बुलेंस के लिए अभी 108 पर कॉल करें। नवजात देखभाल इकाई (SNCU) या पोषण पुनर्वास केंद्र (NRC) वाले जिला अस्पताल को रेफर करें। बच्चे की स्थिति स्थिर करना शुरू करें।',
            'रुग्णवाहिकेसाठी आत्ताच 108 वर कॉल करा. नवजात काळजी कक्ष (SNCU) किंवा पोषण पुनर्वसन केंद्र (NRC) असलेल्या जिल्हा रुग्णालयाकडे संदर्भित करा. बालकाची प्रकृती स्थिर करण्यास सुरुवात करा.'
        );
    }
    if (status === 'RED') {
        return say(
            'Call 108 for an ambulance now and stabilise the patient. Refer to the First Referral Unit: CHC or District Hospital.',
            'एम्बुलेंस के लिए अभी 108 पर कॉल करें और मरीज़ की स्थिति स्थिर करें। प्रथम रेफरल इकाई को रेफर करें: CHC या जिला अस्पताल।',
            'रुग्णवाहिकेसाठी आत्ताच 108 वर कॉल करा आणि रुग्णाची प्रकृती स्थिर करा. प्रथम संदर्भ केंद्राकडे संदर्भित करा: CHC किंवा जिल्हा रुग्णालय.'
        );
    }
    if (status === 'YELLOW') {
        return say(
            'Early consultation with the Medical Officer at the PHC or CHC. Laboratory tests. Follow-up within 48 hours.',
            'PHC या CHC के चिकित्सा अधिकारी से शीघ्र परामर्श। लैब जाँच। 48 घंटे के भीतर फ़ॉलो-अप।',
            'PHC किंवा CHC च्या वैद्यकीय अधिकाऱ्यांचा लवकर सल्ला. प्रयोगशाळा तपासण्या. 48 तासांच्या आत पाठपुरावा.'
        );
    }
    return say('Routine OPD consultation. Medicines from the PHC.', 'सामान्य ओपीडी परामर्श। PHC से दवाएँ।', 'नेहमीचा ओपीडी सल्ला. PHC मधून औषधे.');
}
