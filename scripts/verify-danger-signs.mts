/**
 * Danger signs — `npm run verify:danger-signs`
 *
 * A danger sign must reach triage however it is reported: ticked on the form,
 * or written or dictated in English, Hindi or Marathi. A plainly negated sign
 * ("no bleeding", "रक्तस्त्राव नाही") must not, and a negation that is not about
 * the sign ("bleeding not stopping") must not hide it.
 */
const { assessDangerSigns, dangerSignsFor, findDangerSignsInText, reportsRecentDelivery } = await import('../lib/triage/dangerSigns');
const { unrecognisedComplaint } = await import('../lib/triage/complaint');
const { triageReasons } = await import('../lib/triage/words');
const { classifyByRules, classifyTriage } = await import('../lib/triage/model');

const PREG = { pregnant: true, child: false };
const CHILD = { pregnant: false, child: true };
const ADULT = { pregnant: false, child: false };
const DELIVERED = { pregnant: false, child: false, postpartum: true };

const textCases: Array<[string, { pregnant: boolean; child: boolean }, string[]]> = [
    // Found, in each language
    ['vaginal bleeding since morning', PREG, ['PV_BLEEDING']],
    ['रक्तस्त्राव होत आहे, खूप डोकेदुखी', PREG, ['PV_BLEEDING', 'SEVERE_HEADACHE_BLURRED_VISION']],
    ['खून आ रहा है', PREG, ['PV_BLEEDING']],
    ['khoon aa raha hai', PREG, ['PV_BLEEDING']],
    ['had a fit (convulsion) at home an hour ago', PREG, ['CONVULSION']],
    ['रात को झटके आए', ADULT, ['CONVULSION']],
    ['आकडी आली', CHILD, ['CONVULSION']],
    ['बाळाची हालचाल कमी झाली आहे', PREG, ['REDUCED_FETAL_MOVEMENT']],
    ['baby not moving since yesterday', PREG, ['REDUCED_FETAL_MOVEMENT']],
    ['पाणी जात आहे', PREG, ['LEAKING_FLUID']],
    ['सांस फूल रही है', PREG, ['BREATHLESSNESS']],
    ['चेहरे पर सूजन', PREG, ['FACE_HAND_SWELLING']],
    ['बच्चा दूध नहीं पी रहा', CHILD, ['UNABLE_TO_DRINK']],
    ['पसली चल रही है', CHILD, ['CHEST_INDRAWING']],
    ['vomits everything, very lethargic', CHILD, ['VOMITS_EVERYTHING', 'LETHARGIC']],
    ['child fitting since 10 minutes', CHILD, ['CONVULSION']],
    // A negation that is not about the sign leaves it standing
    ['bleeding not stopping', PREG, ['PV_BLEEDING', 'SEVERE_BLEEDING']],
    ['खून बंद नहीं हो रहा', PREG, ['PV_BLEEDING', 'SEVERE_BLEEDING']],
    ['no relief, bleeding continues', PREG, ['PV_BLEEDING']],
    // Hindi puts the negator before the verb: the bleeding is not stopping, the headache not going.
    ['खून नहीं रुक रहा', PREG, ['PV_BLEEDING', 'SEVERE_BLEEDING']],
    ['khoon nahi ruk raha', PREG, ['PV_BLEEDING', 'SEVERE_BLEEDING']],
    ['sir dard nahi ja raha', PREG, ['SEVERE_HEADACHE_BLURRED_VISION']],
    // Plainly negated
    ['no headache, no bleeding, came for routine ANC', PREG, []],
    ['denies headache or blurred vision', PREG, []],
    ['रक्तस्त्राव नाही, डोकेदुखी नाही', PREG, []],
    ['रक्तस्त्राव होत नाही', PREG, []],
    ['खून नहीं है', PREG, []],
    ['no h/o fits', ADULT, []],
    ['खून नहीं आया', PREG, []],
    ['khoon nahi aaya', PREG, []],
    ['रक्तस्त्राव नाही आणि डोकेदुखी नाही', PREG, []],
    // Means something else
    ['खून की कमी है', PREG, []],
    ['physically fit, routine check-up', ADULT, []],
    ['came for BP check, otherwise fit', ADULT, []],
    ['fit and well', ADULT, []],
    ['she is fit now', ADULT, []],
    // Pregnancy signs are not read for a man with a headache
    ['severe headache', ADULT, []],
    // Any patient: the emergencies an adult walks in with
    ['chest pain radiating to left arm', ADULT, ['CHEST_PAIN']],
    ['सीने में दर्द है', ADULT, ['CHEST_PAIN']],
    ['छातीत दुखत आहे', ADULT, ['CHEST_PAIN']],
    ['no chest pain', ADULT, []],
    ['sudden slurred speech and weakness of one side', ADULT, ['STROKE_SIGNS']],
    ['heat stroke, working in the field', ADULT, []],
    ['vomiting blood twice today', ADULT, ['SEVERE_BLEEDING']],
    ['snake bite on left foot', ADULT, ['SNAKEBITE_POISONING']],
    ['साप चावला', ADULT, ['SNAKEBITE_POISONING']],
    ['food poisoning, loose motions', ADULT, []],
    ['consumed pesticide, suicide attempt', ADULT, ['SELF_HARM', 'SNAKEBITE_POISONING']],
    ['fever with neck stiffness', ADULT, ['NECK_STIFFNESS']],
    ['breathlessness on walking', ADULT, ['BREATHLESSNESS']],
    ['सांस फूल रही है', ADULT, ['BREATHLESSNESS']],
    // A pregnant woman's plain "bleeding" stays the pregnancy sign alone
    ['bleeding since morning', PREG, ['PV_BLEEDING']],
    ['minor cut, bleeding stopped', ADULT, []],

    // The same emergency, in the words people use for it in each language
    ['excessive bleeding since morning', ADULT, ['SEVERE_BLEEDING']],
    ['a lot of blood loss', ADULT, ['SEVERE_BLEEDING']],
    ['ज्यादा खून बह रहा है', ADULT, ['SEVERE_BLEEDING']],
    ['भारी रक्तस्राव', ADULT, ['SEVERE_BLEEDING']],
    ['जास्त रक्तस्त्राव होत आहे', ADULT, ['SEVERE_BLEEDING']],
    ['खूप रक्तस्राव', ADULT, ['SEVERE_BLEEDING']],
    ['khup raktasrav hot ahe', ADULT, ['SEVERE_BLEEDING']],
    ['ज्यादा खून की कमी', ADULT, []],
    ['cough with blood', ADULT, ['SEVERE_BLEEDING']],
    ['not able to breathe', ADULT, ['BREATHLESSNESS']],
    ['श्वास घेता येत नाही', ADULT, ['BREATHLESSNESS']],
    ['श्वास घ्यायला त्रास होतो', ADULT, ['BREATHLESSNESS']],
    ['सांस लेने में परेशानी', ADULT, ['BREATHLESSNESS']],
    ['श्वास घेण्यास त्रास नाही', ADULT, []],
    ['कीटकनाशक प्यायले', ADULT, ['SNAKEBITE_POISONING']],
    ['विषारी औषध घेतले', ADULT, ['SNAKEBITE_POISONING']],
    ['fainted and not waking up', ADULT, ['UNCONSCIOUS']],
    ['lost consciousness at home', ADULT, ['UNCONSCIOUS']],
    ['शुद्ध हरपली', ADULT, ['UNCONSCIOUS']],
    ['गळफास घेतला', ADULT, ['SELF_HARM']],
    ['नाग चावला', ADULT, ['SNAKEBITE_POISONING']],
    ['फिनाइल पी लिया', ADULT, ['SNAKEBITE_POISONING']],
    ['गोळ्या जास्त खाल्ल्या', ADULT, ['SNAKEBITE_POISONING']],
    ['heart attack', ADULT, ['CHEST_PAIN']],
    ['छातीत खूप दुखतंय', ADULT, ['CHEST_PAIN']],
    ['छाती में भारीपन', ADULT, ['CHEST_PAIN']],
    ["he can't breathe", ADULT, ['BREATHLESSNESS']],
    ['she bled heavily', ADULT, ['SEVERE_BLEEDING']],
    ['stove burst, burns all over', ADULT, ['BURNS']],
    ['tractor overturned on him', ADULT, ['SERIOUS_INJURY']],
    ['वीज पडली', ADULT, ['SERIOUS_INJURY']],

    // Injuries and burns
    ['Road accident, head injury', ADULT, ['SERIOUS_INJURY']],
    ['Fell from tree, cannot move legs', ADULT, ['SERIOUS_INJURY']],
    ['सड़क दुर्घटना, सिर में चोट', ADULT, ['SERIOUS_INJURY']],
    ['पेड़ से गिर गया', ADULT, ['SERIOUS_INJURY']],
    ['अपघात झाला, डोक्याला मार लागला', ADULT, ['SERIOUS_INJURY']],
    ['झाडावरून पडला', ADULT, ['SERIOUS_INJURY']],
    ['electric shock while working', ADULT, ['SERIOUS_INJURY']],
    ['no head injury', ADULT, []],
    ['पानी गिर गया', ADULT, []],
    ['आजारी पडला', ADULT, []],
    ['Burns on face and chest', ADULT, ['BURNS']],
    ['आग से जल गया', ADULT, ['BURNS']],
    ['चेहरा भाजला', ADULT, ['BURNS']],
    ['उकळत्या पाण्याने भाजले', CHILD, ['BURNS']],
    ['burning urine for two days', ADULT, []],
    ['heart burn after food', ADULT, []],

    // After a delivery
    ['bleeding since the delivery', DELIVERED, ['POSTPARTUM_BLEEDING']],
    ['रक्तस्त्राव होत आहे', DELIVERED, ['POSTPARTUM_BLEEDING']],
    ['light bleeding only', DELIVERED, []],
    ['fever and foul smelling discharge', DELIVERED, ['POSTPARTUM_INFECTION']],
    ['ताप आणि दुर्गंधीयुक्त स्राव', DELIVERED, ['POSTPARTUM_INFECTION']],
    ['severe headache', DELIVERED, ['SEVERE_HEADACHE_BLURRED_VISION']],
    ['fever 3 days', ADULT, []],
    ['baby not moving', DELIVERED, []],
];

let pass = 0;
const failures: string[] = [];
for (const [text, cohort, expected] of textCases) {
    const got = findDangerSignsInText(text, cohort).map(f => f.id).sort();
    const want = [...expected].sort();
    if (JSON.stringify(got) === JSON.stringify(want)) pass++;
    else failures.push(`"${text}": expected [${want}] got [${got}]`);
}

// Abdominal pain: severe only when said to be severe; caution otherwise.
const mild = findDangerSignsInText('pain in abdomen', PREG)[0];
const severe = findDangerSignsInText('पोटात खूप दुखत आहे', PREG)[0];
if (mild?.level === 'caution' && severe?.level === 'critical') pass++;
else failures.push(`abdominal pain levels: mild=${mild?.level} severe=${severe?.level}`);

const extra: string[] = [];
let extraRun = 0;
function check(label: string, ok: boolean, detail = ''): void {
    extraRun += 1;
    if (ok) pass++;
    else extra.push(`${label}${detail ? `: ${detail}` : ''}`);
}

// How bad an injury or a burn is comes from the words beside it; one that is
// not said to be serious still needs the Medical Officer. A tick means serious.
const levelOf = (text: string, cohort = ADULT) => findDangerSignsInText(text, cohort)[0]?.level;
check('a fall from a tree is critical', levelOf('झाडावरून पडला') === 'critical');
check('a head injury is critical', levelOf('सिर में चोट') === 'critical');
check('an injured finger is a caution', levelOf('finger injury') === 'caution', String(levelOf('finger injury')));
check('a burnt face is critical', levelOf('burns on face') === 'critical');
check('a small burn on a finger is a caution', levelOf('small burn on finger') === 'caution', String(levelOf('small burn on finger')));
check('a ticked burn is critical', assessDangerSigns({ ticked: ['BURNS'], text: '', ...ADULT })[0]?.level === 'critical');

// Which boxes the form shows.
const boxes = (cohort: Parameters<typeof dangerSignsFor>[0]) => dangerSignsFor(cohort).map(d => d.id);
check('every patient has boxes for a serious injury and a burn', ['SERIOUS_INJURY', 'BURNS'].every(id => boxes(ADULT).includes(id as never)));
check('a woman who has delivered has boxes for bleeding, infection, headache and abdominal pain',
    ['POSTPARTUM_BLEEDING', 'POSTPARTUM_INFECTION', 'SEVERE_HEADACHE_BLURRED_VISION', 'SEVERE_ABDOMINAL_PAIN'].every(id => boxes(DELIVERED).includes(id as never)));
check('she has none about the unborn baby', !boxes(DELIVERED).includes('REDUCED_FETAL_MOVEMENT') && !boxes(DELIVERED).includes('LEAKING_FLUID'));
check('nobody else has the boxes about a delivery', !boxes(ADULT).includes('POSTPARTUM_BLEEDING') && !boxes(PREG).includes('POSTPARTUM_BLEEDING'));

// A delivery mentioned in the complaint counts though its box was not ticked.
for (const text of ['Heavy bleeding after delivery', 'delivered 5 days ago', 'बाळंतपणानंतर जास्त रक्तस्त्राव', 'प्रसूतीनंतर ताप', 'डिलीवरी के बाद ज्यादा खून', 'प्रसव के बाद बुखार', 'delivery ke baad bukhar',
    'डिलीवरी के 5 दिन बाद तेज बुखार', '5 days after normal delivery', 'प्रसूती झाल्यावर रक्त थांबत नाही', 'bled a lot after having the baby', 'baby was born 3 days back']) {
    check(`"${text}" says she has delivered`, reportsRecentDelivery(text));
}
for (const text of ['fever 3 days', 'expected delivery next month', 'labour pain', 'ताप आहे']) {
    check(`"${text}" does not`, !reportsRecentDelivery(text));
}

// What the app knows to be everyday, and what it does not. Every part of the
// complaint has to be on the everyday list, or be a danger sign it found or saw
// denied; the first part that is neither is given back.
for (const text of [
    '', 'routine check-up', 'Came for BP and sugar check', 'cough 3 days, no chest pain, no breathlessness', 'fever and cough since 2 days',
    'cold, sore throat', 'joint pain and body ache', 'itching on both arms since last week', 'loose motions since yesterday', 'headache',
    'खांसी और जुकाम तीन दिन से', 'बुखार है', 'बदन दर्द', 'बीपी की जांच', 'पेट दर्द', 'दस्त लग रहे हैं', 'दवा लेने आए',
    'सर्दी खोकला', 'ताप आणि अंगदुखी', 'दोन दिवसांपासून खोकला', 'बीपी तपासणी', 'साखर तपासणीसाठी आले', 'गुडघे दुखतात', 'जुलाब होत आहेत',
    'khansi aur bukhar', 'sardi khokla', 'no complaints', 'काही त्रास नाही', 'कोई तकलीफ नहीं', 'minor cut, bleeding stopped', 'BP 120/80, SpO2 98, cough',
    'BP medicine finished, came for refill', 'monthly ANC check', 'vaccination for baby', 'loose motions 3 times since morning', 'needs medical certificate', 'औषध संपले', 'बीपीची गोळी घ्यायला आलो',
    'शुगर चेक करने आए हैं', 'pain in both knees', 'डोकं दुखतंय', 'high BP, on medicine', '34 weeks pregnant, routine check',
]) {
    const got = unrecognisedComplaint(text, ADULT);
    check(`"${text}" is an everyday complaint`, got === null, String(got));
}
for (const [text, part] of [
    ['cannot see from the left eye', 'cannot see from the left eye'],
    ['cough, cannot see from the left eye', 'cannot see from the left eye'],
    ['cough and cannot see from the left eye', 'cannot see from the left eye'],
    ['cough and eyes not opening', 'eyes not opening'],
    ['no fever and eyes not opening', 'eyes not opening'],
    ['baby not moving', 'baby not moving'],
    // Everyday words in something that is not
    ['fell in well', 'fell in well'],
    ['blood sugar 40 and sweating', 'sweating'],
    ['swelling of throat', 'swelling of throat'],
    ['sugar low', 'sugar low'],
    ['diabetic foot wound', 'diabetic foot wound'],
    ['whole body cold', 'whole body cold'],
    // Dictated without a pause
    ['fever eyes not opening', 'fever eyes not opening'],
    ['ताप आहे डोळे उघडत नाही बोलत नाही', 'ताप आहे डोळे उघडत नाही बोलत नाही'],
    ['डोळ्याने दिसत नाही', 'डोळ्याने दिसत नाही'],
    ['कुत्र्याने चावा घेतला', 'कुत्र्याने चावा घेतला'],
    ['कुत्ते ने काटा', 'कुत्ते ने काटा'],
    ['asdf', 'asdf'],
    ['sudden severe headache', 'sudden severe headache'],
    ['पोटात असह्य दुखत आहे', 'पोटात असह्य दुखत आहे'],
    ['fever, unable to walk', 'unable to walk'],
] as const) {
    const got = unrecognisedComplaint(text, ADULT);
    check(`"${text}" is not`, got === part, String(got));
}
check('a danger sign it found is not also "not recognised"', unrecognisedComplaint('chest pain radiating to left arm', ADULT) === null);

// Through triage: a Marathi bleeding complaint and a ticked sign both give RED.
const normal = { spo2: 98, heartRate: 82, bloodPressure: { systolic: 124, diastolic: 80 }, respiratoryRate: 18, temperature: 98.6, consciousness: 'ALERT' as const };
const triageCases: Array<[string, any, 'RED' | 'YELLOW' | 'GREEN']> = [
    ['Marathi bleeding, pregnant', { ...normal, isPregnant: true, injuryType: 'रक्तस्त्राव होत आहे' }, 'RED'],
    ['ticked convulsion, empty complaint', { ...normal, isPregnant: true, injuryType: '', dangerSigns: ['CONVULSION'] }, 'RED'],
    ['ticked chest indrawing, child', { ...normal, childAgeMonths: 14, heartRate: 110, respiratoryRate: 30, bloodPressure: { systolic: 95, diastolic: 60 }, injuryType: '', dangerSigns: ['CHEST_INDRAWING'] }, 'RED'],
    ['negated signs, pregnant, normal vitals', { ...normal, isPregnant: true, injuryType: 'no headache, no bleeding' }, 'GREEN'],
    ['Hindi "bleeding not stopping", pregnant, normal vitals', { ...normal, isPregnant: true, injuryType: 'khoon nahi ruk raha' }, 'RED'],
    ['"otherwise fit", adult, normal vitals', { ...normal, injuryType: 'came for BP check, otherwise fit' }, 'GREEN'],
    ['face swelling only, pregnant', { ...normal, isPregnant: true, injuryType: 'चेहरे पर सूजन' }, 'YELLOW'],
    // What a judge typed: normal readings, no box ticked
    ...([
        'Heavy bleeding after delivery', 'बाळंतपणानंतर जास्त रक्तस्त्राव', 'डिलीवरी के बाद ज्यादा खून',
        'Excessive bleeding after delivery', 'बाळंतपणानंतर खूप रक्तस्राव', 'डिलीवरी के बाद भारी रक्तस्राव',
        'Cannot breathe properly', 'श्वास घेता येत नाही', 'सांस नहीं ले पा रही',
        'Drank pesticide', 'कीटकनाशक प्यायले', 'कीटनाशक पी लिया',
        'Fainted and not waking', 'बेशुद्ध पडली', 'बेहोश हो गई',
        'Fell from tree, cannot move legs', 'Road accident, head injury', 'Burns on face and chest',
        'बाळंतपणानंतर रक्तस्त्राव', 'bleeding after delivery',
    ].map(text => [`"${text}"`, { ...normal, ageYears: 26, injuryType: text }, 'RED'] as [string, any, 'RED'])),
    ['a complaint the app does not know', { ...normal, injuryType: 'डोळ्याने दिसत नाही' }, 'YELLOW'],
    ['a dog bite', { ...normal, injuryType: 'dog bite on leg' }, 'YELLOW'],
    ['an everyday complaint in Marathi', { ...normal, injuryType: 'सर्दी खोकला दोन दिवसांपासून' }, 'GREEN'],
    ['an everyday complaint in Hindi', { ...normal, injuryType: 'खांसी और जुकाम' }, 'GREEN'],
    ['no complaint written, no box ticked', { ...normal, injuryType: '' }, 'GREEN'],
    ['ticked injury', { ...normal, injuryType: '', dangerSigns: ['SERIOUS_INJURY'] }, 'RED'],
    ['ticked burn', { ...normal, injuryType: '', dangerSigns: ['BURNS'] }, 'RED'],
    ['delivered, well', { ...normal, recentDelivery: true, injuryType: 'routine check-up after delivery' }, 'GREEN'],
    ['delivered, BP 152/96', { ...normal, recentDelivery: true, bloodPressure: { systolic: 152, diastolic: 96 }, injuryType: '' }, 'RED'],
    ['delivered, temperature 101', { ...normal, recentDelivery: true, temperature: 101, injuryType: '' }, 'RED'],
    ['same temperature, no delivery', { ...normal, temperature: 101, injuryType: 'fever' }, 'GREEN'],
    ['delivered, ticked heavy bleeding', { ...normal, recentDelivery: true, injuryType: '', dangerSigns: ['POSTPARTUM_BLEEDING'] }, 'RED'],
];
for (const [name, v, want] of triageCases) {
    const rules = classifyByRules(v).status;
    const app = (await classifyTriage(v)).status;
    if (rules === want && app === want) pass++;
    else failures.push(`${name}: expected ${want}, rules ${rules}, app ${app}`);
}

// The slip says which words it did not know, in each language, and never a flag's name.
const unknown = { ...normal, injuryType: 'cough, डोळ्याने दिसत नाही' };
const unknownFlags = classifyByRules(unknown).flagsDetected;
for (const language of ['en', 'hi', 'mr'] as const) {
    const lines = triageReasons(unknown, unknownFlags, language).join(' ');
    check(`the slip quotes the unknown words (${language})`, lines.includes('डोळ्याने दिसत नाही') && !/[A-Z]+_[A-Z]+/.test(lines), lines);
    const fever = { ...normal, recentDelivery: true, temperature: 101, injuryType: '' };
    const feverLines = triageReasons(fever, classifyByRules(fever).flagsDetected, language).join(' ');
    check(`a fever after delivery is explained (${language})`, feverLines.includes('101') && !/[A-Z]+_[A-Z]+/.test(feverLines), feverLines);
}

failures.push(...extra);
const total = textCases.length + 1 + extraRun + triageCases.length;
for (const f of failures) console.log('FAIL ' + f);
console.log(`\n${pass}/${total} danger-sign checks passed`);
process.exit(failures.length ? 1 : 0);
