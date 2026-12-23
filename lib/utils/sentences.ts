import type { Language } from '@/stores/languageStore';

/** Hindi ends a sentence with a danda. English and Marathi use a full stop. */
const STOP: Record<Language, string> = { en: '.', hi: '।', mr: '.' };

/** Separate remarks on one line: "SC Pemgiri to CHC Sakur. Own transport". Empty ones are left out. */
export const remarks = (parts: readonly (string | null | undefined | false)[], language: Language): string =>
    parts.filter(Boolean).join(`${STOP[language]} `);

/** One remark written as a sentence. */
export const asSentence = (remark: string, language: Language): string => (remark ? `${remark}${STOP[language]}` : '');
