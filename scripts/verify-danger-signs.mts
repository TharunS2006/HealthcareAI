/**
 * Danger signs — `npm run verify:danger-signs`
 *
 * A danger sign must reach triage however it is reported: ticked on the form,
 * or written or dictated in English, Hindi or Marathi. A plainly negated sign
 * ("no bleeding", "रक्तस्त्राव नाही") must not, and a negation that is not about
 * the sign ("bleeding not stopping") must not hide it.
 */
const { findDangerSignsInText } = await import('../lib/triage/dangerSigns');
const { classifyByRules, classifyTriage } = await import('../lib/triage/model');

const PREG = { pregnant: true, child: false };
const CHILD = { pregnant: false, child: true };
const ADULT = { pregnant: false, child: false };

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
    ['bleeding not stopping', PREG, ['PV_BLEEDING']],
    ['खून बंद नहीं हो रहा', PREG, ['PV_BLEEDING']],
    ['no relief, bleeding continues', PREG, ['PV_BLEEDING']],
    // Hindi puts the negator before the verb: the bleeding is not stopping, the headache not going.
    ['खून नहीं रुक रहा', PREG, ['PV_BLEEDING']],
    ['khoon nahi ruk raha', PREG, ['PV_BLEEDING']],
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
];
for (const [name, v, want] of triageCases) {
    const rules = classifyByRules(v).status;
    const app = (await classifyTriage(v)).status;
    if (rules === want && app === want) pass++;
    else failures.push(`${name}: expected ${want}, rules ${rules}, app ${app}`);
}

const total = textCases.length + 1 + triageCases.length;
for (const f of failures) console.log('FAIL ' + f);
console.log(`\n${pass}/${total} danger-sign checks passed`);
process.exit(failures.length ? 1 : 0);
