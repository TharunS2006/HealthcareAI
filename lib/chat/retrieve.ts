/**
 * NalamMesh Assistant — offline retrieval (Layer 1).
 *
 * Keyword-scored lookup against lib/chat/knowledgeBase.ts. Runs with no network
 * and answers the majority of point-of-care questions (danger signs, "where do
 * I send this patient", schemes, schedules, stock, app navigation) by composing
 * real data — never a generated sentence, so it cannot hallucinate a fact.
 *
 * Returns null when no intent scores high enough to trust; the caller (the chat
 * widget) then either says "I don't know" outright, or — if online — asks
 * Layer 2 (the cloud LLM), itself grounded in this same knowledge base.
 */

import type { Language } from '@/stores/languageStore';
import { clinicHours } from '@/lib/data/patientServices';
import { meetsNeed, needNamedIn } from '@/lib/data/careNeeds';
import { serviceName } from '@/lib/data/serviceNames';
import type { FacilityType } from '@/types/facility';
import { weekday } from '@/lib/utils/time';
import {
    CLINICAL_THRESHOLDS,
    listFacilities,
    findFacilitiesByService,
    referralGuidance,
    entitlementsAt,
    scheduleAt,
    routesForRole,
    localize,
} from './knowledgeBase';

export interface ChatAnswer {
    text: string;
    source: string;
    confidence: 'high' | 'medium';
    /** The screen the answer is about, for a link under it. */
    link?: { href: string; label: string };
    /** A greeting, or a pointer to a page: there is no fact in it to attribute. */
    pointer?: true;
}

interface Intent {
    name: string;
    keywords: string[];
    /**
     * Recognises the *shape* of a question rather than its exact wording.
     *
     * The keyword list above only fires on phrases somebody thought to write
     * down, so "Where do I refer a RED case?" — the app's own placeholder —
     * matched nothing and the assistant said it had no entry. A worker who is
     * told "no entry" once stops asking, which is the worst outcome for the
     * intent that routes emergencies. A structural hit is weighted above a
     * single keyword so a real match beats an incidental one.
     */
    match?: (q: string) => boolean;
    resolve: (q: string, ctx: RetrieveContext) => ChatAnswer | null;
}

/** A structural match is worth this many keyword hits. */
const MATCH_WEIGHT = 2;

export interface RetrieveContext {
    role: string | null;
    language: Language;
}

const TIER_ALIASES: [RegExp, FacilityType][] = [
    [/\bsub[- ]?centre\b|\bayushman arogya mandir\b|\bsc\b/i, 'SC'],
    [/\bphc\b|\bprimary health\b/i, 'PHC'],
    [/\bchc\b|\bcommunity health\b/i, 'CHC'],
    [/\bsdh\b|\bsub[- ]?district\b/i, 'SDH'],
    [/\bdh\b|\bdistrict hospital\b/i, 'DH'],
];

function detectTier(q: string): FacilityType | null {
    for (const [re, tier] of TIER_ALIASES) {
        if (re.test(q)) return tier;
    }
    return null;
}

// The Hindi and Marathi words below stand without \b, which knows only the
// Latin alphabet.
function detectPriority(q: string): 'RED' | 'YELLOW' | 'GREEN' | null {
    if (/\bred\b|\bemergency\b|\bcritical\b|लाल|आपात|आपत्काल/i.test(q)) return 'RED';
    if (/\byellow\b|\burgent\b|पीला|पीले|पिवळ/i.test(q)) return 'YELLOW';
    if (/\bgreen\b|\broutine\b|\bstable\b|हरा|हरे|हिरव/i.test(q)) return 'GREEN';
    return null;
}

// ── question shapes ──────────────────────────────────────────────────────────
// Deliberately narrow: each one needs two signals, so an ordinary sentence that
// happens to contain "where" does not get routed to the referral protocol.

const REFERRAL_VERB = /\b(refer|referral|send|route|transfer|escalate|shift)\b|रेफर|भेज|पाठव/i;
const DESTINATION = /\b(where|which|whom|hospital|facility|centre|center|unit|tier)\b|कहाँ|कहां|किस|कौन|कुठे|कोठे|कोणत/i;
// A worker names the tier far more often than the word "facility" — and just as
// often asks routing the other way round ("can I keep this one here?"), which
// carries no destination word at all. Kept separate from DESTINATION so it only
// widens the branch that already demands an urgency and a person alongside it.
const TIER = /\b(sc|phc|chc|sdh|dh|sub-?cent(re|er)|here)\b/i;
const SCHEDULE_SUBJECT = /\b(anc|antenatal|immunis\w*|immuniz\w*|vaccin\w*|clinic|camp|ncd|screening|vhnd|specialist|opd)\b|टीकाकरण|लसीकरण|क्लिनिक|ओपीडी/i;
const WHEN = /\b(when|next|what day|which day|timing|timings|schedule)\b|कब|किस दिन|कधी|केव्हा|कोणत्या दिवशी/i;
const MEDICINE_NOUN = /\b(medicine|medicines|drug|drugs|tablet|tablets|stock)\b/i;
const AVAILABILITY = /\b(stock|stocked|available|availability|have|got|left|supply|supplies)\b/i;
const CASE_NOUN = /\b(case|cases|patient|patients|mother|child|baby|infant|woman|man|victim)\b/i;
const NAV_NOUN = /\b(page|screen|board|section|module|tab|menu|button|form)\b/i;
const NAV_VERB = /\b(where|how|find|open|go to|get to|see|view)\b/i;

// ── courtesy ─────────────────────────────────────────────────────────────────
// "hi" is the first thing most people type into a chat box. Answering it with
// "I have no offline protocol entry for that" reads as broken, and the worker
// concludes the assistant knows nothing and closes it — before ever asking the
// question it exists to answer. A greeting is not a clinical question, so it is
// answered with an orientation: what this assistant can look up, and three
// questions worth copying.

const GREETING = /^(h+i+|h+e+y+|hell?o+|namaste|namaskar|namaskaram|vanakkam|salaam|help|morning|afternoon|evening|नमस्ते|नमस्कार|हाय|हॅलो|सलाम)$/u;
const THANKS = /^(thanks?|thankyou|thx|ty|dhanyavad|dhanyawad|धन्यवाद|आभार|शुक्रिया)$/u;
/** Words that may sit around a greeting without making it a question. */
const COURTESY_FILLER = /^(you|there|good|very|much|so|a|lot|ok|okay|sir|madam|maam|doctor|dr|bot|assistant|nalammesh|please|pls)$/u;

/**
 * Whether the whole message is a courtesy, and which kind.
 *
 * Deliberately all-or-nothing: every word has to be a greeting, a thanks or
 * harmless filler. "hi, where do I refer a RED case?" is a real question with a
 * greeting attached, and must reach the referral protocol rather than be
 * answered with a menu. An ambiguous plea like "help me" is left unmatched on
 * purpose — the caller's fallback points at a Medical Officer and the helpline,
 * which is the right answer to a phrase that might not be small talk at all.
 */
function courtesyKind(q: string): 'greeting' | 'thanks' | null {
    const words = q
        // \p{M} keeps the combining marks: stripping them alone would turn
        // नमस्ते into a different string of letters and never match.
        .replace(/[^\p{L}\p{M}\s]/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0 || words.length > 4) return null;
    if (!words.every((w) => GREETING.test(w) || THANKS.test(w) || COURTESY_FILLER.test(w))) return null;
    if (words.some((w) => THANKS.test(w))) return 'thanks';
    return words.some((w) => GREETING.test(w)) ? 'greeting' : null;
}

const ALL_TERMS = Array.from(
    new Set(listFacilities().flatMap((f) => [...f.services, ...f.equipment]))
);

/**
 * Whether two words name the same thing, allowing only a plural difference.
 *
 * Substring matching is what made "how do I register a new patient" answer with
 * *Inpatient* Care: "patient" sits inside "inpatient". Confidently answering a
 * different question than the one asked is worse than admitting no match, so
 * the comparison is word-for-word, with the plural tolerated because the
 * directory writes "Ventilators (12)" and staff ask about a ventilator.
 */
function sameWord(a: string, b: string): boolean {
    if (a === b) return true;
    const [short, long] = a.length < b.length ? [a, b] : [b, a];
    return long === `${short}s` || long === `${short}es`;
}

function matchServiceTerms(q: string): string[] {
    const needle = q.toLowerCase();
    const asked = needle.split(/\W+/).filter((w) => w.length > 3);
    return ALL_TERMS.filter((term) => {
        const t = term.toLowerCase();
        if (needle.includes(t)) return true;
        const termWords = t.split(/\W+/).filter(Boolean);
        return t.length > 5 && asked.some((w) => termWords.some((tw) => sameWord(w, tw)));
    });
}

/**
 * The sentences around the data, written in each language. An ASHA reading in
 * Marathi should not get her referral instruction back in English.
 */
const PHRASES = {
    en: {
        availableAt: (what: string) => `${what}: available at`,
        noneHas: (what: string) => `${what}: not listed at any facility in this app.`,
        clinicDays: (tier: string) => `Clinic days at a ${tier}:`,
        clinicDay: (what: string, hours: string, day: string) => `${what}: ${hours}, next on ${day}`,
        clinicToday: (what: string, hours: string) => `${what}: ${hours}, today`,
        stock: 'The current stock position is on the Medicine stock page.',
        stockForPublic: 'The stock position changes during the day. Confirm with the pharmacist of the facility before travelling.',
        open: (screen: string) => `See the ${screen} page.`,
        greetStaff: 'Namaste. Information is available on danger signs, referral, services and equipment of facilities, free services, clinic days and the pages of this app. Examples: “Where do I refer a red case?”, “Which facility has a blood bank?”, “When is the next ANC clinic?”',
        greetPublic: 'Namaste. Information is available on health facilities, clinic days, free services and treatment. Examples: “Which facility has a blood bank?”, “When is the next vaccination day?”, “Is treatment free under Ayushman Bharat?”',
        welcome: 'You are welcome.',
    },
    hi: {
        availableAt: (what: string) => `${what}: यहाँ उपलब्ध`,
        noneHas: (what: string) => `${what}: इस ऐप के किसी केंद्र में दर्ज नहीं।`,
        clinicDays: (tier: string) => `${tier} पर क्लिनिक के सामान्य दिन:`,
        clinicDay: (what: string, hours: string, day: string) => `${what}: ${hours}, अगली बार ${day}`,
        clinicToday: (what: string, hours: string) => `${what}: ${hours}, आज`,
        stock: 'वर्तमान स्टॉक की स्थिति दवा स्टॉक पेज पर है।',
        stockForPublic: 'दवा का स्टॉक दिन में बदलता रहता है। यात्रा से पहले केंद्र के फ़ार्मासिस्ट से पुष्टि करें।',
        open: (screen: string) => `“${screen}” पेज देखें।`,
        greetStaff: 'नमस्ते। खतरे के संकेत, रेफरल, केंद्रों की सेवाओं व उपकरणों, नि:शुल्क सेवाओं, क्लिनिक के दिनों और इस ऐप के पेजों की जानकारी उपलब्ध है। उदाहरण: “RED केस कहाँ रेफर करें?”, “ब्लड बैंक किस केंद्र में है?”, “अगला ANC क्लिनिक कब है?”',
        greetPublic: 'नमस्ते। स्वास्थ्य केंद्रों, क्लिनिक के दिनों, नि:शुल्क सेवाओं और इलाज की जानकारी उपलब्ध है। उदाहरण: “ब्लड बैंक किस केंद्र में है?”, “अगला टीकाकरण दिवस कब है?”, “क्या आयुष्मान भारत में इलाज मुफ़्त है?”',
        welcome: 'धन्यवाद।',
    },
    mr: {
        availableAt: (what: string) => `${what}: येथे उपलब्ध`,
        noneHas: (what: string) => `${what}: या ॲपमधील कोणत्याही संस्थेत नोंद नाही.`,
        clinicDays: (tier: string) => `${tier} मध्ये क्लिनिकचे नेहमीचे दिवस:`,
        clinicDay: (what: string, hours: string, day: string) => `${what}: ${hours}, पुढील वेळी ${day}`,
        clinicToday: (what: string, hours: string) => `${what}: ${hours}, आज`,
        stock: 'सध्याची साठ्याची स्थिती औषध साठा पानावर आहे.',
        stockForPublic: 'औषधांचा साठा दिवसभरात बदलतो. प्रवासापूर्वी संस्थेच्या औषधनिर्मात्यांकडून खात्री करा.',
        open: (screen: string) => `“${screen}” हे पान पाहा.`,
        greetStaff: 'नमस्कार. धोक्याची लक्षणे, संदर्भ, संस्थांच्या सेवा व उपकरणे, मोफत सेवा, क्लिनिकचे दिवस आणि या ॲपमधील पाने यांची माहिती उपलब्ध आहे. उदाहरणे: “RED रुग्ण कुठे पाठवावा?”, “रक्तपेढी कोणत्या केंद्रात आहे?”, “पुढील ANC क्लिनिक कधी आहे?”',
        greetPublic: 'नमस्कार. आरोग्य संस्था, क्लिनिकचे दिवस, मोफत सेवा आणि उपचार यांची माहिती उपलब्ध आहे. उदाहरणे: “रक्तपेढी कोणत्या केंद्रात आहे?”, “पुढील लसीकरण दिवस कधी आहे?”, “आयुष्मान भारतमध्ये उपचार मोफत आहेत का?”',
        welcome: 'धन्यवाद.',
    },
} as const;

/** Where an answer came from, said under it. */
const SOURCES = {
    en: {
        assistant: 'topics covered',
        triage: 'triage rules of this app',
        referral: 'referral rules of this app',
        centres: 'directory of health facilities',
        entitlements: 'National Health Mission and PM-JAY entitlements. Eligibility of a person is not checked here',
        clinicDays: 'usual clinic days by type of facility',
        menu: 'pages of this app',
    },
    hi: {
        assistant: 'उपलब्ध विषय',
        triage: 'इस ऐप के ट्राइएज नियम',
        referral: 'इस ऐप के रेफरल नियम',
        centres: 'स्वास्थ्य केंद्रों की निर्देशिका',
        entitlements: 'राष्ट्रीय स्वास्थ्य मिशन और PM-JAY के अधिकार। किसी व्यक्ति की पात्रता यहाँ नहीं जाँची जाती',
        clinicDays: 'केंद्र के प्रकार के अनुसार क्लिनिक के सामान्य दिन',
        menu: 'इस ऐप के पेज',
    },
    mr: {
        assistant: 'उपलब्ध विषय',
        triage: 'या ॲपचे ट्राइएज नियम',
        referral: 'या ॲपचे संदर्भ नियम',
        centres: 'आरोग्य संस्थांची निर्देशिका',
        entitlements: 'राष्ट्रीय आरोग्य अभियान व PM-JAY चे हक्क. एखाद्या व्यक्तीची पात्रता येथे तपासली जात नाही',
        clinicDays: 'संस्थेच्या प्रकारानुसार क्लिनिकचे नेहमीचे दिवस',
        menu: 'या ॲपमधील पाने',
    },
} as const;

const phrasesFor = (language: Language) => PHRASES[language] ?? PHRASES.en;
const sourcesFor = (language: Language) => SOURCES[language] ?? SOURCES.en;

/**
 * The limits as a list, worst first. The numbers and units are the same in
 * every language, because SpO2, mmHg and mg/dL are what the monitors and the
 * registers read.
 */
function dangerSignText(language: Language): string {
    const t = CLINICAL_THRESHOLDS;
    const say = (en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);
    const red = [
        say(`SpO2 below ${t.spo2.criticalBelow}%`, `SpO2 ${t.spo2.criticalBelow}% से कम`, `SpO2 ${t.spo2.criticalBelow}% पेक्षा कमी`),
        say(`Pulse above ${t.heartRate.criticalAbove}, or below ${t.heartRate.criticalBelow}`, `नाड़ी ${t.heartRate.criticalAbove} से ऊपर, या ${t.heartRate.criticalBelow} से कम`, `नाडी ${t.heartRate.criticalAbove} च्या वर, किंवा ${t.heartRate.criticalBelow} पेक्षा कमी`),
        say(`Systolic BP ${t.systolic.criticalAboveOrEqual} or more, or ${t.systolic.criticalBelowOrEqual} or less`, `ऊपर का बीपी ${t.systolic.criticalAboveOrEqual} या अधिक, या ${t.systolic.criticalBelowOrEqual} या कम`, `वरचा बीपी ${t.systolic.criticalAboveOrEqual} किंवा जास्त, किंवा ${t.systolic.criticalBelowOrEqual} किंवा कमी`),
        say(`Diastolic BP ${t.diastolic.criticalAboveOrEqual} or more`, `नीचे का बीपी ${t.diastolic.criticalAboveOrEqual} या अधिक`, `खालचा बीपी ${t.diastolic.criticalAboveOrEqual} किंवा जास्त`),
        say(`Respiratory rate ${t.respiratoryRate.criticalAboveOrEqual} or more per minute, or ${t.respiratoryRate.criticalBelowOrEqual} or less`, `श्वसन दर ${t.respiratoryRate.criticalAboveOrEqual} या अधिक प्रति मिनट, या ${t.respiratoryRate.criticalBelowOrEqual} या कम`, `श्वसन दर ${t.respiratoryRate.criticalAboveOrEqual} किंवा जास्त प्रति मिनिट, किंवा ${t.respiratoryRate.criticalBelowOrEqual} किंवा कमी`),
        say(`Blood sugar ${t.glucose.criticalAboveOrEqual} mg/dL or more, or ${t.glucose.criticalBelowOrEqual} or less`, `शुगर ${t.glucose.criticalAboveOrEqual} mg/dL या अधिक, या ${t.glucose.criticalBelowOrEqual} या कम`, `साखर ${t.glucose.criticalAboveOrEqual} mg/dL किंवा जास्त, किंवा ${t.glucose.criticalBelowOrEqual} किंवा कमी`),
        say('Responds only to pain, or not at all', 'केवल दर्द पर प्रतिक्रिया, या कोई प्रतिक्रिया नहीं', 'फक्त वेदनेला प्रतिसाद, किंवा प्रतिसाद नाही'),
    ];
    const yellow = [
        say(`SpO2 below ${t.spo2.cautionBelow}%`, `SpO2 ${t.spo2.cautionBelow}% से कम`, `SpO2 ${t.spo2.cautionBelow}% पेक्षा कमी`),
        say(`Pulse above ${t.heartRate.cautionAbove}`, `नाड़ी ${t.heartRate.cautionAbove} से ऊपर`, `नाडी ${t.heartRate.cautionAbove} च्या वर`),
        say(`Systolic BP ${t.systolic.cautionAboveOrEqual} or more, or diastolic ${t.diastolic.cautionAboveOrEqual} or more`, `ऊपर का बीपी ${t.systolic.cautionAboveOrEqual} या अधिक, या नीचे का ${t.diastolic.cautionAboveOrEqual} या अधिक`, `वरचा बीपी ${t.systolic.cautionAboveOrEqual} किंवा जास्त, किंवा खालचा ${t.diastolic.cautionAboveOrEqual} किंवा जास्त`),
        say(`Respiratory rate ${t.respiratoryRate.cautionAboveOrEqual} or more per minute`, `श्वसन दर ${t.respiratoryRate.cautionAboveOrEqual} या अधिक प्रति मिनट`, `श्वसन दर ${t.respiratoryRate.cautionAboveOrEqual} किंवा जास्त प्रति मिनिट`),
        say(`Temperature ${t.temperature.cautionAboveOrEqual}°F or more`, `तापमान ${t.temperature.cautionAboveOrEqual}°F या अधिक`, `तापमान ${t.temperature.cautionAboveOrEqual}°F किंवा जास्त`),
        say(`Blood sugar ${t.glucose.cautionAboveOrEqual} mg/dL or more`, `शुगर ${t.glucose.cautionAboveOrEqual} mg/dL या अधिक`, `साखर ${t.glucose.cautionAboveOrEqual} mg/dL किंवा जास्त`),
    ];
    return [
        `**${say('Red', 'लाल', 'लाल')}** ${say('(any one of the following). Refer immediately.', '(इनमें से कोई एक)। तुरंत रेफर करें।', '(यापैकी कोणतेही एक). तत्काळ संदर्भित करा.')}`,
        ...red.map(line => `- ${line}`),
        '',
        `**${say('Yellow', 'पीला', 'पिवळा')}** ${say('(any one of the following). Early consultation with a Medical Officer.', '(इनमें से कोई एक)। चिकित्सा अधिकारी से शीघ्र परामर्श।', '(यापैकी कोणतेही एक). वैद्यकीय अधिकाऱ्यांचा लवकर सल्ला.')}`,
        ...yellow.map(line => `- ${line}`),
        '',
        say('A danger sign raises the triage level and never lowers it.', 'खतरे का संकेत ट्राइएज स्तर बढ़ाता है, घटाता कभी नहीं।', 'धोक्याचे लक्षण ट्राइएज पातळी वाढवते, कमी कधीच करत नाही.'),
    ].join('\n');
}

/** "Ventilators (12)" is how the record counts them; the answer names them. */
const plainTerm = (term: string, language: Language) => serviceName(term, language).replace(/\s*\(\d+\)$/, '');

const INTENTS: Intent[] = [
    {
        name: 'courtesy',
        // No keywords: a bare greeting is recognised by shape alone. Anything
        // with a real question in it fails courtesyKind() and never gets here.
        keywords: [],
        match: (q) => courtesyKind(q) !== null,
        resolve: (q, ctx) => {
            const p = phrasesFor(ctx.language);
            const kind = courtesyKind(q);
            if (kind === null) return null;
            return {
                // The same facts either way; a visitor is not offered the staff
                // screens they have no login for.
                text: kind === 'thanks' ? p.welcome : ctx.role ? p.greetStaff : p.greetPublic,
                source: sourcesFor(ctx.language).assistant,
                confidence: 'high',
                pointer: true,
            };
        },
    },
    {
        name: 'danger-signs',
        keywords: ['danger sign', 'threshold', 'critical value', 'red flag', 'spo2', 'oxygen', 'heart rate', 'pulse', 'blood pressure', 'bp ', 'respiratory rate', 'breathing rate', 'glucose', 'sugar level', 'fever', 'temperature', 'vitals mean', 'when to refer', 'when is a patient red', 'iphs threshold'],
        resolve: (_q, ctx) => ({
            text: dangerSignText(ctx.language),
            source: sourcesFor(ctx.language).triage,
            confidence: 'high',
        }),
    },
    {
        name: 'referral-routing',
        keywords: ['where do i send', 'where should i refer', 'refer this patient', 'which facility for', 'send the patient', 'refer red', 'refer yellow', 'refer green', 'first referral unit', 'fru'],
        // Either "send/refer … where", or a destination question about a case
        // whose urgency is named ("which hospital for an emergency case").
        // The second branch needs a person as well as an urgency, so "which
        // facility has an emergency department" stays a directory lookup
        // instead of being answered with the triage-routing protocol.
        match: (q) =>
            (REFERRAL_VERB.test(q) && DESTINATION.test(q)) ||
            ((DESTINATION.test(q) || TIER.test(q)) && detectPriority(q) !== null && CASE_NOUN.test(q)),
        resolve: (q, ctx) => {
            const priority = detectPriority(q) ?? 'RED';
            return {
                text: localize(referralGuidance(priority).action, ctx.language),
                source: sourcesFor(ctx.language).referral,
                confidence: detectPriority(q) ? 'high' : 'medium',
            };
        },
    },
    {
        name: 'facility-service-lookup',
        keywords: ['which facility has', 'where can i get', 'who has a', 'does the phc have', 'does the chc have', 'nearest facility with', 'blood bank', 'dialysis', 'ct scan', 'icu', 'ventilator', 'x-ray', 'ultrasound', 'surgery', 'ambulance available'],
        // Only a service named in full counts as structural. A single shared
        // word is too weak — "what medicines are in stock" overlaps the service
        // "General Medicine" but is a stock question, not a directory one.
        // The other way in is a care need by its everyday name, "X-ray" or
        // "रक्तपेढी", asked about with a "where" or a "which".
        match: (q) => ALL_TERMS.some((t) => t.length > 4 && q.includes(t.toLowerCase())) || (DESTINATION.test(q) && needNamedIn(q) !== undefined),
        resolve: (q, ctx) => {
            const need = needNamedIn(q);
            const term = matchServiceTerms(q)[0];
            if (!need && !term) return null;
            const p = phrasesFor(ctx.language);
            const matches = need ? listFacilities().filter(f => meetsNeed(f, need)) : findFacilitiesByService(term);
            const what = need ? need.label[ctx.language] : plainTerm(term, ctx.language);
            const source = sourcesFor(ctx.language).centres;
            if (matches.length === 0) return { text: p.noneHas(what), source, confidence: 'medium' };
            return {
                text: [p.availableAt(what), ...matches.map(f => `- ${localize(f.title, ctx.language)}`)].join('\n'),
                source,
                confidence: 'high',
                link: linkTo('/facilities', ctx),
            };
        },
    },
    {
        name: 'entitlements',
        keywords: ['pmjay', 'ayushman', 'abha', 'free medicine', 'free of cost', 'scheme', 'entitlement', 'jsy', 'janani suraksha', 'is it free', 'do i have to pay', 'आयुष्मान', 'मुफ़्त', 'मुफ्त', 'मोफत', 'योजना'],
        resolve: (q, ctx) => {
            // PMJAY pays for treatment in a hospital, so a question about it is
            // answered for one; the rest is free from the Sub-Centre up.
            const tier = detectTier(q) ?? (/pmjay|ayushman bharat|jan arogya|आयुष्मान भारत|जन आरोग्य/.test(q) ? 'DH' : 'PHC');
            const e = entitlementsAt(tier);
            return {
                text: e.lines.map(line => `- **${localize(line.what, ctx.language)}:** ${localize(line, ctx.language)}`).join('\n'),
                source: sourcesFor(ctx.language).entitlements,
                confidence: detectTier(q) ? 'high' : 'medium',
                link: linkTo('/services-info', ctx),
            };
        },
    },
    {
        name: 'schedule',
        keywords: ['clinic day', 'immunisation day', 'immunization day', 'anc day', 'vhnd', 'when is the next', 'camp day', 'ncd screening day', 'specialist visit'],
        match: (q) => WHEN.test(q) && SCHEDULE_SUBJECT.test(q),
        resolve: (q, ctx) => {
            const tier = detectTier(q) ?? 'PHC';
            const s = scheduleAt(tier);
            const p = phrasesFor(ctx.language);
            const today = new Date().toDateString();
            const lines = s.entries.map(e => {
                const what = localize(e.label, ctx.language);
                const hours = clinicHours(e.time, ctx.language);
                return `- ${e.next.toDateString() === today ? p.clinicToday(what, hours) : p.clinicDay(what, hours, weekday(e.next, ctx.language))}`;
            });
            return {
                text: [p.clinicDays(tier), ...lines].join('\n'),
                source: sourcesFor(ctx.language).clinicDays,
                confidence: detectTier(q) ? 'high' : 'medium',
            };
        },
    },
    {
        name: 'medicine-stock',
        keywords: ['medicine stock', 'medicine available', 'out of stock', 'do we have', 'essential medicine', 'drug available'],
        match: (q) => MEDICINE_NOUN.test(q) && AVAILABILITY.test(q),
        resolve: (_q, ctx) => {
            const p = phrasesFor(ctx.language);
            const link = linkTo('/medicine', ctx);
            return { text: link ? p.stock : p.stockForPublic, source: sourcesFor(ctx.language).menu, confidence: 'medium', link, pointer: true };
        },
    },
    {
        name: 'app-navigation',
        keywords: ['how do i', 'where do i log', 'where is the', 'how to register', 'how to add', 'how to view', 'where can i see', 'navigate to', 'which screen'],
        match: (q) => NAV_VERB.test(q) && NAV_NOUN.test(q),
        resolve: (q, ctx) => {
            // The screen whose name shares the most words with the question.
            const asked = new Set(q.toLowerCase().split(/[^a-z0-9]+/));
            const ranked = routesForRole(ctx.role)
                .map(route => ({ route, shared: route.words.filter(word => asked.has(word)).length }))
                .sort((a, b) => b.shared - a.shared);
            const hit = ranked[0]?.shared ? ranked[0].route : null;
            if (!hit) return null;
            const label = localize(hit.label, ctx.language);
            return {
                text: phrasesFor(ctx.language).open(label),
                source: sourcesFor(ctx.language).menu,
                confidence: 'high',
                link: { href: hit.path, label },
                pointer: true,
            };
        },
    },
];

/** A link to a screen, where this reader may open it. */
function linkTo(path: string, ctx: RetrieveContext): ChatAnswer['link'] {
    const route = routesForRole(ctx.role).find(r => r.path === path);
    return route && { href: path, label: localize(route.label, ctx.language) };
}

const MIN_KEYWORD_HITS = 1;

/**
 * Scores every intent's keyword list against the question and resolves the
 * best match. Returns null when nothing scores — the caller should not
 * present a low-confidence guess as fact.
 */
export function retrieveOffline(question: string, ctx: RetrieveContext): ChatAnswer | null {
    const q = question.toLowerCase().trim();
    if (!q) return null;

    let best: { intent: Intent; hits: number } | null = null;
    for (const intent of INTENTS) {
        const keywordHits = intent.keywords.filter((kw) => q.includes(kw)).length;
        const hits = keywordHits + (intent.match?.(q) ? MATCH_WEIGHT : 0);
        if (hits >= MIN_KEYWORD_HITS && (!best || hits > best.hits)) {
            best = { intent, hits };
        }
    }
    if (!best) return null;
    // An intent may still decline (no such service, no such screen). Falling
    // through to the next-best intent would answer a different question than
    // the one asked, so the caller is told plainly that nothing matched.
    return best.intent.resolve(q, ctx);
}
