/**
 * Danger signs — the findings that send a patient up the referral chain
 * whatever the vitals say.
 *
 * They reach triage two ways, and either is enough:
 *
 *   ticked       the worker ticks the sign on the OPD form (`Vitals.dangerSigns`).
 *                This is the reliable path: it does not depend on how anyone
 *                words a complaint.
 *   in the text  the complaint as typed or dictated, in English, Hindi, Marathi
 *                or romanised Hindi/Marathi. Voice input writes Devanagari into
 *                the complaint, so English-only keywords would miss a Marathi
 *                "रक्तस्त्राव होत आहे" (bleeding) entirely.
 *
 * Text matching is deliberately biased toward finding a sign. A sign is
 * dropped only when it is plainly negated ("no bleeding", "denies headache",
 * "रक्तस्त्राव नाही", "खून नहीं"), and a negation that cannot be tied to the sign
 * ("bleeding not stopping", "खून बंद नहीं हो रहा", "khoon nahi ruk raha") leaves it
 * standing: a missed danger sign can send a sick mother home, a spurious one
 * costs a second look.
 *
 * The lists follow the danger signs taught to ANMs and ASHAs (MoHFW maternal
 * danger signs; WHO/IMNCI general danger signs for under-fives), plus the
 * emergencies any patient can walk in with — chest pain, signs of a stroke,
 * heavy bleeding, a bite or poisoning, self-harm, a stiff neck with fever,
 * difficulty in breathing — so an adult with normal readings and one of
 * those is not sent home as routine. They are
 * decision support and need clinical validation before real use.
 *
 * scripts/verify-danger-signs.mts checks this file.
 */

export type DangerSignId =
    // Any patient
    | 'CONVULSION'
    | 'UNCONSCIOUS'
    | 'CHEST_PAIN'
    | 'STROKE_SIGNS'
    | 'SEVERE_BLEEDING'
    | 'SNAKEBITE_POISONING'
    | 'SELF_HARM'
    | 'NECK_STIFFNESS'
    | 'BREATHLESSNESS'
    // Pregnancy
    | 'PV_BLEEDING'
    | 'SEVERE_HEADACHE_BLURRED_VISION'
    | 'SEVERE_ABDOMINAL_PAIN'
    | 'REDUCED_FETAL_MOVEMENT'
    | 'LEAKING_FLUID'
    | 'FACE_HAND_SWELLING'
    // Under-fives
    | 'UNABLE_TO_DRINK'
    | 'VOMITS_EVERYTHING'
    | 'LETHARGIC'
    | 'CHEST_INDRAWING'
    | 'SEVERE_WASTING';

export type DangerCohort = 'ANY' | 'PREGNANT' | 'CHILD';

export interface DangerSignDef {
    id: DangerSignId;
    cohort: DangerCohort;
    /** critical forces RED; caution forces at least YELLOW. */
    level: 'critical' | 'caution';
    label: { en: string; hi: string; mr: string };
    /**
     * Phrases that report the sign. Space-separated tokens; a token ending in
     * `*` matches any word starting with it (bleed* → bleeding, रक्तस्त्राव* →
     * रक्तस्त्रावामुळे). Lower case.
     */
    terms: string[];
    /** Phrases that start the same way but mean something else (खून की कमी = anaemia). */
    excludes?: string[];
    /**
     * When set, a sign found only in the text is critical only if one of these
     * words is in the same clause ("severe pain"), and caution otherwise. A
     * ticked sign is always at its full level — ticking it means it is severe.
     */
    severityWords?: string[];
}

export const DANGER_SIGNS: DangerSignDef[] = [
    {
        id: 'CONVULSION', cohort: 'ANY', level: 'critical',
        label: { en: 'Convulsion / fit (now or since the illness began)', hi: 'दौरा / झटके (अभी या बीमारी में)', mr: 'आकडी / झटके (आता किंवा आजारात)' },
        terms: [
            'fit', 'fits', 'fitting', 'convuls*', 'seizur*', 'eclampsia', 'eclamptic',
            'jhatke', 'jhatka', 'daura', 'daure', 'mirgi', 'akadi', 'aakadi',
            'दौरा', 'दौरे', 'दौरों*', 'झटके*', 'झटका*', 'मिर्गी*', 'आकडी*', 'फिट', 'फिट्स', 'फेफरे*',
        ],
        excludes: ['fit and fine', 'fit and well', 'fit for', 'physically fit', 'medically fit', 'otherwise fit', 'is fit', 'looks fit', 'feels fit', 'feeling fit', 'fit to', 'keep fit'],
    },
    {
        id: 'UNCONSCIOUS', cohort: 'ANY', level: 'critical',
        label: { en: 'Unconscious / not responding', hi: 'बेहोश / जवाब नहीं दे रहा', mr: 'बेशुद्ध / प्रतिसाद देत नाही' },
        terms: [
            'unconscious*', 'unresponsive*', 'not responding',
            'behosh*', 'beshuddh*',
            'बेहोश*', 'होश नहीं', 'बेशुद्ध*', 'शुद्ध नाही', 'शुद्धीवर नाही',
        ],
    },
    {
        id: 'CHEST_PAIN', cohort: 'ANY', level: 'critical',
        label: { en: 'Chest pain or tightness', hi: 'सीने में दर्द या जकड़न', mr: 'छातीत दुखणे किंवा दाब' },
        terms: [
            'chest pain', 'pain in chest', 'pain in the chest', 'chest tightness', 'tightness in chest', 'tightness in the chest',
            'chest discomfort', 'chest heaviness', 'heaviness in chest',
            'seene me dard', 'seene mein dard', 'sine me dard', 'chhati me dard', 'chhati mein dard', 'chhatit dukh*',
            'सीने में दर्द*', 'सीने में जकड़न*', 'छाती में दर्द*', 'छातीत दुख*', 'छातीत वेदना*', 'छातीत कळ*', 'छातीत दाब*',
        ],
    },
    {
        id: 'STROKE_SIGNS', cohort: 'ANY', level: 'critical',
        label: { en: 'Face drooping, weakness of one side, or slurred speech', hi: 'मुंह टेढ़ा, एक तरफ कमजोरी, या लड़खड़ाती बोली', mr: 'तोंड वाकडे, एका बाजूला अशक्तपणा, किंवा अडखळत बोलणे' },
        terms: [
            'face droop*', 'facial droop*', 'drooping face', 'drooping of face', 'mouth deviat*', 'deviation of mouth',
            'slurred speech', 'slurring', 'one sided weakness', 'weakness of one side', 'weakness on one side',
            'hemipar*', 'hemipleg*', 'paralys*', 'stroke', 'cva', 'lakwa', 'lakva',
            'लकवा*', 'पक्षाघात*', 'अर्धांगवायू*', 'मुंह टेढ़ा*', 'तोंड वाकड*', 'एक तरफ कमजोरी*', 'एका बाजूला अशक्तपणा*',
        ],
        excludes: ['heat stroke', 'sun stroke', 'heatstroke', 'sunstroke'],
    },
    {
        id: 'SEVERE_BLEEDING', cohort: 'ANY', level: 'critical',
        label: { en: 'Heavy bleeding, or vomiting / coughing blood', hi: 'बहुत खून बहना, या खून की उल्टी / खांसी में खून', mr: 'खूप रक्तस्त्राव, किंवा रक्ताची उलटी / खोकल्यात रक्त' },
        // Specific phrases only: a bare "bleeding" is the pregnancy sign's word.
        terms: [
            'vomiting blood', 'vomited blood', 'vomits blood', 'blood in vomit', 'coughing blood', 'coughing up blood', 'coughed up blood',
            'haematemesis', 'hematemesis', 'haemoptysis', 'hemoptysis', 'malaena', 'melena',
            'heavy bleeding', 'profuse bleeding', 'uncontrolled bleeding', 'severe bleeding', 'bleeding heavily', 'bleeding profusely',
            'khoon ki ulti', 'khun ki ulti',
            'खून की उल्टी*', 'खून की उलटी*', 'खांसी में खून*', 'बहुत खून', 'रक्ताची उलटी*', 'खोकल्यात रक्त*', 'खूप रक्तस्त्राव*', 'खूप रक्त',
        ],
    },
    {
        id: 'SNAKEBITE_POISONING', cohort: 'ANY', level: 'critical',
        label: { en: 'Snake bite, scorpion sting or poisoning', hi: 'सांप का काटना, बिच्छू का डंक या जहर', mr: 'सर्पदंश, विंचूदंश किंवा विषबाधा' },
        terms: [
            'snake bite', 'snakebite', 'snake bitten', 'bitten by snake', 'bitten by a snake', 'scorpion', 'poison*', 'pesticide*', 'insecticide*',
            'organophosph*', 'kerosene', 'overdose',
            'saap', 'sanp', 'saanp', 'zeher', 'zahar', 'jahar', 'vish', 'vinchu', 'bichhu',
            'सांप*', 'साप', 'सापाने*', 'सर्पदंश*', 'बिच्छू*', 'विंचू*', 'जहर*', 'विष', 'विषबाधा*', 'कीटनाशक*',
        ],
        excludes: ['food poison*'],
    },
    {
        id: 'SELF_HARM', cohort: 'ANY', level: 'critical',
        label: { en: 'Self-harm or talk of suicide', hi: 'खुद को नुकसान या आत्महत्या की बात', mr: 'स्वतःला इजा किंवा आत्महत्येचा विचार' },
        terms: [
            'suicid*', 'self harm', 'self harmed', 'self inflicted', 'attempted hanging', 'hanging attempt',
            'atmahatya', 'aatmahatya', 'khudkushi',
            'आत्महत्या*', 'आत्महत्ये*', 'खुदकुशी*',
        ],
    },
    {
        id: 'NECK_STIFFNESS', cohort: 'ANY', level: 'critical',
        label: { en: 'Stiff neck with fever', hi: 'बुखार के साथ गर्दन में अकड़न', mr: 'तापासह मान ताठ होणे' },
        terms: [
            'neck stiff*', 'stiff neck', 'neck rigidity', 'nuchal rigidity', 'meningitis',
            'gardan akad*',
            'गर्दन अकड़*', 'गर्दन में अकड़न*', 'मान ताठ*', 'मान आखड*',
        ],
    },
    {
        id: 'PV_BLEEDING', cohort: 'PREGNANT', level: 'critical',
        label: { en: 'Bleeding from the vagina', hi: 'योनि से खून आना', mr: 'योनीमार्गे रक्तस्त्राव' },
        terms: [
            'bleed*', 'blood loss', 'pv blood', 'spotting', 'haemorrhag*', 'hemorrhag*',
            'khoon', 'khun', 'raktasrav*', 'raktstrav*', 'raktsrav*',
            'खून*', 'ख़ून*', 'रक्तस्राव*', 'रक्तस्त्राव*', 'ब्लीडिंग*',
            'रक्त जात*', 'रक्त येत*', 'रक्त पडत*', 'रक्त जाणे', 'अंगावरून*',
        ],
        excludes: ['खून की कमी', 'ख़ून की कमी', 'खून कम', 'रक्ताची कमतरता', 'रक्त कमी', 'khoon ki kami', 'khun ki kami'],
    },
    {
        id: 'SEVERE_HEADACHE_BLURRED_VISION', cohort: 'PREGNANT', level: 'critical',
        label: { en: 'Severe headache or blurred vision', hi: 'तेज सिरदर्द या धुंधला दिखना', mr: 'तीव्र डोकेदुखी किंवा अंधुक दिसणे' },
        terms: [
            'headache*', 'head ache*', 'blurred vision', 'blurring', 'blurry', 'vision blur*', 'blurred',
            'spots before eyes', 'pre eclampsia', 'preeclampsia', 'pih',
            'sir dard', 'sar dard', 'sirdard', 'sardard', 'doke dukh*', 'dokedukhi',
            'सिरदर्द*', 'सिर दर्द*', 'सर दर्द*', 'सिर में दर्द*', 'सर में दर्द*', 'धुंधला*', 'धुँधला*',
            'डोकेदुखी*', 'डोके दुख*', 'डोकं दुख*', 'डोक्यात दुख*', 'अंधुक*', 'धूसर*',
        ],
    },
    {
        id: 'SEVERE_ABDOMINAL_PAIN', cohort: 'PREGNANT', level: 'critical',
        label: { en: 'Severe abdominal pain', hi: 'पेट में तेज दर्द', mr: 'पोटात तीव्र वेदना' },
        terms: [
            'abdominal pain', 'abdomen pain', 'pain abdomen', 'pain in abdomen', 'pain in the abdomen',
            'stomach pain', 'pain in stomach', 'belly pain', 'tummy pain',
            'pet dard', 'pet me dard', 'pot dukh*', 'potdukhi',
            'पेट दर्द*', 'पेटदर्द*', 'पेट में दर्द*', 'पेट में तेज दर्द*',
            'पोटदुखी*', 'पोटात दुख*', 'पोटात खूप दुख*', 'पोटात जोरात दुख*', 'पेट में बहुत दर्द*', 'पेट में बहुत तेज दर्द*', 'पोटात खूप कळा*', 'पोट दुख*', 'ओटीपोटात दुख*', 'पोटात कळा*',
        ],
        severityWords: [
            'severe', 'severely', 'intense', 'unbearable', 'sharp', 'very', 'continuous', 'constant',
            'bahut', 'tez', 'tej', 'khup', 'jorat',
            'तेज', 'बहुत', 'असहनीय', 'खूप', 'जोरात', 'असह्य', 'तीव्र', 'सतत',
        ],
    },
    {
        id: 'REDUCED_FETAL_MOVEMENT', cohort: 'PREGNANT', level: 'critical',
        label: { en: 'Baby moving less or not at all', hi: 'बच्चे का कम हिलना या न हिलना', mr: 'बाळाची हालचाल कमी किंवा नाही' },
        terms: [
            'reduced fetal movement*', 'reduced foetal movement*', 'decreased fetal movement*', 'decreased foetal movement*',
            'less fetal movement*', 'less foetal movement*', 'no fetal movement*', 'no foetal movement*', 'absent fetal movement*',
            'baby not moving', 'baby is not moving', 'baby moving less', 'baby movement* less', 'baby movement* reduced',
            'no movement of baby', 'no baby movement*', 'fetal movement* reduced', 'fetal movement* decreased', 'fetal movement* absent',
            'bachcha hil nahi', 'bacha hil nahi', 'halchal kam', 'halchal nahi', 'halchal kami', 'halchal nahi',
            'बच्चा हिल नहीं', 'बच्चा नहीं हिल*', 'बच्चे की हलचल कम', 'हलचल कम*', 'हलचल नहीं', 'हलचल बंद',
            'हालचाल कमी', 'हालचाल नाही', 'हालचाल जाणवत नाही', 'हालचाल बंद', 'बाळ हलत नाही', 'बाळाची हालचाल कमी',
        ],
    },
    {
        id: 'LEAKING_FLUID', cohort: 'PREGNANT', level: 'critical',
        label: { en: 'Water broke / fluid leaking', hi: 'पानी की थैली फटना / पानी जाना', mr: 'पाणी जाणे / पाण्याची पिशवी फुटणे' },
        terms: [
            'leaking', 'leak*', 'water broke', 'waters broke', 'water break*', 'water leak*', 'watery discharge',
            'fluid leak*', 'leaking fluid', 'leaking water', 'draining fluid',
            'pani aa raha', 'pani ja raha', 'pani gir*', 'pani jat*',
            'पानी आ रहा', 'पानी जा रहा', 'पानी गिर*', 'पानी निकल*', 'थैली फट*',
            'पाणी जात*', 'पाणी गेल*', 'पाणी येत*', 'पिशवी फुट*',
        ],
    },
    {
        id: 'BREATHLESSNESS', cohort: 'ANY', level: 'critical',
        label: { en: 'Difficulty in breathing', hi: 'सांस लेने में तकलीफ', mr: 'श्वास घेण्यास त्रास' },
        terms: [
            'breathless*', 'difficulty breathing', 'difficulty in breathing', 'breathing difficulty', 'difficult breathing',
            'shortness of breath', 'short of breath', 'cannot breathe', "can't breathe", 'unable to breathe',
            'saans phool*', 'sans phool*', 'dam lag*', 'dhap lag*',
            'सांस फूल*', 'साँस फूल*', 'सांस लेने में तकलीफ*', 'सांस लेने में दिक्कत*', 'साँस लेने में तकलीफ*', 'सांस नहीं',
            'दम लाग*', 'धाप लाग*', 'श्वास घेण्यास त्रास*', 'श्वास घेताना त्रास*', 'श्वास लागत*',
        ],
    },
    {
        id: 'FACE_HAND_SWELLING', cohort: 'PREGNANT', level: 'caution',
        label: { en: 'Swelling of face or hands', hi: 'चेहरे या हाथों पर सूजन', mr: 'चेहऱ्यावर किंवा हातांवर सूज' },
        terms: [
            'swelling of face', 'face swelling', 'facial swelling', 'swollen face', 'puffy face', 'face puffy',
            'swelling of hands', 'swollen hands', 'hand swelling', 'swelling of face and feet', 'swelling face',
            'chehre par sujan', 'chehre pe sujan',
            'चेहरे पर सूजन', 'चेहरे में सूजन', 'चेहरा सूज*', 'हाथों में सूजन', 'हाथ में सूजन',
            'चेहऱ्यावर सूज*', 'चेहरा सुज*', 'चेहरा सूज*', 'हातावर सूज*', 'हातांवर सूज*', 'हात सुज*',
        ],
    },
    {
        id: 'UNABLE_TO_DRINK', cohort: 'CHILD', level: 'critical',
        label: { en: 'Not able to drink or breastfeed', hi: 'पी नहीं पा रहा / स्तनपान नहीं कर रहा', mr: 'पिऊ शकत नाही / अंगावर पीत नाही' },
        terms: [
            'not able to drink', 'unable to drink', 'cannot drink', "can't drink", 'not drinking',
            'not feeding', 'unable to feed', 'not able to feed', 'not breastfeeding', 'not breast feeding',
            'unable to breastfeed', 'unable to breast feed', 'not sucking', 'refuses feed*', 'refusing feed*',
            'doodh nahi pi*', 'pi nahi pa*',
            'दूध नहीं पी*', 'पी नहीं पा*', 'स्तनपान नहीं', 'दूध पीना बंद',
            'दूध पीत नाही', 'दूध पित नाही', 'पिऊ शकत नाही', 'अंगावर पीत नाही', 'अंगावर पित नाही',
        ],
    },
    {
        id: 'VOMITS_EVERYTHING', cohort: 'CHILD', level: 'critical',
        label: { en: 'Vomits everything', hi: 'सब कुछ उल्टी कर देता है', mr: 'सगळं उलटून टाकतो' },
        terms: [
            'vomits everything', 'vomiting everything', 'vomits all', 'vomiting all', 'everything vomit*',
            'cannot keep anything down', "can't keep anything down", 'nothing stays down',
            'sab ulti', 'sab kuch ulti',
            'सब कुछ उल्टी*', 'सब उल्टी*', 'सब कुछ उलटी*', 'जो भी खाता है उल्टी*',
            'सगळं उलट*', 'सगळे उलट*', 'सर्व उलट*', 'काहीही टिकत नाही', 'काही टिकत नाही',
        ],
    },
    {
        id: 'LETHARGIC', cohort: 'CHILD', level: 'critical',
        label: { en: 'Lethargic / abnormally sleepy', hi: 'बहुत सुस्त / बार-बार सोता रहता है', mr: 'खूप मलूल / सतत झोपून' },
        terms: [
            'lethargic', 'lethargy', 'abnormally sleepy', 'difficult to wake', 'hard to wake', 'very drowsy', 'floppy',
            'sust',
            'सुस्त*', 'बहुत नींद', 'जगाने पर नहीं', 'मलूल*', 'खूप झोप', 'उठत नाही',
        ],
    },
    {
        id: 'CHEST_INDRAWING', cohort: 'CHILD', level: 'critical',
        label: { en: 'Chest indrawing', hi: 'पसली चलना / छाती धंसना', mr: 'छाती आत ओढली जाणे' },
        terms: [
            'chest indrawing', 'chest in drawing', 'indrawing', 'chest retraction*', 'subcostal retraction*',
            'pasli chal*',
            'पसली चल*', 'पसलियां चल*', 'छाती धंस*', 'छाती अंदर*', 'छाती आत ओढ*', 'बरगड्या आत*',
        ],
    },
    {
        id: 'SEVERE_WASTING', cohort: 'CHILD', level: 'critical',
        label: { en: 'Severe wasting or swelling of both feet (SAM)', hi: 'गंभीर कुपोषण या दोनों पैरों में सूजन', mr: 'तीव्र कुपोषण किंवा दोन्ही पायांवर सूज' },
        terms: [
            'malnutrition', 'malnourish*', 'severe wasting', 'visible wasting', 'wasting', 'sam',
            'severe acute malnutrition', 'oedema of both feet', 'edema of both feet', 'swelling of both feet',
            'bilateral pedal oedema', 'bilateral pedal edema', 'kuposhan*', 'kuposhit*',
            'कुपोषण*', 'कुपोषित*', 'दोनों पैरों में सूजन', 'दोन्ही पायांवर सूज*', 'दोन्ही पायांना सूज*',
        ],
    },
];

const BY_ID = new Map(DANGER_SIGNS.map(d => [d.id, d] as const));

export function dangerSign(id: DangerSignId): DangerSignDef | undefined {
    return BY_ID.get(id);
}

/** The signs that apply to this patient: every patient's, plus pregnancy's or an under-five's. */
export function dangerSignsFor(cohort: { pregnant: boolean; child: boolean }): DangerSignDef[] {
    return DANGER_SIGNS.filter(d =>
        d.cohort === 'ANY' || (d.cohort === 'PREGNANT' && cohort.pregnant) || (d.cohort === 'CHILD' && cohort.child));
}

// ─── Text matching ───────────────────────────────────────────────────────────

/** Clause boundaries: punctuation (including the danda) and "but"-type joins. */
const CLAUSE_BREAK = /[,;.!?।॥\n|()[\]{}]+|\s+(?:but|however|though|although|pan|lekin|पण|परंतु|लेकिन|मगर|किंतु|परन्तु)\s+/u;
/** Word separators inside a clause. */
const WORD_BREAK = /[\s\-–—/\\:"'“”‘’`+*&]+/u;

/** English negators that come before the sign: "no bleeding", "denies headache". */
const NEG_BEFORE = new Set(['no', 'not', 'nil', 'denies', 'denied', 'deny', 'without', 'absent', 'never', 'negative', 'none', 'bina', 'बिना', 'बगैर', 'शिवाय']);
/** Words that may sit between a negator and the sign without breaking the negation. */
const NEG_FILLER = new Set([
    'h', 'o', 'h/o', 'history', 'of', 'any', 'c', 'c/o', 'complaint', 'complaints', 'sign', 'signs', 'symptom', 'symptoms',
    'or', 'nor', 'significant', 'active', 'fresh', 'per', 'vaginal', 'pv', 'p', 'v', 'is', 'the', 'such', 'as', 'a',
    'कोई', 'कोणताही', 'कोणतीही', 'कुठलाही',
]);
/** Hindi/Marathi (and some English) negators that come after the sign: "रक्तस्त्राव नाही", "खून नहीं", "headache nil". */
const NEG_AFTER = new Set(['नहीं', 'नही', 'नहि', 'ना', 'नाही', 'नाहीत', 'नसून', 'नव्हता', 'नव्हती', 'नव्हते', 'nahi', 'nahin', 'nai', 'nahee', 'nil', 'absent', 'negative', 'none']);
/**
 * Auxiliaries that may sit between a sign and its negator: "रक्तस्त्राव होत नाही",
 * "खून आ नहीं रहा". A content word in between ("खून बंद नहीं हो रहा" — bleeding
 * not stopping) breaks the link, and the sign stands.
 */
const AUX = new Set([
    'है', 'हैं', 'था', 'थी', 'थे', 'हो', 'रहा', 'रही', 'रहे', 'हुआ', 'हुई', 'आ',
    'आहे', 'आहेत', 'होत', 'होता', 'होती', 'झाला', 'झाली', 'येत', 'आता',
    'hai', 'he', 'tha', 'ho', 'raha', 'rahi', 'ahe', 'hot', 'is', 'was',
]);

type Pattern = { tokens: string[]; prefix: boolean[] };

function compile(phrase: string): Pattern {
    const raw = normalise(phrase).split(WORD_BREAK_FOR_TERMS).filter(Boolean);
    return {
        tokens: raw.map(t => (t.endsWith('*') ? t.slice(0, -1) : t)),
        prefix: raw.map(t => t.endsWith('*')),
    };
}
// Terms keep their `*` markers, so they are split on whitespace and hyphens only.
const WORD_BREAK_FOR_TERMS = /[\s\-–—]+/u;

function normalise(text: string): string {
    return text.normalize('NFC').toLowerCase()
        // ़ (nukta) and ँ (chandrabindu) are written inconsistently; ignore both.
        .replace(/[़]/g, '')
        .replace(/ँ/g, 'ं');
}

const COMPILED = DANGER_SIGNS.map(d => ({
    def: d,
    terms: d.terms.map(compile),
    excludes: (d.excludes ?? []).map(compile),
    severity: new Set((d.severityWords ?? []).map(w => normalise(w))),
}));

function matchAt(words: string[], i: number, p: Pattern): boolean {
    if (i + p.tokens.length > words.length) return false;
    for (let k = 0; k < p.tokens.length; k++) {
        const w = words[i + k];
        const t = p.tokens[k];
        if (p.prefix[k] ? !w.startsWith(t) : w !== t) return false;
    }
    return true;
}

function negatedBefore(words: string[], start: number): boolean {
    // "denies headache or blurred vision": after an "or"/"nor" the negation
    // carries over the earlier item, so up to three words of it are skipped.
    let skip = 0;
    for (let j = start - 1, steps = 0; j >= 0 && steps < 8; j--, steps++) {
        const w = words[j];
        if (NEG_BEFORE.has(w)) return true;
        if (w === 'or' || w === 'nor') { skip = 3; continue; }
        if (NEG_FILLER.has(w)) continue;
        if (skip > 0) { skip--; continue; }
        return false;
    }
    return false;
}

/**
 * Verbs that turn a following negator into "the sign goes on": in "खून नहीं रुक
 * रहा" (bleeding not stopping) and "sir dard nahi ja raha" (headache not going
 * away) the negation is about the verb, not the sign, and the sign stands.
 */
const PERSISTS = new Set([
    'रुक', 'रुकता', 'रुकती', 'रुका', 'रुकी', 'थम', 'थमता', 'थमती', 'जा', 'जाता', 'जाती', 'कम', 'ठीक', 'बंद', 'सुधर', 'सुधरता', 'सुधरती',
    'ruk', 'rukta', 'rukti', 'tham', 'thamta', 'ja', 'jata', 'jati', 'kam', 'theek', 'thik', 'band', 'sudhar',
]);

function negatedAfter(words: string[], end: number): boolean {
    for (let j = end, steps = 0; j < words.length && steps < 3; j++, steps++) {
        const w = words[j];
        if (NEG_AFTER.has(w)) return !PERSISTS.has(words[j + 1] ?? '');
        if (!AUX.has(w)) return false;
    }
    return false;
}

export interface TextFinding {
    id: DangerSignId;
    level: 'critical' | 'caution';
    /** The words that matched, as written (normalised). */
    phrase: string;
}

/**
 * Danger signs reported in free text, for a patient in this cohort. A sign
 * counts if any mention of it is not plainly negated.
 */
export function findDangerSignsInText(text: string, cohort: { pregnant: boolean; child: boolean }): TextFinding[] {
    if (!text?.trim()) return [];
    const allowed = new Set(dangerSignsFor(cohort).map(d => d.id));
    const found = new Map<DangerSignId, TextFinding>();

    for (const clause of normalise(text).split(CLAUSE_BREAK)) {
        const words = clause.split(WORD_BREAK).filter(Boolean);
        if (words.length === 0) continue;
        for (const { def, terms, excludes, severity } of COMPILED) {
            if (!allowed.has(def.id)) continue;
            for (let i = 0; i < words.length; i++) {
                // An exclusion that covers this word ("physically fit", "खून की कमी") wins.
                if (excludes.some(x => [i - 2, i - 1, i].some(at => at >= 0 && at + x.tokens.length > i && matchAt(words, at, x)))) continue;
                const term = terms.find(t => matchAt(words, i, t));
                if (!term) continue;
                const end = i + term.tokens.length;
                if (negatedBefore(words, i) || negatedAfter(words, end)) continue;
                const level = def.severityWords && !words.some(w => severity.has(w)) ? 'caution' : def.level;
                const prior = found.get(def.id);
                if (!prior || (prior.level === 'caution' && level === 'critical')) {
                    found.set(def.id, { id: def.id, level, phrase: words.slice(i, end).join(' ') });
                }
            }
        }
    }
    return [...found.values()];
}

export interface DangerAssessment {
    id: DangerSignId;
    level: 'critical' | 'caution';
    source: 'ticked' | 'text';
    label: string;
    phrase?: string;
}

/** Ticked signs and signs found in the complaint, merged; a ticked sign wins. */
export function assessDangerSigns(input: {
    ticked?: readonly DangerSignId[];
    text?: string;
    pregnant: boolean;
    child: boolean;
}): DangerAssessment[] {
    const cohort = { pregnant: input.pregnant, child: input.child };
    const allowed = new Set(dangerSignsFor(cohort).map(d => d.id));
    const out = new Map<DangerSignId, DangerAssessment>();
    for (const id of input.ticked ?? []) {
        const def = BY_ID.get(id);
        if (!def || !allowed.has(id)) continue;
        out.set(id, { id, level: def.level, source: 'ticked', label: def.label.en });
    }
    for (const f of findDangerSignsInText(input.text ?? '', cohort)) {
        if (out.has(f.id)) continue;
        out.set(f.id, { id: f.id, level: f.level, source: 'text', label: BY_ID.get(f.id)!.label.en, phrase: f.phrase });
    }
    return [...out.values()];
}
