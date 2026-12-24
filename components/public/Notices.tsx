/** The latest announcements (lib/data/notices.ts), each under its date and linked to where it was published. */

'use client';

import { NOTICES } from '@/lib/data/notices';
import { fullDate } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';

export default function Notices() {
    const language = useLanguageStore(s => s.language);
    return (
        <ul className="rows text-sm">
            {NOTICES.map(({ date, title, issuer, href }) => (
                <li key={href}>
                    <time dateTime={date} className="tnum block text-xs font-semibold text-brand">{fullDate(`${date}T12:00`, language)}</time>
                    <p><a href={href} target="_blank" rel="noreferrer" className="link">{title[language]}</a></p>
                    <p className="text-xs text-ink-2">{issuer[language]}</p>
                </li>
            ))}
        </ul>
    );
}
