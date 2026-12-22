/**
 * Pre-arrival readiness — what the receiving facility should have ready.
 *
 * This is the point of uploading records at all. A referral tells a district
 * hospital that someone is coming; the record behind it tells them *what to set
 * up* before the ambulance doors open. The difference is a warmer that is
 * already at temperature versus one switched on after the baby arrives.
 *
 * Three rules govern everything below.
 *
 *   1. **Preparation, never prescription.** Every item names a thing to make
 *      ready — a bay, a machine, a tray, a team. Nothing here states a dose, a
 *      route or a rate. The clinician who receives the patient decides
 *      treatment; this list only means they are not hunting for equipment while
 *      deciding. Where a protocol drug is unavoidable (magnesium sulphate for
 *      eclampsia) it is named as a tray to prepare, with no quantity.
 *
 *   2. **Over-preparing is the safe error.** A rule fires on the *suspicion*,
 *      not the confirmed diagnosis, and missing data escalates rather than
 *      clears: a RED referral whose patient record has not arrived still yields
 *      the resuscitation set, because the alternative is a board that looks
 *      calm because it knows nothing.
 *
 *   3. **A gap is stated, never implied.** Cross-referencing what the facility
 *      actually has is only useful if "we could not tell" is distinguishable
 *      from "they have it". Hence the three-state readiness below — an unknown
 *      facility yields UNKNOWN for every item, never a reassuring tick.
 *
 * All of this runs on the device. The district service stores records and hands
 * them back; it holds no clinical logic, so a rule fixed here is fixed for every
 * facility on the next page load rather than on the next backend deployment.
 *
 * Verified by scripts/verify-equipment.mts.
 */

import type { Facility } from '@/types/facility';
import type { HighRiskFlag, Patient, ReferralRecord, TriageStatus } from '@/types/patient';
import type { EquipmentKind } from '@/types/resources';
import type { Language } from '@/stores/languageStore';
import { COLOUR_RANK, colourForPatient, colourForPriority } from './priority';

/** How soon the item has to be in place. */
export type NeedUrgency = 'IMMEDIATE' | 'ON_ARRIVAL';

export interface EquipmentNeed {
    /** Stable key; also the de-duplication identity. */
    id: string;
    label: string;
    /** Why this fired, in the receiving clinician's terms. Always shown. */
    reason: string;
    urgency: NeedUrgency;
    /**
     * Patterns that mean "this facility already has it", tested against the
     * facility's equipment and services lines together. Several alternatives
     * because the same capability is written differently at every tier —
     * "Radiant Warmers" at a CHC, "Newborn Stabilization Unit (NBSU)" at an SDH.
     */
    match: RegExp[];
}

/** Whether the receiving facility can meet a need. */
export type ReadinessState = 'READY' | 'GAP' | 'UNKNOWN';

export interface ReadinessItem {
    need: EquipmentNeed;
    state: ReadinessState;
    /** The facility line that satisfied it, for the "how do you know" question. */
    matchedOn?: string;
    /** How many the centre reports working now, for the equipment it reports on. */
    working?: { working: number; units: number };
}

/** What a centre says of its own equipment today (lib/capacity/availability.ts). */
export type ReportedEquipment = Partial<Record<EquipmentKind, { working: number; units: number }>>;

export interface ReadinessReport {
    items: ReadinessItem[];
    gaps: number;
    unknowns: number;
    /**
     * True when the patient record has not reached the cloud yet, so this list
     * was derived from the referral alone. The UI must say so — a short list
     * because there is little data looks identical to a short list because the
     * patient is stable.
     */
    fromReferralOnly: boolean;
}

// ── the catalogue ────────────────────────────────────────────────────────────
// Kept as one table so the whole clinical surface of this feature is readable in
// one screen. `reason` is filled in by the rule that fires it, because the same
// item is needed for different reasons (oxygen for hypoxia, oxygen for shock).

type Words = Record<Language, string>;
type NeedSpec = Omit<EquipmentNeed, 'reason' | 'label'> & { label: Words };

const N = {
    RESUS_BAY: {
        id: 'resus-bay',
        label: { en: 'Resuscitation bay, emergency team standing by', hi: 'रिससिटेशन बे, आपातकालीन टीम तैयार', mr: 'पुनरुज्जीवन कक्ष, आपत्कालीन पथक सज्ज' },
        urgency: 'IMMEDIATE',
        match: [/24x7 emergency/i, /emergency (care|bay|room)/i, /casualty/i],
    },
    OXYGEN: {
        id: 'oxygen',
        label: { en: 'Oxygen point, with mask or concentrator', hi: 'ऑक्सीजन पॉइंट, मास्क या कंसंट्रेटर के साथ', mr: 'ऑक्सिजन पॉइंट, मास्क किंवा कॉन्सन्ट्रेटरसह' },
        urgency: 'IMMEDIATE',
        match: [/oxygen/i],
    },
    AIRWAY: {
        id: 'airway',
        label: { en: 'Airway kit, suction, and a ventilator on standby', hi: 'एयरवे किट, सक्शन, और वेंटिलेटर तैयार', mr: 'एअरवे किट, सक्शन, आणि व्हेंटिलेटर सज्ज' },
        urgency: 'IMMEDIATE',
        match: [/ventilator/i, /suction/i, /anaesthe/i],
    },
    MONITOR: {
        id: 'monitor',
        label: { en: 'Multi-para monitor or pulse oximeter at the bedside', hi: 'बिस्तर के पास मल्टीपैरा मॉनिटर या पल्स ऑक्सीमीटर', mr: 'खाटेजवळ मल्टीपॅरा मॉनिटर किंवा पल्स ऑक्सिमीटर' },
        urgency: 'IMMEDIATE',
        // A ventilated or intensive-care bed is never run without monitoring, so
        // those lines count — otherwise a District Hospital with twelve
        // ventilators reads as having no monitor, and a true gap elsewhere gets
        // lost among false ones.
        match: [/monitor/i, /oximeter/i, /multi-?para/i, /ventilator/i, /\bicu\b/i, /intensive care/i, /sncu/i],
    },
    IV_ACCESS: {
        id: 'iv-access',
        label: { en: 'Large-bore IV access and warmed IV fluids', hi: 'बड़ी IV लाइन और गर्म IV द्रव', mr: 'मोठी IV लाइन आणि कोमट IV द्रव' },
        urgency: 'IMMEDIATE',
        match: [/iv fluid/i, /infusion/i, /emergency care/i, /24x7 emergency/i],
    },
    /** The same line of the list without the warmer, for a patient who is not bleeding or in shock. */
    IV_FLUIDS: {
        id: 'iv-access',
        label: { en: 'IV access and IV fluids', hi: 'IV लाइन और IV द्रव', mr: 'IV लाइन आणि IV द्रव' },
        urgency: 'IMMEDIATE',
        match: [/iv fluid/i, /infusion/i, /emergency care/i, /24x7 emergency/i],
    },
    BLOOD: {
        id: 'blood',
        label: { en: 'Blood bank told, for group and cross-match', hi: 'ब्लड बैंक को सूचना, ग्रुप और क्रॉस-मैच के लिए', mr: 'रक्तपेढीला कळवले, गट आणि क्रॉस-मॅचसाठी' },
        urgency: 'IMMEDIATE',
        match: [/blood bank/i, /blood storage/i],
    },
    ECG_DEFIB: {
        id: 'ecg-defib',
        label: { en: 'ECG machine and defibrillator at the bedside', hi: 'बिस्तर के पास ईसीजी मशीन और डिफ़िब्रिलेटर', mr: 'खाटेजवळ ईसीजी यंत्र आणि डिफिब्रिलेटर' },
        urgency: 'IMMEDIATE',
        match: [/ecg/i, /defibrillat/i],
    },
    ECLAMPSIA_TRAY: {
        id: 'eclampsia-tray',
        label: { en: 'Eclampsia tray: magnesium sulphate protocol, catheter, reflex chart', hi: 'एक्लेम्पसिया ट्रे: मैग्नीशियम सल्फ़ेट प्रोटोकॉल, कैथेटर, रिफ़्लेक्स चार्ट', mr: 'एक्लॅम्पसिया ट्रे: मॅग्नेशियम सल्फेट प्रोटोकॉल, कॅथेटर, रिफ्लेक्स तक्ता' },
        urgency: 'IMMEDIATE',
        match: [/cemonc/i, /emergency obstetric/i, /obstetric/i],
    },
    OBSTETRIC_THEATRE: {
        id: 'obstetric-theatre',
        label: { en: 'Obstetric theatre and CEmONC team on call', hi: 'प्रसूति ऑपरेशन थिएटर और CEmONC टीम तैयार', mr: 'प्रसूती शस्त्रक्रियागृह आणि CEmONC पथक सज्ज' },
        urgency: 'IMMEDIATE',
        match: [/cemonc/i, /emergency obstetric/i, /general surgery/i, /obstetric/i, /first referral unit/i],
    },
    LABOUR_ROOM: {
        id: 'labour-room',
        label: { en: 'Labour room and delivery kit', hi: 'प्रसव कक्ष और डिलीवरी किट', mr: 'प्रसूती कक्ष आणि डिलिव्हरी किट' },
        urgency: 'ON_ARRIVAL',
        match: [/delivery/i, /labour/i, /bemonc/i, /cemonc/i, /obstetric/i],
    },
    RADIANT_WARMER: {
        id: 'radiant-warmer',
        label: { en: 'Radiant warmer switched on in the newborn corner', hi: 'नवजात कोने में रेडिएंट वार्मर चालू', mr: 'नवजात कोपऱ्यातील रेडियंट वॉर्मर चालू' },
        urgency: 'IMMEDIATE',
        match: [/radiant warmer/i, /newborn/i, /nbsu/i, /sncu/i, /phototherapy/i],
    },
    NEBULISER: {
        id: 'nebuliser',
        label: { en: 'Nebuliser', hi: 'नेबुलाइज़र', mr: 'नेब्युलायझर' },
        urgency: 'ON_ARRIVAL',
        match: [/nebuli/i],
    },
    GLUCOSE: {
        id: 'glucose',
        label: { en: 'Glucometer, with the dextrose and insulin trolley', hi: 'ग्लूकोमीटर, डेक्सट्रोज़ और इंसुलिन ट्रॉली के साथ', mr: 'ग्लुकोमीटर, डेक्स्ट्रोज आणि इन्सुलिन ट्रॉलीसह' },
        urgency: 'IMMEDIATE',
        match: [/glucomet/i, /biochemistry/i, /lab analyzer/i, /routine diagnostics/i, /basic lab/i],
    },
    XRAY: {
        id: 'xray',
        label: { en: 'X-ray on standby', hi: 'एक्स-रे तैयार', mr: 'एक्स-रे सज्ज' },
        urgency: 'ON_ARRIVAL',
        match: [/x-?ray/i],
    },
    CT: {
        id: 'ct',
        label: { en: 'CT scanner slot held open', hi: 'सीटी स्कैन का समय ख़ाली रखा हुआ', mr: 'सीटी स्कॅनची वेळ राखून ठेवलेली' },
        urgency: 'IMMEDIATE',
        match: [/ct scan/i, /ct scanner/i],
    },
    ULTRASOUND: {
        id: 'ultrasound',
        label: { en: 'Ultrasound at the bedside', hi: 'बिस्तर के पास अल्ट्रासाउंड', mr: 'खाटेजवळ अल्ट्रासाऊंड' },
        urgency: 'ON_ARRIVAL',
        match: [/ultrasound/i, /doppler/i],
    },
    TRAUMA_SET: {
        id: 'trauma-set',
        label: { en: 'Trauma set: splints, collar, dressing and suture tray', hi: 'ट्रॉमा सेट: स्प्लिंट, कॉलर, ड्रेसिंग और टाँका ट्रे', mr: 'ट्रॉमा संच: स्प्लिंट, कॉलर, ड्रेसिंग आणि टाके ट्रे' },
        urgency: 'IMMEDIATE',
        match: [/general surgery/i, /orthoped/i, /24x7 emergency/i, /emergency care/i],
    },
    ANTIVENOM: {
        id: 'antivenom',
        label: { en: 'Anti-snake-venom stock checked, with an airway kit beside it', hi: 'सर्प विषरोधी (ASV) स्टॉक जाँचा हुआ, पास में एयरवे किट', mr: 'सर्पविषरोधक (ASV) साठा तपासलेला, शेजारी एअरवे किट' },
        urgency: 'IMMEDIATE',
        match: [/anti-?snake/i, /asv\b/i, /24x7 emergency/i],
    },
    POISONING_KIT: {
        id: 'poisoning-kit',
        label: { en: 'Poisoning corner: lavage set and activated charcoal', hi: 'विषाक्तता कोना: लैवाज सेट और एक्टिवेटेड चारकोल', mr: 'विषबाधा कोपरा: लॅव्हाज संच आणि ॲक्टिव्हेटेड चारकोल' },
        urgency: 'IMMEDIATE',
        match: [/24x7 emergency/i, /emergency care/i, /casualty/i],
    },
    SEIZURE_TRAY: {
        id: 'seizure-tray',
        label: { en: 'Anticonvulsant tray and padded bed', hi: 'दौरे की दवाओं की ट्रे और गद्देदार बिस्तर', mr: 'आकडीवरील औषधांचा ट्रे आणि गादीची खाट' },
        urgency: 'IMMEDIATE',
        match: [/24x7 emergency/i, /emergency care/i, /general medicine/i],
    },
    BURN_CARE: {
        id: 'burn-care',
        label: { en: 'Burns dressing set and fluid chart', hi: 'जलने की ड्रेसिंग का सेट और द्रव चार्ट', mr: 'भाजल्याच्या ड्रेसिंगचा संच आणि द्रव तक्ता' },
        urgency: 'IMMEDIATE',
        match: [/burn/i, /general surgery/i, /24x7 emergency/i],
    },
    REHYDRATION: {
        id: 'rehydration',
        label: { en: 'ORS corner and an IV rehydration line', hi: 'ORS कोना और IV रिहाइड्रेशन लाइन', mr: 'ORS कोपरा आणि IV रिहायड्रेशन लाइन' },
        urgency: 'ON_ARRIVAL',
        match: [/rehydration/i, /ors/i, /iv fluid/i, /inpatient/i],
    },
    ISOLATION: {
        id: 'isolation',
        label: { en: 'Airborne-isolation bed, and N95 masks for staff', hi: 'आइसोलेशन बिस्तर, और स्टाफ़ के लिए N95 मास्क', mr: 'विलगीकरण खाट, आणि कर्मचाऱ्यांसाठी N95 मास्क' },
        urgency: 'ON_ARRIVAL',
        match: [/isolation/i, /\btb\b/i, /tuberculosis/i, /dots/i],
    },
    NUTRITION: {
        id: 'nutrition',
        label: { en: 'Nutrition corner: MUAC tape, weighing scale, therapeutic feeds', hi: 'पोषण कोना: MUAC टेप, वज़न मशीन, चिकित्सीय आहार', mr: 'पोषण कोपरा: MUAC टेप, वजनकाटा, उपचारात्मक आहार' },
        urgency: 'ON_ARRIVAL',
        match: [/nutrition/i, /muac/i, /nrc\b/i, /malnutrition/i, /pediatric/i],
    },
    PAEDIATRIC_BED: {
        id: 'paediatric-bed',
        label: { en: 'Child’s bed, with child-sized airway and IV sets', hi: 'बच्चे का बिस्तर, बच्चों के नाप के एयरवे और IV सेट के साथ', mr: 'मुलांची खाट, मुलांच्या मापाचे एअरवे आणि IV संचांसह' },
        urgency: 'ON_ARRIVAL',
        match: [/pediatric/i, /paediatric/i, /sncu/i, /child/i],
    },
    BP_REVIEW: {
        id: 'bp-review',
        label: { en: 'BP chart, and the duty physician to review the BP medicines', hi: 'BP चार्ट, और ड्यूटी डॉक्टर से BP दवाओं की समीक्षा', mr: 'BP तक्ता, आणि ड्युटी डॉक्टरांकडून BP औषधांचा आढावा' },
        urgency: 'ON_ARRIVAL',
        match: [/general medicine/i, /ncd/i, /opd/i, /inpatient/i],
    },
} satisfies Record<string, NeedSpec>;

// ── rules ────────────────────────────────────────────────────────────────────

/** Collects needs without duplicating them; the first reason given wins. */
class NeedSet {
    private readonly byId = new Map<string, EquipmentNeed>();

    constructor(private readonly language: Language) {}

    add(spec: NeedSpec, reason: Words): void {
        const existing = this.byId.get(spec.id);
        if (existing) {
            // Same item, second reason. Keep the earlier wording but never let a
            // later ON_ARRIVAL rule relax an IMMEDIATE one.
            if (spec.urgency === 'IMMEDIATE') existing.urgency = 'IMMEDIATE';
            return;
        }
        this.byId.set(spec.id, { ...spec, label: spec.label[this.language], reason: reason[this.language] });
    }

    list(): EquipmentNeed[] {
        // IMMEDIATE first, then stable insertion order within each band, so the
        // top of the printed list is what has to exist before the doors open.
        const all = [...this.byId.values()];
        return [
            ...all.filter((n) => n.urgency === 'IMMEDIATE'),
            ...all.filter((n) => n.urgency === 'ON_ARRIVAL'),
        ];
    }
}

/** The same few words in the three languages: "Bleeding reported". */
const w = (en: string, hi: string, mr: string): Words => ({ en, hi, mr });

const INJURY = w('Injury in the referral', 'रेफरल में चोट का ज़िक्र', 'संदर्भात दुखापतीचा उल्लेख');
const BLEEDING = w('Bleeding reported', 'रक्तस्राव बताया गया', 'रक्तस्त्राव सांगितला आहे');
const STROKE = w('Stroke or altered consciousness', 'लकवा या होश में बदलाव', 'पक्षाघात किंवा शुद्धीत बदल');
const CONVULSION = w('Convulsion reported', 'दौरा बताया गया', 'आकडी आल्याचे सांगितले आहे');
const POISONING = w('Poisoning or overdose reported', 'ज़हर या ओवरडोज़ बताया गया', 'विषबाधा किंवा अतिमात्रा सांगितली आहे');
const BURN = w('Burn reported', 'जलना बताया गया', 'भाजल्याचे सांगितले आहे');
const BREATHING = w('Breathing trouble reported', 'साँस की तकलीफ़ बताई गई', 'श्वासाचा त्रास सांगितला आहे');

/** Keyword rules over the free-text complaint, reason and clinical summary. */
const TEXT_RULES: Array<{ pattern: RegExp; needs: Array<[NeedSpec, Words]> }> = [
    {
        pattern: /trauma|accident|rta\b|fall|fracture|crush|head injury|road traffic/i,
        needs: [
            [N.TRAUMA_SET, INJURY],
            [N.XRAY, INJURY],
            [N.BLOOD, w('Injury, may need blood', 'चोट, ख़ून लग सकता है', 'दुखापत, रक्त लागू शकते')],
        ],
    },
    {
        pattern: /bleed|haemorrhage|hemorrhage|pph\b|blood loss/i,
        needs: [
            [N.BLOOD, BLEEDING],
            [N.IV_ACCESS, BLEEDING],
        ],
    },
    {
        pattern: /chest pain|cardiac|heart attack|mi\b|angina|palpitation/i,
        needs: [[N.ECG_DEFIB, w('Heart symptoms in the referral', 'रेफरल में हृदय के लक्षण', 'संदर्भात हृदयाची लक्षणे')]],
    },
    {
        pattern: /stroke|paralysis|hemiplegia|slurred speech|facial droop|unconscious/i,
        needs: [
            [N.CT, STROKE],
            [N.AIRWAY, STROKE],
        ],
    },
    {
        pattern: /seizure|convulsion|fit\b|eclampsia|epilep/i,
        needs: [
            [N.SEIZURE_TRAY, CONVULSION],
            [N.AIRWAY, CONVULSION],
        ],
    },
    {
        pattern: /snake|scorpion|sting|envenom/i,
        needs: [[N.ANTIVENOM, w('Bite or sting reported', 'काटना या डंक बताया गया', 'दंश झाल्याचे सांगितले आहे')]],
    },
    {
        pattern: /poison|pesticide|organophosph|overdose|ingest/i,
        needs: [
            [N.POISONING_KIT, POISONING],
            [N.AIRWAY, POISONING],
        ],
    },
    {
        pattern: /burn|scald|flame/i,
        needs: [
            [N.BURN_CARE, BURN],
            [N.IV_ACCESS, BURN],
        ],
    },
    {
        pattern: /diarrh|vomit|dehydrat|cholera|gastroenter/i,
        needs: [[N.REHYDRATION, w('Fluid loss reported', 'शरीर में पानी की कमी बताई गई', 'शरीरातील पाणी कमी झाल्याचे सांगितले आहे')]],
    },
    {
        pattern: /asthma|wheez|breathless|respiratory distress|copd|pneumonia/i,
        needs: [
            [N.NEBULISER, BREATHING],
            [N.OXYGEN, BREATHING],
        ],
    },
    {
        pattern: /\btb\b|tuberculosis|koch|haemoptysis|hemoptysis/i,
        needs: [[N.ISOLATION, w('Possible TB, to protect the ward and staff', 'TB की संभावना, वार्ड और स्टाफ़ की सुरक्षा के लिए', 'TB ची शक्यता, विभाग आणि कर्मचाऱ्यांच्या सुरक्षेसाठी')]],
    },
    {
        pattern: /labour|labor pain|delivery|obstructed|breech|antenatal|pregnan|gestation/i,
        needs: [[N.LABOUR_ROOM, w('Pregnancy or labour in the referral', 'रेफरल में गर्भ या प्रसव का ज़िक्र', 'संदर्भात गर्भधारणा किंवा प्रसूतीचा उल्लेख')]],
    },
    {
        pattern: /newborn|neonat|preterm|baby|infant/i,
        needs: [[N.RADIANT_WARMER, w('Newborn or preterm baby', 'नवजात या समय से पहले जन्मा शिशु', 'नवजात किंवा अकाली जन्मलेले बाळ')]],
    },
];

const FLAG_RULES: Record<HighRiskFlag['type'], Array<[NeedSpec, Words]>> = {
    MATERNAL: [[N.LABOUR_ROOM, w('Registered as a high-risk pregnancy', 'उच्च जोखिम गर्भावस्था दर्ज है', 'अतिजोखमीच्या गरोदरपणाची नोंद आहे')]],
    CHILD_U5: [[N.PAEDIATRIC_BED, w('Registered as a high-risk child under five years', 'पाँच वर्ष से कम आयु के उच्च जोखिम बच्चे के रूप में दर्ज', 'पाच वर्षांखालील अतिजोखमीचे बालक म्हणून नोंद')]],
    MALNUTRITION: [[N.NUTRITION, w('Registered with severe malnutrition', 'गंभीर कुपोषण दर्ज है', 'तीव्र कुपोषणाची नोंद आहे')]],
    TB: [[N.ISOLATION, w('Registered as a TB patient', 'TB मरीज़ के रूप में दर्ज', 'TB रुग्ण म्हणून नोंद')]],
    NCD_DIABETES: [[N.GLUCOSE, w('Registered with diabetes', 'मधुमेह दर्ज है', 'मधुमेहाची नोंद आहे')]],
    NCD_HYPERTENSION: [[N.BP_REVIEW, w('Registered with high blood pressure', 'उच्च रक्तचाप दर्ज है', 'उच्च रक्तदाबाची नोंद आहे')]],
    OTHER: [],
};

/** The more urgent of two triage colours; null means "no opinion". */
function mostUrgent(a: TriageStatus, b: TriageStatus | null): TriageStatus {
    if (!b) return a;
    return COLOUR_RANK[b] < COLOUR_RANK[a] ? b : a;
}

/**
 * What the receiving facility should make ready for this case.
 *
 * `patient` is null when the referral reached the cloud but the record behind it
 * has not yet — a real state, not an error, and the list falls back to what the
 * referral itself says.
 */
export function requiredEquipment(
    referral: Pick<ReferralRecord, 'priority' | 'reason' | 'clinicalSummary'>,
    patient: Patient | null,
    /** The language the labels and reasons are written in. */
    language: Language = 'en'
): EquipmentNeed[] {
    const set = new NeedSet(language);

    // Two opinions exist about how urgent this is: the colour the device
    // assigned the patient, and the priority the referring clinician put on the
    // referral. They can disagree — a patient triaged GREEN at intake who
    // deteriorated is referred EMERGENCY, and the record may be the older of the
    // two. The more urgent one wins, for the same reason the four-to-three
    // mapping rounds up: readiness may be raised by either source, never lowered
    // by one of them.
    const colour: TriageStatus = mostUrgent(
        colourForPriority(referral.priority),
        patient ? colourForPatient(patient) : null
    );

    // 1. Urgency floor. A RED case gets the resuscitation set whatever else is
    //    or is not known about it.
    if (colour === 'RED') {
        const red = w('Emergency patient', 'आपातकालीन मरीज़', 'आपत्कालीन रुग्ण');
        for (const spec of [N.RESUS_BAY, N.OXYGEN, N.MONITOR, N.IV_ACCESS]) set.add(spec, red);
    } else if (colour === 'YELLOW') {
        set.add(N.MONITOR, w('Urgent patient', 'तत्काल मरीज़', 'तातडीचा रुग्ण'));
    }

    // 2. Free text. Read the referral's own words plus, when present, the
    //    complaint recorded on the device.
    const text = [referral.reason, referral.clinicalSummary, patient?.vitals?.injuryType, patient?.notes]
        .filter(Boolean)
        .join(' \n ');
    for (const rule of TEXT_RULES) {
        if (rule.pattern.test(text)) {
            for (const [spec, reason] of rule.needs) set.add(spec, reason);
        }
    }

    // 3. Registered high-risk flags — the longitudinal record, not this episode.
    for (const flag of patient?.highRiskFlags ?? []) {
        for (const [spec, reason] of FLAG_RULES[flag.type] ?? []) set.add(spec, reason);
    }

    // 4. Measured vitals. Last, so a number can escalate an item that the text
    //    already asked for at a lower urgency.
    const v = patient?.vitals;
    if (v) {
        if (typeof v.spo2 === 'number' && v.spo2 > 0) {
            if (v.spo2 < 90) {
                set.add(N.OXYGEN, w(`SpO2 ${v.spo2}%, severely low`, `SpO2 ${v.spo2}%, बहुत कम`, `SpO2 ${v.spo2}%, अतिशय कमी`));
                set.add(N.AIRWAY, w(`SpO2 ${v.spo2}%, may need a ventilator`, `SpO2 ${v.spo2}%, वेंटिलेटर लग सकता है`, `SpO2 ${v.spo2}%, व्हेंटिलेटर लागू शकतो`));
            } else if (v.spo2 < 94) {
                set.add(N.OXYGEN, w(`SpO2 ${v.spo2}%, low`, `SpO2 ${v.spo2}%, कम`, `SpO2 ${v.spo2}%, कमी`));
            }
        }

        const sys = v.bloodPressure?.systolic;
        const dia = v.bloodPressure?.diastolic;
        const bp = `${sys}/${dia}`;
        if (typeof sys === 'number' && sys > 0 && sys < 90) {
            const shock = w(`BP ${bp}, shock`, `BP ${bp}, शॉक`, `BP ${bp}, शॉक`);
            set.add(N.IV_ACCESS, shock);
            set.add(N.MONITOR, shock);
        }
        const severeHypertension =
            (typeof sys === 'number' && sys >= 160) || (typeof dia === 'number' && dia >= 110);
        if (severeHypertension) {
            if (v.isPregnant) {
                set.add(N.ECLAMPSIA_TRAY, w(`BP ${bp} in pregnancy, possible pre-eclampsia`, `गर्भावस्था में BP ${bp}, प्री-एक्लेम्पसिया की संभावना`, `गर्भावस्थेत BP ${bp}, प्री-एक्लॅम्पसियाची शक्यता`));
                set.add(N.OBSTETRIC_THEATRE, w(`BP ${bp} in pregnancy, may need delivery`, `गर्भावस्था में BP ${bp}, प्रसव कराना पड़ सकता है`, `गर्भावस्थेत BP ${bp}, प्रसूती करावी लागू शकते`));
                set.add(N.RADIANT_WARMER, w('Possible pre-eclampsia, the baby may come early', 'प्री-एक्लेम्पसिया की संभावना, शिशु जल्दी आ सकता है', 'प्री-एक्लॅम्पसियाची शक्यता, बाळ लवकर येऊ शकते'));
            } else {
                set.add(N.BP_REVIEW, w(`BP ${bp}, severely high`, `BP ${bp}, बहुत ज़्यादा`, `BP ${bp}, अतिशय जास्त`));
            }
        }

        if (typeof v.heartRate === 'number' && v.heartRate > 0) {
            if (v.heartRate > 120) {
                const fast = w(`Pulse ${v.heartRate} a minute, fast`, `नाड़ी ${v.heartRate} प्रति मिनट, तेज़`, `नाडी ${v.heartRate} प्रति मिनिट, जलद`);
                set.add(N.MONITOR, fast);
                set.add(N.IV_ACCESS, fast);
            } else if (v.heartRate < 50) {
                set.add(N.ECG_DEFIB, w(`Pulse ${v.heartRate} a minute, slow`, `नाड़ी ${v.heartRate} प्रति मिनट, धीमी`, `नाडी ${v.heartRate} प्रति मिनिट, मंद`));
            }
        }

        if (v.consciousness && v.consciousness !== 'ALERT') {
            const response = v.consciousness === 'VOICE'
                ? w('Responds only to voice', 'केवल आवाज़ पर जवाब देता है', 'फक्त आवाजाला प्रतिसाद')
                : v.consciousness === 'PAIN'
                  ? w('Responds only to pain', 'केवल दर्द पर जवाब देता है', 'फक्त वेदनेला प्रतिसाद')
                  : w('Unresponsive', 'कोई जवाब नहीं देता', 'प्रतिसाद नाही');
            set.add(N.AIRWAY, w(`${response.en}, airway at risk`, `${response.hi}, साँस का रास्ता ख़तरे में`, `${response.mr}, श्वसनमार्ग धोक्यात`));
            set.add(N.MONITOR, response);
            set.add(N.GLUCOSE, w('Altered consciousness, rule out low sugar first', 'होश में बदलाव, पहले देखें कि शुगर कम तो नहीं', 'शुद्धीत बदल, आधी साखर कमी नाही ना ते तपासा'));
        }

        if (typeof v.bloodGlucose === 'number' && v.bloodGlucose > 0) {
            const sugar = v.bloodGlucose;
            if (sugar < 70) set.add(N.GLUCOSE, w(`Blood sugar ${sugar} mg/dL, low`, `ब्लड शुगर ${sugar} mg/dL, कम`, `रक्तातील साखर ${sugar} mg/dL, कमी`));
            else if (sugar > 300) set.add(N.GLUCOSE, w(`Blood sugar ${sugar} mg/dL, very high`, `ब्लड शुगर ${sugar} mg/dL, बहुत ज़्यादा`, `रक्तातील साखर ${sugar} mg/dL, खूप जास्त`));
        }

        if (typeof v.respiratoryRate === 'number' && v.respiratoryRate > 24) {
            const fast = w(`Breathing ${v.respiratoryRate} a minute, fast`, `साँस ${v.respiratoryRate} प्रति मिनट, तेज़`, `श्वास ${v.respiratoryRate} प्रति मिनिट, जलद`);
            set.add(N.OXYGEN, fast);
            set.add(N.NEBULISER, fast);
        }

        if (typeof v.temperature === 'number' && v.temperature >= 102) {
            set.add(N.IV_FLUIDS, w(`Temperature ${v.temperature}°F, high fever`, `तापमान ${v.temperature}°F, तेज़ बुखार`, `तापमान ${v.temperature}°F, जास्त ताप`));
        }

        if (v.isPregnant) {
            set.add(N.LABOUR_ROOM, w('Recorded as pregnant', 'गर्भवती दर्ज है', 'गरोदर असल्याची नोंद आहे'));
            set.add(N.ULTRASOUND, w('Pregnant, to check the baby', 'गर्भवती, शिशु की जाँच के लिए', 'गरोदर, बाळाच्या तपासणीसाठी'));
            if (typeof v.gestationalWeeks === 'number' && v.gestationalWeeks > 0 && v.gestationalWeeks < 37) {
                set.add(N.RADIANT_WARMER, w(`${v.gestationalWeeks} weeks pregnant, the baby may come early`, `${v.gestationalWeeks} सप्ताह का गर्भ, शिशु जल्दी आ सकता है`, `${v.gestationalWeeks} आठवड्यांची गरोदर, बाळ लवकर येऊ शकते`));
            }
        }

        if (typeof v.childAgeMonths === 'number' && v.childAgeMonths >= 0 && v.childAgeMonths < 60) {
            set.add(N.PAEDIATRIC_BED, w(`Child aged ${v.childAgeMonths} months`, `${v.childAgeMonths} महीने का बच्चा`, `${v.childAgeMonths} महिन्यांचे मूल`));
        }
    }

    return set.list();
}

// ── cross-referencing the receiving facility ─────────────────────────────────

/** The needs a centre reports on every day. That report beats the list in its record, in both directions. */
const REPORTED_AS: Record<string, EquipmentKind> = {
    [N.OXYGEN.id]: 'OXYGEN',
    [N.XRAY.id]: 'XRAY',
    [N.ULTRASOUND.id]: 'ULTRASOUND',
    [N.BLOOD.id]: 'BLOOD_BANK',
};

/**
 * Judge each need against what the facility is recorded as having.
 *
 * Equipment and services are searched together because the two lists overlap by
 * convention rather than by rule: a blood bank is a "service" at the DH and a
 * "Blood Storage Unit" at the SDH, and either answer means the same thing to an
 * ambulance crew.
 *
 * `facility` is null when the receiving facility is not in this device's copy of
 * the network. Every item then reads UNKNOWN — the honest answer, and the one
 * that makes staff phone ahead instead of assuming.
 */
export function readinessFor(
    needs: EquipmentNeed[],
    facility: Pick<Facility, 'equipment' | 'services'> | null,
    options: { fromReferralOnly?: boolean; reported?: ReportedEquipment } = {}
): ReadinessReport {
    const lines = facility ? [...(facility.equipment ?? []), ...(facility.services ?? [])] : null;

    const items: ReadinessItem[] = needs.map((need) => {
        const line = REPORTED_AS[need.id] && options.reported?.[REPORTED_AS[need.id]];
        if (line) return { need, state: line.working > 0 ? 'READY' : 'GAP', working: { working: line.working, units: line.units } };
        if (!lines) return { need, state: 'UNKNOWN' };
        const hit = lines.find((line) => need.match.some((re) => re.test(line)));
        return hit ? { need, state: 'READY', matchedOn: hit } : { need, state: 'GAP' };
    });

    return {
        items,
        gaps: items.filter((i) => i.state === 'GAP').length,
        unknowns: items.filter((i) => i.state === 'UNKNOWN').length,
        fromReferralOnly: options.fromReferralOnly ?? false,
    };
}

/**
 * The whole derivation in one call, which is what the board uses.
 */
export function prepareFor(
    referral: Pick<ReferralRecord, 'priority' | 'reason' | 'clinicalSummary'>,
    patient: Patient | null,
    facility: Pick<Facility, 'equipment' | 'services'> | null,
    language: Language = 'en',
    reported?: ReportedEquipment
): ReadinessReport {
    return readinessFor(requiredEquipment(referral, patient, language), facility, {
        fromReferralOnly: patient === null,
        reported,
    });
}
