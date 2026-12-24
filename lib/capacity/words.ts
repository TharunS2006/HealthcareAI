/**
 * Wards, equipment and specialists in the reader's language, and what one line
 * of a capacity check says (lib/capacity/availability.ts works it out in
 * English, for the relay and the audit log).
 */

import { shortDate } from '@/lib/utils/time';
import type { Language } from '@/stores/languageStore';
import type { EquipmentKind, Shift, Specialty, WardType } from '@/types/resources';
import { resolveWard, type CheckItem, type FacilityAvailability } from './availability';

type Words = Record<Language, string>;

const WARD: Record<WardType, Words> = {
    GENERAL: { en: 'General', hi: 'सामान्य', mr: 'सामान्य' },
    ICU: { en: 'ICU', hi: 'आईसीयू', mr: 'आयसीयू' },
    MATERNITY: { en: 'Maternity', hi: 'प्रसूति', mr: 'प्रसूती' },
    PEDIATRIC: { en: 'Children’s', hi: 'बाल रोग', mr: 'बालरोग' },
    EMERGENCY: { en: 'Emergency', hi: 'आपातकालीन', mr: 'आपत्कालीन' },
};

const EQUIPMENT: Record<EquipmentKind, Words> = {
    VENTILATOR: { en: 'Ventilator', hi: 'वेंटिलेटर', mr: 'व्हेंटिलेटर' },
    OXYGEN: { en: 'Oxygen', hi: 'ऑक्सीजन', mr: 'ऑक्सिजन' },
    XRAY: { en: 'X-ray', hi: 'एक्स-रे', mr: 'एक्स-रे' },
    ULTRASOUND: { en: 'Ultrasound', hi: 'सोनोग्राफी', mr: 'सोनोग्राफी' },
    BLOOD_BANK: { en: 'Blood storage', hi: 'रक्त भंडारण', mr: 'रक्तसाठा' },
    DIALYSIS: { en: 'Dialysis', hi: 'डायलिसिस', mr: 'डायलिसिस' },
};

const SPECIALTY: Record<Specialty, Words> = {
    GENERAL_MEDICINE: { en: 'Physician', hi: 'फ़िज़ीशियन', mr: 'फिजिशियन' },
    OBSTETRICS: { en: 'Obstetrician', hi: 'प्रसूति विशेषज्ञ', mr: 'प्रसूती तज्ज्ञ' },
    PAEDIATRICS: { en: 'Paediatrician', hi: 'बाल रोग विशेषज्ञ', mr: 'बालरोग तज्ज्ञ' },
    GENERAL_SURGERY: { en: 'Surgeon', hi: 'सर्जन', mr: 'शल्यचिकित्सक' },
    ANAESTHESIA: { en: 'Anaesthetist', hi: 'निश्चेतना विशेषज्ञ', mr: 'भूलतज्ज्ञ' },
    ORTHOPAEDICS: { en: 'Orthopaedic surgeon', hi: 'हड्डी रोग विशेषज्ञ', mr: 'अस्थिरोग तज्ज्ञ' },
    RADIOLOGY: { en: 'Radiologist', hi: 'रेडियोलॉजिस्ट', mr: 'क्ष-किरण तज्ज्ञ' },
    NEPHROLOGY: { en: 'Nephrologist', hi: 'गुर्दा रोग विशेषज्ञ', mr: 'मूत्रपिंड तज्ज्ञ' },
};

const SHIFT: Record<Shift, Words> = {
    MORNING: { en: 'Morning', hi: 'सुबह', mr: 'सकाळ' },
    EVENING: { en: 'Evening', hi: 'शाम', mr: 'संध्याकाळ' },
    NIGHT: { en: 'Night', hi: 'रात', mr: 'रात्र' },
};

export const wardWord = (ward: WardType, language: Language) => WARD[ward]?.[language] ?? ward;
export const equipmentWord = (kind: EquipmentKind, language: Language) => EQUIPMENT[kind]?.[language] ?? kind;
export const specialtyWord = (specialty: Specialty, language: Language) => SPECIALTY[specialty]?.[language] ?? specialty;
export const shiftWord = (shift: Shift, language: Language) => SHIFT[shift]?.[language] ?? shift;

/** "Maternity bed", "2 of 6 free": what is needed, and what this centre has of it. */
export function needLine(item: CheckItem, at: FacilityAvailability, language: Language): { need: string; now: string } {
    const say = (en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);
    const notReported = say('Not reported', 'सूचना प्राप्त नहीं', 'माहिती प्राप्त नाही');

    if (item.kind === 'BED' && item.ward) {
        const asked = wardWord(item.ward, language);
        const { ward, fellBack } = resolveWard(item.ward, at);
        const need = fellBack
            ? say(`${asked} or general bed`, `${asked} या सामान्य बिस्तर`, `${asked} किंवा सामान्य खाट`)
            : say(`${asked} bed`, `${asked} बिस्तर`, `${asked} खाट`);
        const beds = at.wards[ward];
        if (!at.reported) return { need, now: notReported };
        if (!beds) return { need, now: say('Ward not available', 'वार्ड उपलब्ध नहीं', 'विभाग उपलब्ध नाही') };
        const now = [
            say(`${beds.available} of ${beds.total} available`, `${beds.total} में ${beds.available} उपलब्ध`, `${beds.total} पैकी ${beds.available} उपलब्ध`),
            beds.reserved ? say(`${beds.reserved} reserved`, `${beds.reserved} आरक्षित`, `${beds.reserved} राखीव`) : '',
            beds.maintenance ? say(`${beds.maintenance} out of service`, `${beds.maintenance} सेवा से बाहर`, `${beds.maintenance} वापरात नाहीत`) : '',
        ].filter(Boolean).join(', ');
        return { need, now };
    }

    if (item.kind === 'EQUIPMENT') {
        const kind = item.key.replace(/^eq-/, '') as EquipmentKind;
        const need = equipmentWord(kind, language);
        const line = at.equipment[kind];
        if (!at.reported) return { need, now: notReported };
        if (!line) return { need, now: say('Not available', 'उपलब्ध नहीं', 'उपलब्ध नाही') };
        if (line.working > 0) return { need, now: say(`${line.working} of ${line.units} working`, `${line.units} में ${line.working} चालू`, `${line.units} पैकी ${line.working} चालू`) };
        const back = line.expectedRepairDate ? shortDate(line.expectedRepairDate, language) : '';
        return {
            need,
            now: back ? say(`Out of order until ${back}`, `${back} तक ख़राब`, `${back} पर्यंत नादुरुस्त`) : say('Out of order', 'ख़राब', 'नादुरुस्त'),
        };
    }

    const specialty = item.key.replace(/^sp-/, '') as Specialty;
    const count = at.staff[specialty] ?? 0;
    return {
        need: specialtyWord(specialty, language),
        now: !at.reported ? notReported : count > 0 ? say(`${count} on duty`, `${count} ड्यूटी पर`, `${count} कर्तव्यावर`) : say('None on duty', 'कोई ड्यूटी पर नहीं', 'कोणी कर्तव्यावर नाही'),
    };
}
