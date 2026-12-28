/**
 * What the sending centre was told about a patient it referred: by the
 * hospital on the phone, by the family, on a home visit, or on the slip the
 * patient brought back. It closes the referral where the hospital keeps no
 * record in the app.
 *
 * Under a referral's buttons (ReferralActions), and in a dialog from My work.
 */

'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import { Notice } from '@/components/ui/Page';
import { useSay } from '@/lib/hooks/useSay';
import { reasonWord, REJECT_REASONS, REPORT_CODES, REPORT_SOURCES, reportSourceWord, reportWord } from '@/lib/referrals/words';
import { REPORT_TEXT_MAX } from '@/lib/referrals/workflow';
import type { StaffSession } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { ReferralRecord } from '@/types/patient';
import type { RejectReasonCode, ReportCode, ReportSource } from '@/types/referral';

export interface ReportDraft {
    code: ReportCode | null;
    source: ReportSource | null;
    reason: RejectReasonCode;
    text: string;
}

export const EMPTY_REPORT: ReportDraft = { code: null, source: null, reason: 'NO_BED', text: '' };

/** Ready to save: "other hospital" and "other reason" say nothing without a word on which. */
export const reportReady = (d: ReportDraft): boolean =>
    d.code !== null && d.source !== null && !(d.code === 'CANNOT_TAKE' && d.reason === 'OTHER' && !d.text.trim());

/** Saves the report. Returns what went wrong, or null. */
export async function saveReport(referralId: string, d: ReportDraft, session: StaffSession): Promise<string | null> {
    if (!d.code || !d.source) return null;
    const result = await useReferralStore.getState().act(referralId, {
        action: 'REPORT',
        report: { code: d.code, source: d.source, ...(d.code === 'CANNOT_TAKE' ? { reason: d.reason } : {}), text: d.text },
    }, session);
    if (!result.ok) return result.message;
    if (result.warning) toast.error(result.warning, { duration: 8000 });
    return null;
}

export function ReportFields({ id, draft, onChange }: { id: string; draft: ReportDraft; onChange: (next: ReportDraft) => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const choice = <T extends string>(name: string, legend: string, options: readonly T[], value: T | null, word: (o: T) => string, pick: (o: T) => void) => (
        <fieldset>
            <legend className="label">{legend}</legend>
            {options.map(option => (
                <label key={option} className="flex min-h-[2.25rem] cursor-pointer items-center gap-2.5 py-1">
                    <input type="radio" name={`${name}-${id}`} checked={value === option} onChange={() => pick(option)} className="h-[1.125rem] w-[1.125rem] shrink-0" />
                    {word(option)}
                </label>
            ))}
        </fieldset>
    );
    const hint: Partial<Record<ReportCode, string>> = {
        ADMITTED: say('Ward, treatment given', 'वार्ड, दिया गया इलाज', 'विभाग, दिलेले उपचार'),
        TREATED: say('Treatment given, advice for follow-up at home', 'दिया गया इलाज, घर पर देखभाल की सलाह', 'दिलेले उपचार, घरी पाठपुराव्याचा सल्ला'),
        ELSEWHERE: say('Name of the hospital', 'अस्पताल का नाम', 'रुग्णालयाचे नाव'),
        NOT_GONE: say('Why the patient did not go', 'मरीज़ क्यों नहीं गए', 'रुग्ण का गेले नाहीत'),
    };
    return (
        <>
            <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
                {choice('outcome', say('Outcome', 'परिणाम', 'परिणाम'), REPORT_CODES, draft.code, o => reportWord(o, language), code => onChange({ ...draft, code }))}
                {choice('source', say('Source of information', 'सूचना का स्रोत', 'माहितीचा स्रोत'), REPORT_SOURCES, draft.source, o => reportSourceWord(o, language), source => onChange({ ...draft, source }))}
            </div>
            {draft.code === 'CANNOT_TAKE' && (
                <Field label={say('Reason', 'कारण', 'कारण')} htmlFor={`why-${id}`}>
                    <select id={`why-${id}`} value={draft.reason} onChange={e => onChange({ ...draft, reason: e.target.value as RejectReasonCode })} className="input">
                        {REJECT_REASONS.map(code => <option key={code} value={code}>{reasonWord(code, language)}</option>)}
                    </select>
                </Field>
            )}
            <Field
                label={say('Details', 'विवरण', 'तपशील')}
                optional={draft.code === 'CANNOT_TAKE' && draft.reason === 'OTHER' ? undefined : say('optional', 'वैकल्पिक', 'ऐच्छिक')}
                hint={draft.code ? hint[draft.code] : undefined}
                htmlFor={`told-${id}`}
            >
                <textarea id={`told-${id}`} rows={2} maxLength={REPORT_TEXT_MAX} value={draft.text} onChange={e => onChange({ ...draft, text: e.target.value })} className="input" />
            </Field>
        </>
    );
}

/** The same form over a list, for one patient. */
export default function ReportDialog({ referral, session, onClose }: { referral: ReferralRecord; session: StaffSession; onClose: () => void }) {
    const say = useSay();
    const [draft, setDraft] = useState(EMPTY_REPORT);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const save = async () => {
        setBusy(true);
        const problem = await saveReport(referral.id, draft, session);
        setBusy(false);
        if (problem) return setError(problem);
        toast.success(say('Outcome recorded', 'परिणाम दर्ज हुआ', 'परिणाम नोंदवला'));
        onClose();
    };
    return (
        <Dialog
            title={say('Record outcome', 'परिणाम दर्ज करें', 'परिणाम नोंदवा')}
            note={referral.patientName}
            onClose={onClose}
            footer={
                <>
                    <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                    <button type="button" disabled={busy || !reportReady(draft)} onClick={() => void save()} className="btn btn-primary">{say('Save outcome', 'परिणाम सहेजें', 'परिणाम जतन करा')}</button>
                </>
            }
        >
            <div className="space-y-4">
                <ReportFields id={referral.id} draft={draft} onChange={setDraft} />
                {error && <Notice tone="danger" role="alert">{error}</Notice>}
            </div>
        </Dialog>
    );
}
