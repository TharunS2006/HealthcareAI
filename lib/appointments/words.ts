/**
 * Appointment slots, clinics and states in the reader's language. The stored
 * values stay as types/appointment.ts has them.
 */

import type { Language } from '@/stores/languageStore';
import type { APPOINTMENT_DEPARTMENTS, APPOINTMENT_SLOTS, AppointmentStatus } from '@/types/appointment';

type Words = Record<Language, string>;

const SLOT: Record<(typeof APPOINTMENT_SLOTS)[number], Words> = {
    '09:00–10:00': { en: '9 to 10 am', hi: 'सुबह 9 से 10', mr: 'सकाळी 9 ते 10' },
    '10:00–11:00': { en: '10 to 11 am', hi: 'सुबह 10 से 11', mr: 'सकाळी 10 ते 11' },
    '11:00–12:00': { en: '11 am to 12', hi: 'सुबह 11 से 12', mr: 'सकाळी 11 ते 12' },
    '12:00–13:00': { en: '12 to 1 pm', hi: 'दोपहर 12 से 1', mr: 'दुपारी 12 ते 1' },
    '14:00–15:00': { en: '2 to 3 pm', hi: 'दोपहर 2 से 3', mr: 'दुपारी 2 ते 3' },
    '15:00–16:00': { en: '3 to 4 pm', hi: 'दोपहर 3 से 4', mr: 'दुपारी 3 ते 4' },
};

const CLINIC: Record<(typeof APPOINTMENT_DEPARTMENTS)[number], Words> = {
    'General OPD': { en: 'General OPD', hi: 'सामान्य ओपीडी', mr: 'सामान्य ओपीडी' },
    'ANC Clinic': { en: 'Antenatal clinic (ANC)', hi: 'प्रसवपूर्व जाँच (ANC)', mr: 'प्रसूतिपूर्व तपासणी (ANC)' },
    Immunisation: { en: 'Immunisation', hi: 'टीकाकरण', mr: 'लसीकरण' },
    'NCD Clinic (BP/Sugar)': { en: 'NCD clinic (BP, diabetes)', hi: 'एनसीडी क्लिनिक (बीपी, मधुमेह)', mr: 'एनसीडी क्लिनिक (बीपी, मधुमेह)' },
    Paediatrics: { en: 'Paediatric OPD', hi: 'बाल रोग ओपीडी', mr: 'बालरोग ओपीडी' },
};

const STATUS: Record<AppointmentStatus, Words> = {
    REQUESTED: { en: 'Confirmation pending', hi: 'पुष्टि लंबित', mr: 'निश्चिती प्रलंबित' },
    CONFIRMED: { en: 'Confirmed', hi: 'पुष्टि की गई', mr: 'निश्चित' },
    CANCELLED: { en: 'Cancelled', hi: 'रद्द', mr: 'रद्द' },
    CONVERTED_TO_TOKEN: { en: 'Checked in', hi: 'आगमन दर्ज', mr: 'आगमन नोंदवले' },
};

const look = (words: Record<string, Words>, key: string, language: Language) => words[key]?.[language] ?? key;

export const slotWord = (slot: string, language: Language) => look(SLOT, slot, language);
export const clinicWord = (clinic: string, language: Language) => look(CLINIC, clinic, language);
export const appointmentWord = (status: AppointmentStatus, language: Language) => STATUS[status][language];
