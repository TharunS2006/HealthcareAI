/**
 * The data notice and consent step on a registration form
 * (lib/consent/dataConsent.ts). The worker reads the notice to the patient in
 * the language they understand, then records who agreed: the patient, a parent
 * or guardian, or nobody yet, because it is an emergency.
 */

'use client';

import { FieldGroup } from '@/components/ui/Field';
import { LANGUAGE_NAME, NOTICE, type ConsentBasis, type ConsentDraft, type DataConsent, type NoticeLanguage } from '@/lib/consent/dataConsent';
import { fullDate } from '@/lib/utils/time';

const T: Record<NoticeLanguage, {
    legend: string; law: string; readNotice: string; readIn: string; consent: string; guardian: string; emergency: string;
    guardianName: string; relation: string; declined: string; onRecord: string;
}> = {
    en: {
        legend: 'Consent',
        law: 'DPDP Act, 2023',
        readNotice: 'Consent notice, to be read to the patient',
        readIn: 'Language of the notice',
        consent: 'Consent given by the patient',
        guardian: 'Consent given by a parent or guardian (required below 18 years)',
        emergency: 'Medical emergency, consent to be taken later',
        guardianName: 'Name of parent or guardian',
        relation: 'Relation to the patient',
        declined: 'If consent is refused, treatment continues and the visit is recorded on paper.',
        onRecord: 'On record:',
    },
    hi: {
        legend: 'सहमति',
        law: 'DPDP अधिनियम, 2023',
        readNotice: 'सहमति सूचना, मरीज़ को पढ़कर सुनाएँ',
        readIn: 'सूचना की भाषा',
        consent: 'मरीज़ ने सहमति दी',
        guardian: 'माता-पिता या अभिभावक ने सहमति दी (18 वर्ष से कम आयु में आवश्यक)',
        emergency: 'चिकित्सा आपातकाल, सहमति बाद में ली जाएगी',
        guardianName: 'माता-पिता या अभिभावक का नाम',
        relation: 'मरीज़ से संबंध',
        declined: 'सहमति न मिलने पर भी इलाज जारी रहेगा; विवरण काग़ज़ पर दर्ज करें।',
        onRecord: 'दर्ज:',
    },
    mr: {
        legend: 'संमती',
        law: 'DPDP कायदा, 2023',
        readNotice: 'संमती सूचना, रुग्णाला वाचून दाखवा',
        readIn: 'सूचनेची भाषा',
        consent: 'रुग्णाने संमती दिली',
        guardian: 'पालक किंवा संरक्षकांनी संमती दिली (18 वर्षांखालील रुग्णासाठी आवश्यक)',
        emergency: 'वैद्यकीय आणीबाणी, संमती नंतर घेतली जाईल',
        guardianName: 'पालक किंवा संरक्षकाचे नाव',
        relation: 'रुग्णाशी नाते',
        declined: 'संमती नसल्यासही उपचार सुरू राहतील; नोंद कागदावर करा.',
        onRecord: 'नोंद:',
    },
};

const BASIS_LABEL: Record<ConsentBasis, Record<NoticeLanguage, string>> = {
    CONSENT: { en: 'given by the patient', hi: 'रोगी ने दी', mr: 'रुग्णाने दिली' },
    GUARDIAN_CONSENT: { en: 'given by a guardian', hi: 'अभिभावक ने दी', mr: 'पालकांनी दिली' },
    MEDICAL_EMERGENCY: { en: 'not yet asked, medical emergency', hi: 'अभी नहीं पूछी, चिकित्सा आपातकाल', mr: 'अजून विचारली नाही, वैद्यकीय आणीबाणी' },
};

export function consentSummary(c: DataConsent, lang: NoticeLanguage = 'en'): string {
    const when = fullDate(c.recordedAt, lang);
    const who = c.basis === 'GUARDIAN_CONSENT' && c.guardianName ? ` (${c.guardianName}${c.guardianRelation ? `, ${c.guardianRelation}` : ''})` : '';
    return [`${BASIS_LABEL[c.basis][lang]}${who}`, c.noticeLanguage ? LANGUAGE_NAME[c.noticeLanguage] : '', when, c.recordedByName ?? ''].filter(Boolean).join(', ');
}

/** One line for a patient whose consent is already recorded. */
export function ConsentOnRecord({ consent, lang }: { consent: DataConsent; lang: NoticeLanguage }) {
    return (
        <FieldGroup title={T[lang].legend}>
            <p>{T[lang].onRecord} {consentSummary(consent, lang)}</p>
        </FieldGroup>
    );
}

export default function DataConsentFields({ idPrefix, value, onChange, lang, allowEmergency = true, bare = false }: {
    idPrefix: string;
    value: ConsentDraft;
    onChange: (next: ConsentDraft) => void;
    lang: NoticeLanguage;
    /** False when completing an emergency registration's consent. */
    allowEmergency?: boolean;
    /** In a dialog that already carries the name: the fields without the section's bar. */
    bare?: boolean;
}) {
    const t = T[lang];
    const notice = NOTICE[value.language];
    const options: ConsentBasis[] = allowEmergency ? ['CONSENT', 'GUARDIAN_CONSENT', 'MEDICAL_EMERGENCY'] : ['CONSENT', 'GUARDIAN_CONSENT'];
    const optionLabel: Record<ConsentBasis, string> = { CONSENT: t.consent, GUARDIAN_CONSENT: t.guardian, MEDICAL_EMERGENCY: t.emergency };

    const fields = (
        <>
            <details className="mb-4 border border-brand-line">
                <summary className="cursor-pointer px-4 py-2.5 font-medium text-brand hover:bg-brand-tint">{t.readNotice}</summary>
                <div className="border-t px-4 pb-4 pt-3" lang={value.language}>
                    <p className="font-semibold">{notice.title}</p>
                    <ul className="mt-1 list-disc space-y-1.5 pl-5">
                        {notice.points.map(point => <li key={point}>{point}</li>)}
                    </ul>
                </div>
            </details>

            <div className="mb-4 max-w-[14rem]">
                <label htmlFor={`${idPrefix}-notice-lang`} className="label">{t.readIn}</label>
                <select id={`${idPrefix}-notice-lang`} value={value.language} onChange={e => onChange({ ...value, language: e.target.value as NoticeLanguage })} className="input">
                    {(['mr', 'hi', 'en'] as const).map(l => <option key={l} value={l}>{LANGUAGE_NAME[l]}</option>)}
                </select>
            </div>

            {options.map(basis => (
                <label key={basis} className="flex cursor-pointer items-baseline gap-3 py-1.5">
                    <input
                        type="radio"
                        name={`${idPrefix}-consent-basis`}
                        value={basis}
                        checked={value.basis === basis}
                        onChange={() => onChange({ ...value, basis })}
                        className="h-[1.125rem] w-[1.125rem] shrink-0 translate-y-0.5"
                    />
                    <span>{optionLabel[basis]}</span>
                </label>
            ))}

            {value.basis === 'GUARDIAN_CONSENT' && (
                <div className="mb-1 mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                        <label htmlFor={`${idPrefix}-guardian`} className="label">{t.guardianName}</label>
                        <input id={`${idPrefix}-guardian`} type="text" value={value.guardianName} onChange={e => onChange({ ...value, guardianName: e.target.value })} className="input" />
                    </div>
                    <div>
                        <label htmlFor={`${idPrefix}-relation`} className="label">{t.relation}</label>
                        <input id={`${idPrefix}-relation`} type="text" value={value.guardianRelation} onChange={e => onChange({ ...value, guardianRelation: e.target.value })} className="input" />
                    </div>
                </div>
            )}

            <p className="mt-3 text-sm text-ink-2">{t.declined}</p>
        </>
    );
    return bare ? fields : <FieldGroup title={t.legend} note={t.law} legend>{fields}</FieldGroup>;
}
