'use client';

/**
 * Keeps <html lang> in step with the language the user chose, so a screen
 * reader reads Hindi and Marathi screens with a Hindi or Marathi voice
 * (WCAG 2.1 SC 3.1.1, Language of Page). The static export is rendered once,
 * with lang="en"; this corrects it as soon as the stored choice is known.
 *
 * Content that stays English on every language (the statutory policy pages,
 * staff sign-in, the staff home) carries its own lang="en", so it is not read
 * in a Hindi voice either (SC 3.1.2, Language of Parts).
 */

import { useEffect } from 'react';
import { useLanguageStore } from '@/stores/languageStore';

export default function DocumentLanguage() {
    const language = useLanguageStore(s => s.language);
    useEffect(() => {
        document.documentElement.lang = language;
    }, [language]);
    return null;
}
