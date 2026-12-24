/**
 * One line describing why a patient is on the high-risk list, from their own
 * record.
 *
 * The District Health Command used to pick this line by the patient's first
 * name: anyone called Sunita was shown with severe gestational hypertension,
 * anyone called Ramesh with a diabetic foot ulcer. On real records that is a
 * false clinical statement about a real person. The line now comes only from
 * what was recorded for this patient: what they came with at registration, if
 * no visit has been written since, then the latest visit's complaint, then the
 * notes on their high-risk flags, then their notes. With none of those it is
 * empty, and the screen shows the vitals alone. scripts/verify-metrics.mts
 * checks it.
 */

import { riskName } from '@/lib/care/riskNames';
import type { Language } from '@/stores/languageStore';
import type { Patient } from '@/types/patient';

const time = (v: Date | string | undefined) => {
    const t = v === undefined ? NaN : new Date(v).getTime();
    return Number.isFinite(t) ? t : -Infinity;
};

export function clinicalSummary(patient: Pick<Patient, 'visits' | 'highRiskFlags' | 'vitals' | 'notes' | 'timestamp'>, language: Language = 'en'): string {
    const latest = [...(patient.visits ?? [])].sort((a, b) => time(b.date) - time(a.date))[0];
    const cameWith = patient.vitals?.injuryType?.trim();
    if (cameWith && time(patient.timestamp) > time(latest?.date)) return cameWith;
    if (latest?.chiefComplaint?.trim()) return latest.chiefComplaint.trim();

    const flags = (patient.highRiskFlags ?? [])
        .map(f => (f.notes?.trim() ? `${riskName(f.type, language)}: ${f.notes.trim()}` : riskName(f.type, language)))
        .filter(Boolean);
    if (flags.length) return flags.join('; ');

    return cameWith || (patient.notes?.trim() ?? '');
}
