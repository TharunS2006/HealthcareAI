'use client';

/**
 * Says on screen that the Hindi or Marathi being read is an unreviewed draft.
 *
 * The staff text in lib/i18n.staff.ts is a first draft awaiting the language
 * cell (STAFF_TEXT_REVIEW), and the danger-sign labels in lib/triage/dangerSigns.ts
 * have had no clinical review in Hindi or Marathi. Marking that only in the
 * source left staff reading it unmarked. Shown only when the chosen language
 * is not English and the set is still a draft; the English sits alongside so a
 * reader who doubts the draft has the original.
 *
 * Mounted once for every staff screen (components/shared/MobileMenu.tsx), on
 * the two that have no MobileMenu (the patient record and the simulation), and
 * inside the OPD danger-sign checklist (`set="clinical"`). Pinned by
 * scripts/verify-draft-notice.mts.
 */

import { useLanguageStore, type Language } from '@/stores/languageStore';
import { useSession } from '@/lib/auth/session';
import { STAFF_TEXT_REVIEW, staffT } from '@/lib/i18n.staff';

/**
 * Clinical wording (danger signs) has no review record yet, so it stays a draft
 * until one exists — a language-cell sign-off of the interface text must not
 * clear it, because it needs a clinician as well.
 */
const CLINICAL_TEXT_REVIEW = { status: 'DRAFT' as 'DRAFT' | 'REVIEWED' };

type NoticeSet = 'staff' | 'clinical';

/**
 * What the notice says, in the chosen language and in English, or null when it
 * is not shown. Kept apart from the hooks so scripts/verify-draft-notice.mts can
 * check when it appears.
 */
export function draftNotice(set: NoticeSet, language: Language, signedIn: boolean): { local: string; english: string } | null {
    const status = set === 'clinical' ? CLINICAL_TEXT_REVIEW.status : STAFF_TEXT_REVIEW.status;
    if (language === 'en' || status !== 'DRAFT') return null;
    // The shared staff frame also serves pages a signed-out visitor sees; the
    // notice is about staff text, so it waits for a staff session.
    if (set === 'staff' && !signedIn) return null;

    const name = language === 'hi' ? 'draft.langHi' : 'draft.langMr';
    const local = [staffT('draft.notice', language, { language: staffT(name, language) }), set === 'clinical' ? staffT('draft.clinical', language) : '']
        .filter(Boolean)
        .join(' ');
    const english = [staffT('draft.notice', 'en', { language: staffT(name, 'en') }), set === 'clinical' ? staffT('draft.clinical', 'en') : '']
        .filter(Boolean)
        .join(' ');
    return { local, english };
}

export function DraftNoticeView({ language, text, className = '' }: { language: Language; text: { local: string; english: string }; className?: string }) {
    return (
        <div role="note" className={`border border-gov-amber bg-gov-amber-bg px-3 py-2 text-xs text-txt-primary break-words ${className}`}>
            <p lang={language} className="font-bold">{text.local}</p>
            <p lang="en" className="mt-0.5">{text.english}</p>
        </div>
    );
}

export default function DraftTranslationNotice({ set = 'staff', className = '' }: { set?: NoticeSet; className?: string }) {
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const text = draftNotice(set, language, Boolean(session));
    return text ? <DraftNoticeView language={language} text={text} className={className} /> : null;
}
