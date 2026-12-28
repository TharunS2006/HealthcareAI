/**
 * What the screens call a referral's states, steps and reasons, in the
 * reader's language. lib/referrals/workflow.ts keeps the English names it
 * writes into notes and refusals; these are only for reading.
 */

import { tellingReport } from '@/lib/referrals/workflow';
import { remarks } from '@/lib/utils/sentences';
import type { Language } from '@/stores/languageStore';
import type { ReferralRecord, Vitals } from '@/types/patient';
import { REJECT_REASON_LABELS, type ReferralAction, type ReferralEvent, type ReferralReport, type ReferralStatus, type RejectReasonCode, type ReportCode, type ReportSource } from '@/types/referral';
import { WARD_LABELS, type WardType } from '@/types/resources';

type Words = Record<Language, string>;

const STATUS: Record<ReferralStatus, Words> = {
    CREATED: { en: 'Not sent', hi: 'भेजा नहीं गया', mr: 'पाठवले नाही' },
    SENT: { en: 'Sent', hi: 'भेजा गया', mr: 'पाठवले' },
    DELIVERED: { en: 'Received', hi: 'प्राप्त', mr: 'प्राप्त' },
    ACKNOWLEDGED: { en: 'Acknowledged', hi: 'पावती मिली', mr: 'पोच मिळाली' },
    ACCEPTED: { en: 'Accepted', hi: 'स्वीकार किया', mr: 'स्वीकारले' },
    REJECTED: { en: 'Rejected', hi: 'अस्वीकार किया', mr: 'नाकारले' },
    PATIENT_ARRIVED: { en: 'Arrived', hi: 'पहुँचा', mr: 'पोहोचला' },
    ADMITTED: { en: 'Admitted', hi: 'भर्ती हुआ', mr: 'दाखल केले' },
    DISCHARGED: { en: 'Discharged', hi: 'छुट्टी मिली', mr: 'डिस्चार्ज दिला' },
};

const ACTION: Record<ReferralAction, Words> = {
    CREATE: { en: 'Referral created', hi: 'रेफरल बना', mr: 'संदर्भ तयार झाला' },
    SEND: { en: 'Sent', hi: 'भेजा गया', mr: 'पाठवले' },
    OPEN: { en: 'Received at the facility', hi: 'केंद्र पर प्राप्त', mr: 'संस्थेत प्राप्त' },
    ACKNOWLEDGE: { en: 'Acknowledged', hi: 'पावती दी', mr: 'पोच दिली' },
    ACCEPT: { en: 'Accepted', hi: 'स्वीकार किया', mr: 'स्वीकारले' },
    REJECT: { en: 'Rejected', hi: 'अस्वीकार किया', mr: 'नाकारले' },
    REROUTE: { en: 'Sent to another facility', hi: 'दूसरे केंद्र को भेजा', mr: 'दुसऱ्या संस्थेकडे पाठवले' },
    DISPATCH: { en: 'Patient departed', hi: 'मरीज़ रवाना हुआ', mr: 'रुग्ण निघाला' },
    RESERVE_BED: { en: 'Bed reserved', hi: 'बिस्तर आरक्षित', mr: 'खाट राखीव' },
    MARK_ARRIVED: { en: 'Patient arrived', hi: 'मरीज़ पहुँचा', mr: 'रुग्ण पोहोचला' },
    ADMIT: { en: 'Admitted', hi: 'भर्ती किया', mr: 'दाखल केले' },
    DISCHARGE: { en: 'Discharged', hi: 'छुट्टी दी', mr: 'डिस्चार्ज दिला' },
    ESCALATE_ONWARD: { en: 'Referred onward', hi: 'आगे रेफर किया', mr: 'पुढे संदर्भित केले' },
    TREATMENT_NOTE: { en: 'Treatment note', hi: 'उपचार नोट', mr: 'उपचाराची नोंद' },
    REPORT: { en: 'Outcome recorded', hi: 'परिणाम दर्ज', mr: 'परिणाम नोंदवला' },
    EMERGENCY_ESCALATION: { en: 'Not acknowledged, escalated', hi: 'पावती नहीं मिली, उच्च स्तर को भेजा', mr: 'पोच नाही, वरिष्ठ स्तराकडे वर्ग' },
    RESERVATION_EXPIRED: { en: 'Bed reservation expired', hi: 'बिस्तर आरक्षण समाप्त', mr: 'खाटेची राखीव मुदत संपली' },
};

const REASON: Record<RejectReasonCode, Words> = {
    NO_BED: { en: 'No bed available', hi: 'बिस्तर उपलब्ध नहीं', mr: 'खाट उपलब्ध नाही' },
    EQUIPMENT_MAINTENANCE: { en: 'Equipment out of order', hi: 'उपकरण ख़राब है', mr: 'उपकरण बंद आहे' },
    SPECIALIST_UNAVAILABLE: { en: 'No specialist available', hi: 'विशेषज्ञ उपलब्ध नहीं', mr: 'तज्ज्ञ उपलब्ध नाहीत' },
    OTHER: { en: 'Other', hi: 'अन्य', mr: 'इतर' },
};

const REPORT: Record<ReportCode, Words> = {
    WILL_TAKE: { en: 'Will take the patient', hi: 'मरीज़ को लेंगे', mr: 'रुग्णाला घेणार' },
    CANNOT_TAKE: { en: 'Cannot take the patient', hi: 'मरीज़ को नहीं ले सकते', mr: 'रुग्णाला घेता येणार नाही' },
    ARRIVED: { en: 'Reached the hospital', hi: 'अस्पताल पहुँचे', mr: 'रुग्णालयात पोहोचले' },
    ADMITTED: { en: 'Admitted', hi: 'भर्ती हुए', mr: 'दाखल झाले' },
    TREATED: { en: 'Treated and sent home', hi: 'इलाज के बाद घर भेजे गए', mr: 'उपचारानंतर घरी पाठवले' },
    ELSEWHERE: { en: 'Went to another hospital', hi: 'दूसरे अस्पताल गए', mr: 'दुसऱ्या रुग्णालयात गेले' },
    NOT_GONE: { en: 'Did not go', hi: 'नहीं गए', mr: 'गेले नाहीत' },
    DIED: { en: 'Died', hi: 'मृत्यु', mr: 'मृत्यू' },
};

const SOURCE: Record<ReportSource, Words> = {
    HOSPITAL_PHONE: { en: 'By phone from the hospital', hi: 'अस्पताल से फ़ोन पर', mr: 'रुग्णालयाकडून फोनवर' },
    FAMILY: { en: 'From the patient or family', hi: 'मरीज़ या परिवार से', mr: 'रुग्ण किंवा कुटुंबाकडून' },
    RETURNED_SLIP: { en: 'From the returned slip', hi: 'वापस आई पर्ची से', mr: 'परत आलेल्या चिठ्ठीवरून' },
    VISIT: { en: 'On a home visit', hi: 'घर की मुलाक़ात में', mr: 'गृहभेटीत' },
    SLIP_REPLY: { en: 'Answered from the slip', hi: 'पर्ची से उत्तर', mr: 'चिठ्ठीवरून उत्तर' },
};

const TRANSPORT: Record<ReferralRecord['transportMode'], Words> = {
    AMBULANCE_108: { en: '108 ambulance', hi: '108 एम्बुलेंस', mr: '108 रुग्णवाहिका' },
    AMBULANCE_102: { en: '102 ambulance', hi: '102 एम्बुलेंस', mr: '102 रुग्णवाहिका' },
    SELF: { en: 'Own vehicle', hi: 'अपना वाहन', mr: 'स्वतःचे वाहन' },
    PUBLIC_TRANSPORT: { en: 'State transport bus', hi: 'एसटी बस', mr: 'एसटी बस' },
};

export const statusWord = (status: ReferralStatus, language: Language) => STATUS[status][language];
export const actionWord = (action: ReferralAction, language: Language) => ACTION[action]?.[language] ?? action;
export const reasonWord = (code: RejectReasonCode, language: Language) => REASON[code]?.[language] ?? code;
export const transportWord = (mode: ReferralRecord['transportMode'], language: Language) => TRANSPORT[mode][language];
/** A referral's number as people read it out. The sample referrals have short ids of their own. */
export const referralNumber = (id: string) => id.replace(/^ref-seed-/, 'REF-DEMO-');
export const TRANSPORT_MODES = Object.keys(TRANSPORT) as ReferralRecord['transportMode'][];
export const reportWord = (code: ReportCode, language: Language) => REPORT[code]?.[language] ?? code;
export const reportSourceWord = (source: ReportSource, language: Language) => SOURCE[source]?.[language] ?? source;
/** What was reported, with the reason where there is one: "Cannot take the patient: No bed available". */
export const reportLine = (r: Pick<ReferralReport, 'code' | 'reason'>, language: Language) =>
    `${reportWord(r.code, language)}${r.reason ? `: ${reasonWord(r.reason, language)}` : ''}`;
/** What the sender may be told, by phone, by the family or on a visit. */
export const REPORT_CODES = Object.keys(REPORT) as ReportCode[];
export const REPORT_SOURCES = (Object.keys(SOURCE) as ReportSource[]).filter(s => s !== 'SLIP_REPLY');
export const REJECT_REASONS = Object.keys(REASON) as RejectReasonCode[];

/** The readings taken before the referral, on one line. */
export function vitalsLine(v: Vitals | undefined, language: Language): string {
    if (!v) return '';
    const say = (en: string, hi: string, mr: string) => ({ en, hi, mr })[language];
    const bp = v.bloodPressure && `${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}`;
    return [
        bp && say(`BP ${bp}`, `बीपी ${bp}`, `बीपी ${bp}`),
        v.spo2 && `SpO2 ${v.spo2}%`,
        v.heartRate && say(`pulse ${v.heartRate}`, `नाड़ी ${v.heartRate}`, `नाडी ${v.heartRate}`),
        v.respiratoryRate && say(`RR ${v.respiratoryRate}/min`, `श्वसन दर ${v.respiratoryRate}/मि.`, `श्वसन दर ${v.respiratoryRate}/मि.`),
        v.temperature && say(`temp. ${v.temperature}°F`, `तापमान ${v.temperature}°F`, `तापमान ${v.temperature}°F`),
        v.isPregnant && (v.gestationalWeeks ? say(`${v.gestationalWeeks} weeks pregnant`, `${v.gestationalWeeks} सप्ताह गर्भवती`, `${v.gestationalWeeks} आठवडे गरोदर`) : say('pregnant', 'गर्भवती', 'गरोदर')),
        v.recentDelivery && say('delivered in the last 42 days', 'पिछले 42 दिनों में प्रसव', 'गेल्या 42 दिवसांत प्रसूती'),
    ].filter(Boolean).join(', ');
}

const WARD: Record<WardType, Omit<Words, 'en'>> = {
    GENERAL: { hi: 'सामान्य', mr: 'सामान्य' },
    ICU: { hi: 'आईसीयू', mr: 'आयसीयू' },
    MATERNITY: { hi: 'प्रसूति', mr: 'प्रसूती' },
    PEDIATRIC: { hi: 'बाल रोग', mr: 'बालरोग' },
    EMERGENCY: { hi: 'आपातकालीन', mr: 'आपत्कालीन' },
};

/** "Maternity" as the workflow writes it, in another language. */
function wardIn(english: string, language: 'hi' | 'mr'): string {
    const ward = (Object.keys(WARD_LABELS) as WardType[]).find(w => WARD_LABELS[w] === english);
    return ward ? WARD[ward][language] : english;
}

type InOther = (found: string[], language: 'hi' | 'mr') => string;

/** The notes lib/referrals/workflow.ts writes by itself, one line per sentence it can make, or made in earlier records. */
const WRITTEN: [RegExp, InOther][] = [
    [/^(?:Sent through the referral network|Reached the network)$/, (_, l) => (l === 'hi' ? 'रेफरल नेटवर्क से भेजा गया' : 'संदर्भ नेटवर्कद्वारे पाठवले')],
    [/^(?:Delivered|Handed) to (.+) on this device$/, ([, to], l) => (l === 'hi' ? `इसी डिवाइस पर ${to} को दिया गया` : `याच उपकरणावर ${to}ला दिले`)],
    [/^(\S+) ward bed (?:reserved|held) for (\d+) h(?:ours)?$/, ([, ward, h], l) => (l === 'hi' ? `${wardIn(ward, l)} वार्ड का बिस्तर ${h} घंटे के लिए आरक्षित` : `${wardIn(ward, l)} विभागातील खाट ${h} तासांसाठी राखीव`)],
    [/^(\S+) ward bed$/, ([, ward], l) => (l === 'hi' ? `${wardIn(ward, l)} वार्ड का बिस्तर` : `${wardIn(ward, l)} विभागातील खाट`)],
    [/^(?:Bed not required|No bed needed)$/, (_, l) => (l === 'hi' ? 'बिस्तर की आवश्यकता नहीं' : 'खाटेची आवश्यकता नाही')],
    [/^Accepted (?:with a shortage|despite a shortfall): (.+)$/, ([, why], l) => (l === 'hi' ? `कमी के बावजूद स्वीकृत: ${why}` : `कमतरता असूनही स्वीकारले: ${why}`)],
    [/^Accepted without a (?:reserved|held) bed: (.+)$/, ([, why], l) => (l === 'hi' ? `बिना बिस्तर आरक्षण के स्वीकृत: ${why}` : `खाट राखीव न ठेवता स्वीकारले: ${why}`)],
    [/^From (.+) to (.+)$/, ([, from, to], l) => (l === 'hi' ? `${from} से ${to}` : `${from} ते ${to}`)],
    [/^Vehicle ([^,]+), (?:travel time )?about (\d+) min(?: on the road)?$/, ([, no, min], l) => (l === 'hi' ? `वाहन ${no}, यात्रा समय लगभग ${min} मिनट` : `वाहन ${no}, प्रवासाची वेळ सुमारे ${min} मिनिटे`)],
    [/^Vehicle ([^,]+)$/, ([, no], l) => (l === 'hi' ? `वाहन ${no}` : `वाहन ${no}`)],
    [/^Own transport, (?:travel time )?about (\d+) min(?: on the road)?$/, ([, min], l) => (l === 'hi' ? `अपना वाहन, यात्रा समय लगभग ${min} मिनट` : `स्वतःचे वाहन, प्रवासाची वेळ सुमारे ${min} मिनिटे`)],
    [/^Own transport$/, (_, l) => (l === 'hi' ? 'अपना वाहन' : 'स्वतःचे वाहन')],
    [/^(\S+) ward, (?:reserved bed|in the held bed)$/, ([, ward], l) => (l === 'hi' ? `${wardIn(ward, l)} वार्ड, आरक्षित बिस्तर` : `${wardIn(ward, l)} विभाग, राखीव खाट`)],
    [/^(\S+) ward$/, ([, ward], l) => (l === 'hi' ? `${wardIn(ward, l)} वार्ड` : `${wardIn(ward, l)} विभाग`)],
    [/^Onward referral to (.+)$/, ([, to], l) => (l === 'hi' ? `आगे ${to} को` : `पुढे ${to}कडे`)],
    [/^(?:Not acknowledged|No answer) for (\d+) (min|s)$/, ([, n, unit], l) => (l === 'hi' ? `${n} ${unit === 's' ? 'सेकंड' : 'मिनट'} तक पावती नहीं` : `${n} ${unit === 's' ? 'सेकंद' : 'मिनिटे'} पोच नाही`)],
    [/^(?:Escalated to the District Health Officer|District Health Officer told)$/, (_, l) => (l === 'hi' ? 'जिला स्वास्थ्य अधिकारी को भेजा गया' : 'जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग')],
    [/^(?:Escalated to the District Health Officer|District Health Officer told again) \((\d+) times\)$/, ([, n], l) => (l === 'hi' ? `जिला स्वास्थ्य अधिकारी को भेजा गया (${n} बार)` : `जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग (${n} वेळा)`)],
    [/^(\S+) ward bed (?:released, patient not arrived|given up, because the patient had not arrived) within (\d+) h(?:ours)?$/, ([, ward, h], l) => (l === 'hi' ? `${wardIn(ward, l)} वार्ड का बिस्तर मुक्त, मरीज़ ${h} घंटे में नहीं पहुँचा` : `${wardIn(ward, l)} विभागातील खाट मोकळी, रुग्ण ${h} तासांत पोहोचला नाही`)],
];

function sentence(text: string, language: 'hi' | 'mr'): string {
    for (const [pattern, write] of WRITTEN) {
        const found = text.match(pattern);
        if (found) return write(found, language);
    }
    for (const code of Object.keys(REJECT_REASON_LABELS) as RejectReasonCode[]) {
        const label = REJECT_REASON_LABELS[code];
        if (text === label) return reasonWord(code, language);
        if (text.startsWith(`${label}: `)) return `${reasonWord(code, language)}: ${text.slice(label.length + 2)}`;
    }
    return text;
}

/**
 * The note under a step in a referral's history. What a person typed is shown
 * as they typed it. What the app wrote itself is put in the reader's language,
 * and left out where it only repeats the step.
 */
export function noteText(event: Pick<ReferralEvent, 'action' | 'note' | 'report'>, language: Language): string {
    if (event.report) {
        const { source, text } = event.report;
        return remarks([reportLine(event.report, language), reportSourceWord(source, language), ...(text ? [text] : [])], language);
    }
    const note = event.note?.trim() ?? '';
    if (event.action === 'CREATE' && /^(Emergency|Urgent|Semi-urgent|Routine) referral to /.test(note)) {
        if (!/ambulance already on the way$/.test(note)) return '';
        return { en: 'The ambulance was already on the way', hi: 'एम्बुलेंस पहले ही निकल चुकी थी', mr: 'रुग्णवाहिका आधीच निघाली होती' }[language];
    }
    if (language === 'en' || !note) return note;
    if (sentence(note, language) !== note) return sentence(note, language);
    return remarks(note.split('. ').map(part => sentence(part, language)), language);
}

/** "Accepted", or what the sender was told where the facility keeps no record in the app. */
export function standingWord(referral: ReferralRecord, language: Language): string {
    const told = tellingReport(referral);
    return told ? reportWord(told.report.code, language) : statusWord(referral.status, language);
}
