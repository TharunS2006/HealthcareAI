/**
 * How the app writes a time or a date, in one place so that every screen
 * writes it the same way: "2:05 pm", "22 Dec", "22 Dec 2026". Hindi and Marathi
 * say the part of the day before the hour. Digits stay 0 to 9 in every
 * language, as on the instruments and the registers.
 */

import type { Language } from '@/stores/languageStore';

type Moment = string | number | Date | undefined | null;

const LOCALE: Record<Language, string> = { en: 'en-IN', hi: 'hi-IN-u-nu-latn', mr: 'mr-IN-u-nu-latn' };

function format(moment: Moment, language: Language, options: Intl.DateTimeFormatOptions): string {
    if (moment === undefined || moment === null || moment === '') return '';
    const d = new Date(moment);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(LOCALE[language], options);
}

/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function timeAgo(moment: Moment, now: number = Date.now(), language: Language = 'en'): string {
    if (!moment) return '';
    const ms = now - new Date(moment).getTime();
    if (!Number.isFinite(ms)) return '';
    const say = (en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);
    if (ms < 45_000) return say('just now', 'अभी', 'आत्ता');
    const min = Math.round(ms / 60_000);
    if (min < 60) return say(`${min} min ago`, `${min} मिनट पहले`, `${min} ${min === 1 ? 'मिनिटापूर्वी' : 'मिनिटांपूर्वी'}`);
    const h = Math.round(min / 60);
    if (h < 48) return say(`${h} h ago`, `${h} घंटे पहले`, `${h} ${h === 1 ? 'तासापूर्वी' : 'तासांपूर्वी'}`);
    const days = Math.round(h / 24);
    return say(`${days} days ago`, `${days} दिन पहले`, `${days} दिवसांपूर्वी`);
}

/** The word that goes before a time, for the hours 0 to 23. */
function partOfDay(hour: number, language: 'hi' | 'mr'): string {
    if (language === 'hi') return hour < 4 || hour >= 19 ? 'रात' : hour < 12 ? 'सुबह' : hour < 16 ? 'दोपहर' : 'शाम';
    return hour < 4 || hour >= 19 ? 'रात्री' : hour < 6 ? 'पहाटे' : hour < 12 ? 'सकाळी' : hour < 16 ? 'दुपारी' : 'संध्याकाळी';
}

/** "2:05 pm", "दोपहर 2:05" or "दुपारी 2:05", in the device's time zone. The space does not break at a line end. */
export function clockTime(moment: Moment, language: Language = 'en'): string {
    if (language === 'en') return format(moment, language, { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, '\u00A0');
    if (moment === undefined || moment === null || moment === '') return '';
    const d = new Date(moment);
    if (Number.isNaN(d.getTime())) return '';
    return `${partOfDay(d.getHours(), language)}\u00A0${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "22 Dec, 2:05 pm". */
export const dateTime = (moment: Moment, language: Language = 'en') => [shortDate(moment, language), clockTime(moment, language)].filter(Boolean).join(', ');

/** "22 Dec 2026". */
export const fullDate = (moment: Moment, language: Language = 'en') => format(moment, language, { day: 'numeric', month: 'short', year: 'numeric' });

/** "22 Dec". */
export const shortDate = (moment: Moment, language: Language = 'en') => format(moment, language, { day: 'numeric', month: 'short' });

/** "Dec". */
export const monthShort = (moment: Moment, language: Language = 'en') => format(moment, language, { month: 'short' });

/** "Tuesday". */
export const dayName = (moment: Moment, language: Language = 'en') => format(moment, language, { weekday: 'long' });

/** "22 December". */
export const dayMonth = (moment: Moment, language: Language = 'en') => format(moment, language, { day: 'numeric', month: 'long' });

/** "Tuesday, 22 December". */
export const weekday = (moment: Moment, language: Language = 'en') => format(moment, language, { weekday: 'long', day: 'numeric', month: 'long' });

/** "12 min", "1 h 12 min", "4 h" or "3 days": a duration, not a distance from now. */
export function duration(ms: number, language: Language = 'en'): string {
    const min = Math.max(0, Math.round(ms / 60_000));
    const [h, m] = language === 'hi' ? ['घंटे', 'मिनट'] : language === 'mr' ? ['तास', 'मिनिटे'] : ['h', 'min'];
    if (min < 60) return `${min} ${m}`;
    if (min >= 24 * 60) {
        const days = Math.round(min / (24 * 60));
        return language === 'hi' ? `${days} दिन` : language === 'mr' ? `${days} दिवस` : `${days} ${days === 1 ? 'day' : 'days'}`;
    }
    return min % 60 ? `${Math.floor(min / 60)} ${h} ${min % 60} ${m}` : `${min / 60} ${h}`;
}

/** "2 h 15 min ago": the same, before now. Marathi joins the word to the last unit and inflects it. */
export function durationAgo(ms: number, language: Language = 'en'): string {
    const length = duration(ms, language);
    if (language === 'en') return `${length} ago`;
    if (language === 'hi') return `${length} पहले`;
    return length.replace(/(\d+) (दिवस|तास|मिनिट)े?$/, (_, n: string, unit: string) => `${n} ${unit}${n === '1' ? 'ा' : 'ां'}पूर्वी`);
}
