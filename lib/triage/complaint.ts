/**
 * What the app does not understand in a complaint.
 *
 * The danger signs (./dangerSigns.ts) are found by the words people use for
 * them, and no list of words is complete: a complaint nobody foresaw matched
 * nothing, and with normal readings the patient was rated routine. So the
 * question is asked the other way round here. A complaint is taken as everyday
 * only if every part of it is accounted for: an ordinary symptom, an ordinary
 * errand ("BP check"), or a danger sign that triage has already found or seen
 * denied. The first part that is none of these is given back as it was
 * written, and triage then rates the patient at least YELLOW
 * (COMPLAINT_NOT_RECOGNISED in ./model.ts).
 *
 * Asking about a harmless complaint costs a minute, so the lists are short on
 * purpose and err that way. They need a clinician's and a native speaker's
 * review with the danger signs (lib/translationReview.ts) before real use.
 *
 * scripts/verify-danger-signs.mts checks this file.
 */

import { dangerSignIn, type Cohort } from './dangerSigns';
import { CLAUSE_BREAK, compile, matchAt, wordsOf, type Pattern } from './textMatch';

/** "Cough and cannot see": each side has to be understood by itself. */
const AND_BREAK = /\s+(?:and|with|also|plus|aur|ani|tasech|और|तथा|एवं|व|आणि|तसेच|सह)\s+/iu;

/** A dictated complaint has no commas, so an ordinary symptom answers for one word beside it that nobody here knows, and no more. */
const MOST_UNKNOWN = 1;

/** Ordinary symptoms. */
const SYMPTOMS = [
    // Fever, cough and cold
    'fever', 'feverish', 'cough*', 'common cold', 'cold cough', 'runny nose', 'blocked nose', 'sneez*', 'sore throat', 'throat pain', 'phlegm', 'chills',
    'bukhar', 'bukhaar', 'khansi', 'khasi', 'khaansi', 'sardi', 'jukam', 'zukam', 'zukaam', 'taap', 'khokla', 'ghasa dukh*',
    'बुखार*', 'खांसी*', 'जुकाम*', 'सर्दी*', 'गले में दर्द*', 'गले में खराश*', 'गला खराब*', 'गला दर्द*', 'नाक बह*', 'छींक*',
    'ताप', 'तापा*', 'खोकला*', 'खोकल्या*', 'घसा दुख*', 'घसा खवखव*', 'घशात खवखव*', 'नाक वाह*', 'नाक गळ*', 'शिंका*', 'थंडी ताप', 'पडसे*', 'कफ',
    // Aches
    'headache*', 'head ache*', 'body ache*', 'bodyache*', 'body pain*', 'joint pain*', 'pain in joint*', 'knee pain*', 'pain in knee*', 'pain in both knees', 'back pain*', 'backache*', 'back ache*', 'pain in back',
    'leg pain*', 'pain in leg*', 'pain in both legs', 'hand pain*', 'pain in hand*', 'shoulder pain*', 'pain in shoulder*', 'heel pain*', 'foot pain*', 'muscle pain*', 'neck pain*', 'leg cramp*', 'arthritis',
    'sir dard', 'sar dard', 'sirdard', 'badan dard', 'kamar dard', 'ghutne me dard', 'pair dard', 'doke dukh*', 'dokedukhi', 'ang dukh*', 'angdukhi', 'kambar dukh*', 'gudghe dukh*', 'pay dukh*',
    'सिरदर्द*', 'सिर दर्द*', 'सिर में दर्द*', 'बदन दर्द*', 'बदन में दर्द*', 'शरीर में दर्द*', 'जोड़ों में दर्द*', 'जोड़ों का दर्द*', 'कमर दर्द*', 'कमर में दर्द*', 'पीठ दर्द*', 'पीठ में दर्द*',
    'घुटने में दर्द*', 'घुटनों में दर्द*', 'पैर दर्द*', 'पैर में दर्द*', 'पैरों में दर्द*', 'हाथ में दर्द*', 'कंधे में दर्द*',
    'डोकेदुखी*', 'डोके दुख*', 'डोकं दुख*', 'अंगदुखी*', 'अंग दुख*', 'सांधेदुखी*', 'सांधे दुख*', 'कंबरदुखी*', 'कंबर दुख*', 'पाठदुखी*', 'पाठ दुख*', 'गुडघेदुखी*', 'गुडघे दुख*', 'गुडघा दुख*', 'पाय दुख*', 'हात दुख*', 'खांदा दुख*',
    // Stomach
    'stomach pain*', 'stomach ache*', 'stomachache*', 'abdominal pain*', 'pain in abdomen', 'tummy pain*', 'acidity', 'gas and acidity', 'gastric', 'indigestion', 'constipation', 'loose motion*', 'diarrh*', 'vomit*', 'nausea', 'worms', 'heart burn', 'heartburn',
    'pet dard', 'pet me dard', 'dast', 'ulti', 'kabz', 'pot dukh*', 'potdukhi', 'julab', 'pitta',
    'पेट दर्द*', 'पेटदर्द*', 'पेट में दर्द*', 'दस्त*', 'उल्टी*', 'उलटी*', 'कब्ज*', 'एसिडिटी*', 'बदहजमी*', 'अपच*', 'पेट में गैस*',
    'पोटदुखी*', 'पोट दुख*', 'पोटात दुख*', 'जुलाब*', 'उलट्या*', 'मळमळ*', 'पित्त*', 'आम्लपित्त*', 'ॲसिडिटी*', 'बद्धकोष्ठ*', 'जंत*',
    // Skin, eyes, ears, teeth
    'rash*', 'itch*', 'scabies', 'ringworm', 'pimple*', 'acne', 'boil', 'boils', 'minor cut', 'small cut', 'minor wound', 'red eye*', 'eye redness', 'eye itch*', 'conjunctivitis', 'watering eye*',
    'ear pain', 'earache', 'ear ache', 'toothache*', 'tooth ache*', 'tooth pain*', 'gum pain', 'mouth ulcer*', 'hair fall', 'dandruff',
    'khujli', 'khaj', 'daad', 'kan dukh*', 'dat dukh*', 'dant dard', 'daant dard',
    'खुजली*', 'दाद', 'फुंसी*', 'चकत्ते*', 'कान दर्द*', 'कान में दर्द*', 'दांत दर्द*', 'दांत में दर्द*', 'आंखें लाल', 'मुंह में छाले*', 'मुंह के छाले*',
    'खाज*', 'पुरळ*', 'गजकर्ण*', 'नायटा*', 'कान दुख*', 'दात दुख*', 'दाढ दुख*', 'डोळे आले*', 'डोळे लाल*', 'डोळ्यातून पाणी*', 'मुरूम*', 'तोंड आल*',
    // Urine and periods
    'burning urine', 'burning urination', 'burning micturition', 'white discharge', 'period pain*', 'irregular period*', 'period* irregular',
    'पेशाब में जलन*', 'सफेद पानी*', 'माहवारी*', 'लघवीला जळजळ*', 'लघवीला आग*', 'पांढरे पाणी*', 'मासिक पाळी*', 'पाळी अनियमित*',
    // Tiredness
    'tired*', 'fatigue', 'general weakness', 'generalised weakness', 'generalized weakness', 'feeling weak', 'sleepless*', 'thakan', 'kamjori', 'thakwa',
    'थकान*', 'थकावट*', 'कमजोरी*', 'थकवा*', 'अशक्तपणा*', 'नींद नहीं', 'झोप येत नाही', 'भूख नहीं', 'भूक लागत नाही',
    // Nothing the matter
    'no complaint*', 'no other complaint*', 'no problem*', 'no symptom*', 'fit and well', 'fit and fine', 'takrar nahi',
    'कोई तकलीफ नहीं', 'कोई शिकायत नहीं', 'कोई परेशानी नहीं', 'काही त्रास नाही', 'काही तक्रार नाही', 'तक्रार नाही',
    // A blood pressure that was measured is judged by its number
    'high bp', 'bp high', 'high blood pressure', 'blood pressure high', 'hypertension',
    'light bleeding', 'bleeding stopped', 'bleeding has stopped',
].map(compile);

/**
 * Words that take a complaint off the everyday list, whatever stands beside
 * them: how bad or how sudden it is, something the patient can no longer do,
 * or blood.
 */
const ALARMING = [
    'severe*', 'intense', 'unbearable', 'excruciating', 'worst', 'worsening', 'sudden*', 'cannot', 'cant', 'unable', 'not able', 'bloody', 'blood', 'bleed*',
    'achanak', 'tez', 'khoon', 'khun',
    'अचानक*', 'असहनीय*', 'बर्दाश्त*', 'तेज', 'भयंकर*', 'खून*', 'नहीं पा*', 'नहीं हो पा*',
    'असह्य*', 'तीव्र*', 'एकदम', 'जोरात', 'भयानक*', 'शकत नाही', 'शकत नाहीत', 'येत नाही', 'रक्त', 'रक्ता*', 'रक्तस्त्राव*',
].map(compile);

/**
 * Errands, and words that say when, where, how long or who, and nothing about
 * how the patient is. A part made of these alone is everyday; beside a word
 * nobody here knows they account for nothing ("fell in well", "sugar low").
 */
const PLAIN = [
    // Errands
    'check', 'check up', 'checkup', 'checking', 'checked', 'routine', 'regular', 'follow up', 'followup', 'review', 'visit', 'screening', 'test', 'tests', 'testing', 'report', 'reports', 'certificate', 'medical', 'registration', 'counselling', 'advice', 'opd',
    'anc', 'antenatal', 'pnc', 'postnatal', 'post natal', 'vaccin*', 'immunis*', 'immuniz*', 'injection', 'tetanus', 'gas', 'dressing', 'medicine', 'medicines', 'medication', 'tablet', 'tablets', 'refill', 'iron', 'calcium', 'folic', 'finished', 'over',
    'bp', 'blood pressure', 'sugar', 'blood sugar', 'blood test', 'diabetes', 'diabetic', 'thyroid', 'family', 'planning', 'contracepti*', 'copper t', 'dental',
    'spo2', 'oxygen level', 'pulse', 'temperature', 'weight', 'respiratory rate',
    'jaanch', 'janch', 'tapasni', 'tika', 'tikakaran', 'dawa', 'dava', 'goli', 'aushadh', 'ke liye', 'sathi',
    'जांच*', 'चेक', 'चेकअप*', 'टीका*', 'टीके*', 'दवा', 'दवाई*', 'दवाइ*', 'दवाएं', 'गोली', 'गोलियां', 'बीपी', 'रक्तचाप*', 'शुगर*', 'मधुमेह*', 'पट्टी*', 'रिपोर्ट*', 'खून की जांच', 'गर्भनिरोधक*', 'लेने', 'कराने', 'करने', 'करवाने', 'लगवाने', 'लिए', 'खत्म', 'नियमित', 'इंजेक्शन*',
    'टिटॅनस*', 'तपासणी*', 'तपासण्या*', 'तपासायचे', 'तपासायला', 'लस', 'लसीकरण*', 'औषध', 'औषधे', 'औषधं', 'औषधासाठी', 'गोळी', 'गोळ्या', 'बीपीची', 'बीपीच्या', 'रक्तदाब*', 'साखर*', 'ड्रेसिंग*', 'रक्त तपासणी*', 'वजन*', 'घ्यायला', 'घेण्यासाठी', 'संपले', 'संपली', 'संपल्या', 'साठी',
    // Pregnancy, with nothing wrong said
    'pregnant', 'pregnancy', 'delivery', 'delivered', 'postpartum', 'गर्भवती', 'गर्भावस्था*', 'गरोदर*', 'प्रसव', 'प्रसूती*', 'डिलीवरी', 'बाळंतीण',
    // Well
    'healthy', 'fit', 'well', 'fine', 'normal', 'stable', 'better', 'ok', 'okay', 'otherwise', 'physically', 'alert', 'ठीक', 'स्वस्थ', 'सामान्य', 'बरा', 'बरी', 'बरे', 'निरोगी', 'theek', 'thik',
    // When, where, how long, who
    'a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'since', 'by', 'off', 'is', 'was', 'are', 'has', 'have', 'had', 'having', 'after', 'before', 'when', 'while', 'came', 'come', 'comes', 'gets', 'got', 'needs', 'need', 'wants', 'want', 'feels', 'feeling', 'gone', 'here',
    'he', 'she', 'his', 'her', 'patient', 'complaint', 'complains', 'complaining', 'male', 'female', 'man', 'woman', 'boy', 'girl', 'child', 'baby', 'mother', 'old', 'age', 'aged',
    'last', 'past', 'about', 'around', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'ten', 'few', 'day', 'days', 'week', 'weeks', 'month', 'months', 'monthly', 'weekly', 'daily', 'year', 'years', 'hour', 'hours', 'time', 'times', 'ago', 'back',
    'yesterday', 'today', 'tomorrow', 'morning', 'evening', 'afternoon', 'night', 'now', 'again', 'sometimes', 'mild', 'slight', 'little', 'some', 'both', 'left', 'right', 'eating', 'food', 'walking', 'work', 'working',
    'arm', 'arms', 'hand', 'hands', 'leg', 'legs', 'knee', 'knees', 'ankle', 'ankles', 'foot', 'feet', 'shoulder', 'shoulders', 'cold', 'kg', 'mg', 'percent',
    'se', 'hai', 'ho', 'din', 'dino', 'kal', 'aaj', 'raat', 'ahe', 'aahe', 'divas', 'divsapasun', 'don', 'teen',
    'से', 'को', 'का', 'की', 'के', 'में', 'है', 'हैं', 'हो', 'रहा', 'रही', 'रहे', 'लग', 'बाद', 'एक', 'दो', 'तीन', 'चार', 'पांच', 'दिन', 'दिनों', 'हफ्ते', 'हफ्तों', 'सप्ताह', 'महीने', 'महीनों', 'साल', 'कल', 'आज', 'रात', 'सुबह', 'शाम', 'थोड़ा', 'थोड़ी', 'हल्का', 'हल्की', 'मरीज', 'महिला', 'बच्चा', 'बच्चे', 'आए', 'आई', 'आया',
    'आहे', 'आहेत', 'होत', 'होतो', 'होते', 'आला', 'आली', 'आले', 'आलो', 'दोन', 'पाच', 'दिवस', 'दिवसांपासून', 'दिवसापासून', 'आठवडे', 'आठवडा', 'आठवड्यापासून', 'महिने', 'महिन्यापासून', 'वर्षे', 'काल', 'कालपासून', 'आजपासून', 'सकाळी', 'सकाळपासून', 'रात्री', 'रात्रीपासून', 'थोडा', 'थोडी', 'थोडे', 'रुग्ण', 'बाळ', 'बालक', 'बाळाला', 'अंगावर',
].map(compile);
const isNumber = (word: string) => /^[\d०-९]+(?:st|nd|rd|th|%|°?f|kg|mg|d|w)?$/u.test(word);

/** Which words the phrases cover. */
function covered(words: string[], phrases: Pattern[]): Set<number> {
    const at = new Set<number>();
    words.forEach((_, i) => {
        for (const phrase of phrases) if (matchAt(words, i, phrase)) phrase.tokens.forEach((__, k) => at.add(i + k));
    });
    return at;
}

function understood(piece: string, cohort: Cohort): boolean {
    const words = wordsOf(piece);
    if (dangerSignIn(words, cohort)) return true;
    const plain = covered(words, PLAIN);
    const symptoms = covered(words, SYMPTOMS);
    const unknown = words.filter((word, i) => !plain.has(i) && !symptoms.has(i) && !isNumber(word)).length;
    if (unknown === 0) return true;
    if (symptoms.size === 0 || unknown > MOST_UNKNOWN) return false;
    return [...covered(words, ALARMING)].every(i => symptoms.has(i));
}

/**
 * The first part of the complaint that is not accounted for, as it was
 * written; null when there is none.
 */
export function unrecognisedComplaint(text: string | undefined, cohort: Cohort): string | null {
    for (const clause of (text ?? '').normalize('NFC').split(CLAUSE_BREAK)) {
        // A sign can run across the "with" ("fever with neck stiffness").
        if (dangerSignIn(wordsOf(clause), cohort) === 'REPORTED') continue;
        const part = clause.split(AND_BREAK).find(piece => !understood(piece, cohort));
        if (part !== undefined) return part.trim();
    }
    return null;
}
