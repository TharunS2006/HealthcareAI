/**
 * The next clinic days at a level of care, soonest first. The days are the
 * usual ones for that level (lib/data/patientServices.ts), and the dates are
 * worked out from today.
 */

'use client';

import { useEffect, useState } from 'react';
import { TIER_SERVICE_SCHEDULE, clinicHours, nextOccurrence, type ServiceScheduleEntry } from '@/lib/data/patientServices';
import { useLanguageStore } from '@/stores/languageStore';
import { useSay } from '@/lib/hooks/useSay';
import type { FacilityType } from '@/types/facility';
import { dayMonth, dayName } from '@/lib/utils/time';

export default function ClinicDays({ level }: { level: FacilityType }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    // After mount: this is a static export, and "today" while it renders would
    // be the day it was built.
    const [days, setDays] = useState<{ entry: ServiceScheduleEntry; date: Date }[]>([]);
    const [today, setToday] = useState<number | null>(null);
    useEffect(() => {
        const now = new Date();
        setToday(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime());
        setDays(
            TIER_SERVICE_SCHEDULE[level]
                .map(entry => ({ entry, date: nextOccurrence(entry.weekday, now) }))
                .sort((a, b) => a.date.getTime() - b.date.getTime())
        );
    }, [level]);

    const when = (date: Date) => {
        const away = today === null ? null : Math.round((date.getTime() - today) / 86_400_000);
        if (away === 0) return say('Today', 'आज', 'आज');
        if (away === 1) return say('Tomorrow', 'कल', 'उद्या');
        return dayName(date, language);
    };

    return (
        // The three rows' height is held while the dates are worked out, so nothing jumps.
        <ul className="rows min-h-[10rem] text-sm">
            {days.map(({ entry, date }) => (
                <li key={entry.key} className="grid grid-cols-[5.25rem_1fr] gap-x-3">
                    <p>
                        <span className="block font-semibold text-brand">{when(date)}</span>
                        <span className="text-xs text-ink-2">{dayMonth(date, language)}</span>
                    </p>
                    <p>
                        <span className="block">{entry.label[language]}</span>
                        <span className="text-xs text-ink-2">{clinicHours(entry.time, language)}</span>
                    </p>
                </li>
            ))}
        </ul>
    );
}
