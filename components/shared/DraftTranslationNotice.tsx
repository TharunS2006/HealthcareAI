/**
 * Says that the Hindi or Marathi on the screen is a draft nobody has reviewed
 * (lib/translationReview.ts), with the same in English beside it, so that
 * whoever doubts a word knows where the original is.
 *
 * The frame shows it once above every staff page (components/shell/AppFrame.tsx).
 * The danger signs on the registration form have their own (`set="clinical"`),
 * and each sign there has its English wording under it.
 */

'use client';

import { useSession } from '@/lib/auth/session';
import { CLINICAL_TEXT_REVIEW, INTERFACE_TEXT_REVIEW } from '@/lib/translationReview';
import { useLanguageStore, type Language } from '@/stores/languageStore';

type NoticeSet = 'staff' | 'clinical';

const NAME = {
    hi: { local: 'हिन्दी', english: 'Hindi' },
    mr: { local: 'मराठी', english: 'Marathi' },
} as const;

/**
 * What the notice says in the chosen language and in English, or null where
 * there is nothing to say. Kept apart from the component so that
 * scripts/verify-draft-notice.mts can check when it appears.
 */
export function draftNotice(set: NoticeSet, language: Language, signedIn: boolean): { local: string; english: string } | null {
    const review = set === 'clinical' ? CLINICAL_TEXT_REVIEW : INTERFACE_TEXT_REVIEW;
    if (language === 'en' || review.status === 'REVIEWED') return null;
    if (set === 'clinical') {
        return {
            local: language === 'hi'
                ? 'खतरे के लक्षणों के हिन्दी नाम चिकित्सक ने नहीं जाँचे हैं। अंग्रेज़ी नाम नीचे दिए हैं।'
                : 'धोक्याच्या लक्षणांची मराठी नावे डॉक्टरांनी तपासलेली नाहीत. इंग्रजी नावे खाली दिली आहेत.',
            english: `No clinician has reviewed the ${NAME[language].english} names of the danger signs. The English is below each one.`,
        };
    }
    // About the staff screens, so it waits for someone to sign in.
    if (!signedIn) return null;
    return {
        local: language === 'hi'
            ? 'हिन्दी पाठ प्रारूप है, इसकी समीक्षा नहीं हुई है। संदेह हो तो अंग्रेज़ी चुनें।'
            : 'मराठी मजकूर मसुदा आहे, त्याची तपासणी झालेली नाही. शंका असल्यास इंग्रजी निवडा.',
        english: `The ${NAME[language].english} text is a draft and has not been reviewed. If in doubt, switch to English.`,
    };
}

export function DraftNoticeView({ language, text, className = '' }: { language: Language; text: { local: string; english: string }; className?: string }) {
    return (
        <div role="note" className={`border border-yellow bg-yellow-tint px-4 py-1.5 text-xs ${className}`}>
            <p><span lang={language} className="font-semibold">{text.local}</span> <span lang="en">{text.english}</span></p>
        </div>
    );
}

export default function DraftTranslationNotice({ set = 'staff', className = '' }: { set?: NoticeSet; className?: string }) {
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const text = draftNotice(set, language, Boolean(session));
    return text ? <DraftNoticeView language={language} text={text} className={className} /> : null;
}
