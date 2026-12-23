/**
 * When this build was made (next.config.js), not the visitor's clock: "last
 * updated" must say when the site last changed.
 */

import type { Language } from '@/stores/languageStore';
import { longDate } from './time';

const BUILD_DATE = process.env.NEXT_PUBLIC_BUILD_DATE;

/** "22 December 2026". */
export const lastUpdated = (language: Language) => (BUILD_DATE ? longDate(`${BUILD_DATE}T12:00`, language) : '');

export const BUILD_YEAR = BUILD_DATE?.slice(0, 4) ?? '';
