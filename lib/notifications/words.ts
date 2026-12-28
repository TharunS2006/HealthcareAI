/**
 * A notification in the reader's language. The stored message is English, the
 * same on every device (lib/referrals/workflow.ts); Hindi and Marathi are
 * written here from the referral it is about, and the stored message stands
 * in when that referral is not on this device.
 */

import { wardWord } from '@/lib/capacity/words';
import { reasonWord, reportLine } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime } from '@/lib/utils/time';
import type { Language } from '@/stores/languageStore';
import type { ReferralRecord } from '@/types/patient';
import type { NotificationRecord, NotificationType } from '@/types/referral';

const TITLE: Record<NotificationType, Record<Language, string>> = {
    REFERRAL_RECEIVED: { en: 'New referral', hi: 'नया रेफरल', mr: 'नवीन संदर्भ' },
    REFERRAL_SEEN: { en: 'Referral opened', hi: 'रेफरल खोला गया', mr: 'संदर्भ उघडला' },
    REFERRAL_ACKNOWLEDGED: { en: 'Referral acknowledged', hi: 'रेफरल की पावती मिली', mr: 'संदर्भाची पोच मिळाली' },
    REFERRAL_ACCEPTED: { en: 'Referral accepted', hi: 'रेफरल स्वीकृत', mr: 'संदर्भ स्वीकारला' },
    REFERRAL_REJECTED: { en: 'Referral rejected', hi: 'रेफरल अस्वीकृत', mr: 'संदर्भ नाकारला' },
    REFERRAL_REROUTED: { en: 'Referred to another facility', hi: 'दूसरे केंद्र को रेफर किया गया', mr: 'दुसऱ्या संस्थेकडे संदर्भित' },
    PATIENT_DISPATCHED: { en: 'Patient in transit', hi: 'मरीज़ रास्ते में', mr: 'रुग्ण प्रवासात' },
    BED_RESERVED: { en: 'Bed reserved', hi: 'बिस्तर आरक्षित', mr: 'खाट राखीव' },
    PATIENT_ARRIVED: { en: 'Patient arrived', hi: 'मरीज़ पहुँच गया', mr: 'रुग्ण पोहोचला' },
    PATIENT_ADMITTED: { en: 'Patient admitted', hi: 'मरीज़ भर्ती', mr: 'रुग्ण दाखल' },
    PATIENT_DISCHARGED: { en: 'Patient discharged', hi: 'मरीज़ को छुट्टी', mr: 'रुग्णाला डिस्चार्ज' },
    ONWARD_REFERRAL: { en: 'Referred onward', hi: 'आगे रेफर किया गया', mr: 'पुढे संदर्भित' },
    COMMENT: { en: 'Message', hi: 'संदेश', mr: 'संदेश' },
    REFERRAL_REPORT: { en: 'News of the patient', hi: 'मरीज़ की सूचना', mr: 'रुग्णाची माहिती' },
    EMERGENCY_REMINDER: { en: 'Acknowledgement pending', hi: 'पावती लंबित', mr: 'पोच प्रलंबित' },
    EMERGENCY_ESCALATION: { en: 'Referral not acknowledged', hi: 'रेफरल की पावती नहीं', mr: 'संदर्भाची पोच नाही' },
    RESERVATION_EXPIRED: { en: 'Bed reservation ended', hi: 'बिस्तर का आरक्षण समाप्त', mr: 'खाटेचे आरक्षण संपले' },
};

export const notificationTitle = (type: NotificationType, language: Language): string => TITLE[type]?.[language] ?? type;

export function notificationText(n: NotificationRecord, referral: ReferralRecord | undefined, language: Language): string {
    if (language === 'en' || !referral) return n.message;
    const who = referral.patientName;
    const from = centreLabel(referral.fromFacilityId, referral.fromFacilityName, language);
    const to = centreLabel(referral.toFacilityId, referral.toFacilityName, language);
    const say = (hi: string, mr: string) => (language === 'hi' ? hi : mr);
    switch (n.type) {
        case 'REFERRAL_RECEIVED': return say(`${who}, ${from} से। ${referral.reason}`, `${who}, ${from} येथून. ${referral.reason}`);
        case 'REFERRAL_SEEN': return say(`${who}। ${to} में ${clockTime(n.created_at, language)} बजे खोला गया`, `${who}. ${to} येथे ${clockTime(n.created_at, language)} वाजता उघडला`);
        case 'REFERRAL_ACKNOWLEDGED': return say(`${who}। ${to} की पावती`, `${who}. ${to} कडून पोच`);
        case 'REFERRAL_ACCEPTED': return say(`${who}। ${to} में स्वीकृत`, `${who}. ${to} येथे स्वीकारले`);
        case 'REFERRAL_REJECTED': {
            const why = referral.rejection ? `: ${reasonWord(referral.rejection.code, language)}` : '';
            return say(`${who}। ${to} में अस्वीकृत${why}। दूसरे केंद्र को रेफर करें।`, `${who}. ${to} येथे नाकारले${why}. दुसऱ्या संस्थेकडे संदर्भित करा.`);
        }
        case 'REFERRAL_REROUTED': return say(`${who}, अब ${to} को`, `${who}, आता ${to}कडे`);
        case 'PATIENT_DISPATCHED': return say(`${who}। ${from} से रवाना${referral.etaMinutes ? `, यात्रा समय लगभग ${referral.etaMinutes} मिनट` : ''}`, `${who}. ${from} येथून रवाना${referral.etaMinutes ? `, प्रवासाची वेळ सुमारे ${referral.etaMinutes} मिनिटे` : ''}`);
        case 'BED_RESERVED': return say(`${who}। ${to} में बिस्तर आरक्षित`, `${who}. ${to} येथे खाट राखीव`);
        case 'PATIENT_ARRIVED': return say(`${who}। ${clockTime(n.created_at, language)} बजे ${to} पहुँचे`, `${who}. ${clockTime(n.created_at, language)} वाजता ${to} येथे पोहोचले`);
        case 'PATIENT_ADMITTED': {
            if (!referral.admittedWard) return say(`${who}। ${to} में भर्ती`, `${who}. ${to} येथे दाखल`);
            const ward = wardWord(referral.admittedWard, language);
            return say(`${who}। ${to} के ${ward} वार्ड में भर्ती`, `${who}. ${to} येथे ${ward} विभागात दाखल`);
        }
        case 'PATIENT_DISCHARGED': return say(`${who}। ${to} से छुट्टी`, `${who}. ${to} येथून डिस्चार्ज`);
        case 'ONWARD_REFERRAL': return say(`${who}। ${to} से आगे रेफर`, `${who}. ${to} येथून पुढे संदर्भित`);
        case 'REFERRAL_REPORT': {
            const told = wf.reportOf(referral)?.report;
            if (!told) return n.message;
            const said = `${reportLine(told, language)}${told.text ? `. ${told.text}` : ''}`;
            return told.source === 'SLIP_REPLY'
                ? say(`${who}। ${to} का उत्तर: ${said}`, `${who}. ${to} चे उत्तर: ${said}`)
                : say(`${who}, ${from} से। नहीं आएँगे। ${said}`, `${who}, ${from} येथून. येणार नाहीत. ${said}`);
        }
        case 'EMERGENCY_REMINDER': return say(`${who}, ${from} से। अभी पावती दें।`, `${who}, ${from} येथून. आत्ताच पोच द्या.`);
        case 'EMERGENCY_ESCALATION': return say(`${who}, ${from} से ${to}। पावती नहीं मिली।`, `${who}, ${from} ते ${to}. पोच मिळाली नाही.`);
        case 'RESERVATION_EXPIRED': return say(`${who}। ${to} में बिस्तर का आरक्षण समाप्त, मरीज़ नहीं पहुँचे`, `${who}. ${to} येथील खाटेचे आरक्षण संपले, रुग्ण पोहोचले नाहीत`);
        // What a person wrote, as they wrote it.
        case 'COMMENT': return n.message;
        default: return n.message;
    }
}
