'use client';

/**
 * Picks the sentence for the language the reader chose:
 *
 *     const say = useSay();
 *     say('Beds free', 'खाली बिस्तर', 'रिकाम्या खाटा')
 */

import { useCallback } from 'react';
import { useLanguageStore, type Language } from '@/stores/languageStore';

export type Say = (en: string, hi: string, mr: string) => string;

const pick = (language: Language, en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);

export function useSay(): Say {
    const language = useLanguageStore(s => s.language);
    return useCallback((en, hi, mr) => pick(language, en, hi, mr), [language]);
}

/** The same, for code that is not a component: a store's message, say. Never for text that stays on screen. */
export const sayNow: Say = (en, hi, mr) => pick(useLanguageStore.getState().language, en, hi, mr);
