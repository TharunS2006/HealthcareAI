/** The next health days (lib/data/healthDays.ts), each beside its date as on a wall calendar. */

'use client';

import { useEffect, useState } from 'react';
import { comingHealthDays, type ComingDay } from '@/lib/data/healthDays';
import { monthShort } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';

const COUNT = 5;

export default function HealthCalendar() {
    const language = useLanguageStore(s => s.language);

    // After mount: this is a static export, and "today" while it renders would
    // be the day it was built.
    const [days, setDays] = useState<ComingDay[]>([]);
    useEffect(() => setDays(comingHealthDays(COUNT)), []);

    return (
        // The rows' height is held while the dates are worked out, so nothing jumps.
        <ul className="rows min-h-[18rem] text-sm">
            {days.map(({ name, note, starts, ends }) => {
                const last = ends.getDate();
                return (
                    <li key={name.en} className="flex items-center gap-3">
                        <p className="w-12 shrink-0 border-r border-brand-line pr-3 text-center text-brand">
                            <span className={`tnum block whitespace-nowrap font-bold ${last === starts.getDate() ? 'text-xl leading-6' : 'text-sm leading-6'}`}>
                                {starts.getDate()}{last !== starts.getDate() && `–${last}`}
                            </span>
                            <span className="block text-xs">{monthShort(starts, language)}</span>
                        </p>
                        <p>
                            <span className="block font-medium">{name[language]}</span>
                            {note && <span className="block text-xs text-ink-2">{note[language]}</span>}
                        </p>
                    </li>
                );
            })}
        </ul>
    );
}
