/**
 * The audit trail in words. A row stores codes ("ACCEPT → ACCEPTED") and small
 * snapshots of what changed (lib/db.ts, logAudit), and those are never
 * rewritten. This says the same to a reader, in their language. A code it does
 * not know is shown as it was stored.
 */

import { appointmentWord, clinicWord, slotWord } from '@/lib/appointments/words';
import { roleName } from '@/lib/auth/roleNames';
import { isStaffRole } from '@/lib/auth/permissions';
import { equipmentWord, specialtyWord, wardWord } from '@/lib/capacity/words';
import { actionWord, noteText } from '@/lib/referrals/words';
import { centreLabel } from '@/lib/utils/facilityName';
import { remarks } from '@/lib/utils/sentences';
import { shortDate } from '@/lib/utils/time';
import type { Language } from '@/stores/languageStore';
import type { AppointmentStatus } from '@/types/appointment';
import type { AuditLogEntry, QueueEntry } from '@/types/facility';
import type { ReferralAction } from '@/types/referral';
import type { EquipmentKind, Specialty, WardType } from '@/types/resources';

type Words = readonly [en: string, hi: string, mr: string];
export type AuditKind = AuditLogEntry['entityType'];

const KIND: Record<AuditKind, Words> = {
    REFERRAL: ['Referrals', 'रेफरल', 'संदर्भ'],
    PATIENT: ['Patients', 'मरीज़', 'रुग्ण'],
    QUEUE: ['OPD queue', 'ओपीडी कतार', 'ओपीडी रांग'],
    APPOINTMENT: ['Appointments', 'अपॉइंटमेंट', 'भेटीच्या वेळा'],
    MEDICINE: ['Medicine stock', 'दवा स्टॉक', 'औषध साठा'],
    RESOURCES: ['Beds and staff', 'बिस्तर व कर्मचारी', 'खाटा व कर्मचारी'],
    MAINTENANCE: ['Faults and repairs', 'ख़राबी व मरम्मत', 'बिघाड व दुरुस्ती'],
    USER: ['User accounts', 'उपयोगकर्ता खाते', 'वापरकर्ता खाती'],
    FACILITY: ['Facilities', 'केंद्र', 'संस्था'],
    SESSION: ['Sign-in and sign-out', 'साइन इन व साइन आउट', 'साइन इन व साइन आउट'],
};

const QUEUE: Record<QueueEntry['status'], Words> = {
    WAITING: ['Token returned to the queue', 'टोकन वापस कतार में', 'टोकन पुन्हा रांगेत'],
    IN_CONSULTATION: ['Token called', 'टोकन बुलाया गया', 'टोकन बोलावले'],
    COMPLETED: ['Consultation completed', 'परामर्श पूर्ण', 'तपासणी पूर्ण'],
    REFERRED: ['Patient referred', 'मरीज़ रेफर किया गया', 'रुग्ण संदर्भित केला'],
    NO_SHOW: ['Patient absent', 'मरीज़ अनुपस्थित', 'रुग्ण अनुपस्थित'],
};

const DONE: Record<string, Words> = {
    'RESTORED FROM DISTRICT': ['Restored from the district service', 'जिला सेवा से पुनर्स्थापित', 'जिल्हा सेवेतून पुनर्स्थापित'],
    'MEDICINE STOCK_UPDATE': ['Stock updated', 'स्टॉक अद्यतन', 'साठा अद्ययावत'],
    'MEDICINE STOCK_CREATE': ['Medicine added', 'दवा जोड़ी गई', 'औषध जोडले'],
    'APPOINTMENT BOOK': ['Appointment requested', 'अपॉइंटमेंट का अनुरोध', 'भेटीच्या वेळेची विनंती'],
    'RESOURCES ADMISSION → BED OCCUPIED': ['Bed occupied on admission', 'भर्ती पर बिस्तर भरा गया', 'दाखल करताना खाट व्यापली'],
    'RESOURCES DISCHARGE → BED FREED': ['Bed vacated on discharge', 'छुट्टी पर बिस्तर ख़ाली', 'डिस्चार्जनंतर खाट मोकळी'],
    'MAINTENANCE REPORTED': ['Fault reported', 'ख़राबी दर्ज', 'बिघाड नोंदवला'],
    'MAINTENANCE RESOLVED': ['Repair completed', 'मरम्मत पूर्ण', 'दुरुस्ती पूर्ण'],
    'USER CREATE': ['Account created', 'खाता बनाया गया', 'खाते तयार केले'],
    'USER UPDATE': ['Account updated', 'खाता अद्यतन', 'खाते अद्ययावत'],
    'FACILITY CREATE': ['Facility added', 'केंद्र जोड़ा गया', 'संस्था जोडली'],
    'FACILITY UPDATE': ['Facility updated', 'केंद्र अद्यतन', 'संस्था अद्ययावत'],
    'SESSION SIGN IN': ['Signed in', 'साइन इन', 'साइन इन'],
    'SESSION SIGN OUT': ['Signed out', 'साइन आउट', 'साइन आउट'],
    'SESSION LOCKED (INACTIVE)': ['Session locked (inactive)', 'सत्र लॉक (निष्क्रिय)', 'सत्र लॉक (निष्क्रिय)'],
    'SESSION UNLOCKED (PIN RE-ENTERED)': ['Session unlocked with PIN', 'पिन से सत्र खोला गया', 'पिनने सत्र उघडले'],
    'SESSION DEVICE STARTED OVER': ['Records on the device cleared', 'डिवाइस के रिकॉर्ड हटाए गए', 'उपकरणावरील नोंदी काढल्या'],
    'SESSION DEVICE RECORDS OPENED WITH THE RELAY RECOVERY KEY': ['Records opened with the recovery key', 'रिकवरी कुंजी से रिकॉर्ड खोले गए', 'रिकव्हरी किल्लीने नोंदी उघडल्या'],
    'SESSION DEVICE RECORDS OPENED BY A COLLEAGUE': ['Records opened by another user', 'दूसरे उपयोगकर्ता ने रिकॉर्ड खोले', 'दुसऱ्या वापरकर्त्याने नोंदी उघडल्या'],
    'SESSION DEVICE RECORDS OPENED WITH THE PREVIOUS PIN': ['Records opened with the previous PIN', 'पिछले पिन से रिकॉर्ड खोले गए', 'आधीच्या पिनने नोंदी उघडल्या'],
};

const pick = (words: Words, language: Language) => (language === 'hi' ? words[1] : language === 'mr' ? words[2] : words[0]);

export const AUDIT_KINDS = Object.keys(KIND) as AuditKind[];
export const auditKind = (kind: AuditKind, language: Language) => (KIND[kind] ? pick(KIND[kind], language) : kind);

function snapshot(json: string | undefined): Record<string, unknown> {
    if (!json) return {};
    try {
        const value: unknown = JSON.parse(json);
        return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

/** What was done: "Accepted", "Token called", "Stock updated". */
export function auditAction(entry: AuditLogEntry, language: Language): string {
    const { entityType: kind, action } = entry;
    const known = DONE[action] ?? DONE[`${kind} ${action}`];
    if (known) return pick(known, language);

    if (kind === 'REFERRAL') {
        if (action === 'COMMENT') return pick(['Message sent', 'संदेश भेजा गया', 'संदेश पाठवला'], language);
        return actionWord(action.split(' → ')[0] as ReferralAction, language);
    }
    const [what, to = ''] = action.split(' → ');
    if (what === 'STATUS' && kind === 'QUEUE' && to in QUEUE) return pick(QUEUE[to as QueueEntry['status']], language);
    if (what === 'STATUS' && kind === 'APPOINTMENT') return `${pick(['Appointment', 'अपॉइंटमेंट', 'भेटीची वेळ'], language)}: ${appointmentWord(to as AppointmentStatus, language).toLowerCase()}`;
    if (what === 'ASSIGNED') return pick([`Repair assigned to ${to}`, `मरम्मत ${to} को सौंपी गई`, `दुरुस्ती ${to} यांच्याकडे सोपवली`], language);
    if (kind === 'RESOURCES' && what.endsWith(' BEDS')) return pick(['Bed position updated', 'बिस्तरों की स्थिति अद्यतन', 'खाटांची स्थिती अद्ययावत'], language);
    if (kind === 'RESOURCES' && what.startsWith('STAFF ')) return pick(['Staff on duty updated', 'ड्यूटी पर कर्मचारी अद्यतन', 'कर्तव्यावरील कर्मचारी अद्ययावत'], language);
    return action;
}

/** What it was done to, and what changed: "SC Pemgiri to CHC Sakur", "Paracetamol, 450 to 430". */
export function auditDetail(entry: AuditLogEntry, language: Language): string {
    const say = (en: string, hi: string, mr: string) => pick([en, hi, mr], language);
    const before = snapshot(entry.before), after = snapshot(entry.after);
    const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
    const change = (from: unknown, to: unknown) => (from === undefined || text(from) === text(to) ? text(to) : say(`${text(from)} to ${text(to)}`, `${text(from)} से ${text(to)}`, `${text(from)} ते ${text(to)}`));
    const [what, target = ''] = entry.action.split(' → ');

    switch (entry.entityType) {
        case 'REFERRAL': {
            if (entry.action === 'COMMENT') return '';
            const from = centreLabel(text(after.from), text(after.from), language), to = centreLabel(text(after.to), text(after.to), language);
            const note = noteText({ action: what as ReferralAction, note: text(after.note) }, language);
            return remarks([say(`${from} to ${to}`, `${from} से ${to}`, `${from} ते ${to}`), note], language);
        }
        case 'QUEUE':
            return after.token ? say(`Token ${after.token}`, `टोकन ${after.token}`, `टोकन ${after.token}`) : '';
        case 'APPOINTMENT':
            if (entry.action === 'BOOK') return [clinicWord(text(after.dept), language), shortDate(text(after.date), language), slotWord(text(after.slot), language)].filter(Boolean).join(', ');
            return after.token ? say(`Token ${after.token}`, `टोकन ${after.token}`, `टोकन ${after.token}`) : '';
        case 'MEDICINE':
            return [text(after.name), change(before.stock, after.stock)].filter(Boolean).join(', ');
        case 'RESOURCES': {
            const beds = what.match(/^(\w+) BEDS$/);
            if (beds) {
                const [occupied, total] = target.split('/');
                const ward = wardWord(beds[1] as WardType, language);
                return say(`${ward}, occupied: ${occupied} of ${total}`, `${ward}, भरे हुए: ${total} में ${occupied}`, `${ward}, व्यापलेल्या: ${total} पैकी ${occupied}`);
            }
            const staff = what.match(/^STAFF (\w+)$/);
            if (staff) return `${specialtyWord(staff[1] as Specialty, language)}, ${target}`;
            return after.ward ? wardWord(after.ward as WardType, language) : '';
        }
        case 'MAINTENANCE': {
            const beds = text(after.target).match(/^(\w+) beds$/);
            const thing = beds ? say(`${wardWord(beds[1] as WardType, language)} beds`, `${wardWord(beds[1] as WardType, language)} बिस्तर`, `${wardWord(beds[1] as WardType, language)} खाटा`) : equipmentWord(text(after.target) as EquipmentKind, language);
            return [thing, Number(after.units) > 1 ? text(after.units) : '', centreLabel(text(after.facility), text(after.facility), language)].filter(Boolean).join(', ');
        }
        case 'USER': {
            const role = (value: unknown) => (isStaffRole(text(value)) ? roleName(text(value) as Parameters<typeof roleName>[0], language) : text(value));
            const parts = [change(before.role === undefined ? undefined : role(before.role), role(after.role))];
            if (after.facility) parts.push(centreLabel(text(after.facility), text(after.facility), language));
            if (after.active === false) parts.push(say('inactive', 'निष्क्रिय', 'निष्क्रिय'));
            return parts.filter(Boolean).join(', ');
        }
        case 'FACILITY':
            return change(before.name, after.name);
        default:
            return '';
    }
}
