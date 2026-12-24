/**
 * How care is arranged from a village to the district hospital: the five kinds
 * of facility as stations down one line, each with the letters staff call it by
 * and the map marks it with, what it offers, and this district's own beside it.
 */

'use client';

import Link from 'next/link';
import { LEVELS, placeOf } from '@/lib/data/levels';
import { useLanguageStore } from '@/stores/languageStore';
import { useSay } from '@/lib/hooks/useSay';
import type { Facility } from '@/types/facility';

/** How many facilities a station names. A district has hundreds of Sub-Centres. */
const NAMED = 3;

export default function CareRoute({ facilities }: { facilities: readonly Facility[] }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    return (
        <ol aria-label={say('From your village to the district hospital', 'आपके गाँव से जिला अस्पताल तक', 'तुमच्या गावापासून जिल्हा रुग्णालयापर्यंत')}>
            {LEVELS.map((level, i) => {
                const last = i === LEVELS.length - 1;
                const here = facilities.filter(f => f.type === level.type);
                return (
                    <li key={level.type} className="relative pl-[3.75rem] [&:not(:last-child)]:pb-3.5 xl:grid xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:gap-x-4">
                        {!last && <span aria-hidden="true" className="absolute -bottom-1 left-[1.3125rem] top-1 w-0.5 bg-brand" />}
                        <span aria-hidden="true" className={`absolute left-0 top-0 w-11 border-2 border-brand text-center text-xs font-bold leading-5 ${last ? 'bg-brand text-on-brand' : 'bg-page text-brand'}`}>{level.code}</span>
                        <div>
                            <h2 className="text-base leading-snug text-brand">{level.name[language]}</h2>
                            <p className="text-sm text-ink-2">{level.brief[language]}</p>
                        </div>
                        <ul className="text-sm max-xl:mt-0.5">
                            {here.slice(0, NAMED).map(f => (
                                <li key={f.id}>
                                    <Link href={`/facilities?id=${encodeURIComponent(f.id)}`} className="link">{placeOf(f, language)}</Link>
                                    {f.beds.total > 0 && <span className="tnum text-ink-2">, <span className="whitespace-nowrap">{say(`${f.beds.total} beds`, `${f.beds.total} बिस्तर`, `${f.beds.total} खाटा`)}</span></span>}
                                </li>
                            ))}
                            {here.length > NAMED && (
                                <li>
                                    <Link href={`/facilities?type=${level.type}`} className="link">
                                        {say(`All ${here.length} ${level.plural.en}`, `सभी ${here.length} ${level.plural.hi}`, `सर्व ${here.length} ${level.plural.mr}`)}
                                    </Link>
                                </li>
                            )}
                        </ul>
                    </li>
                );
            })}
        </ol>
    );
}
