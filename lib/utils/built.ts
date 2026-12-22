/**
 * When this build was made (next.config.js), not the visitor's clock: "last
 * updated" must say when the site last changed.
 */

import type { Language } from '@/stores/languageStore';

const built = process.env.NEXT_PUBLIC_BUILD_DATE ? new Date(`${process.env.NEXT_PUBLIC_BUILD_DATE}T00:00:00Z`) : null;

const LOCALE: Record<Language, string> = { en: 'en-IN', hi: 'hi-IN-u-nu-latn', mr: 'mr-IN-u-nu-latn' };

export function lastUpdated(language: Language): string {
    return built?.toLocaleDateString(LOCALE[language], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) ?? '';
}

export const BUILD_YEAR = built ? String(built.getUTCFullYear()) : '';
