'use client';

/**
 * Staff-screen strings in the language chosen in the header (stores/languageStore).
 * The strings live in lib/i18n.staff.ts; its Hindi and Marathi are drafts awaiting
 * language-cell review (see STAFF_TEXT_REVIEW there).
 */

import { useMemo } from 'react';
import { useLanguageStore } from '@/stores/languageStore';
import { staffText, type StaffTranslator } from '@/lib/i18n.staff';

export function useStaffText(): StaffTranslator {
    const language = useLanguageStore(s => s.language);
    return useMemo(() => staffText(language), [language]);
}
