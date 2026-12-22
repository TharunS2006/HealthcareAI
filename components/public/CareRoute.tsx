/**
 * How care is arranged from a village to the district hospital: the five kinds
 * of facility as stations on one line, each with the letters staff call it by,
 * what it offers, and this district's own under it. The list has them all.
 */

'use client';

import Link from 'next/link';
import { LEVELS, placeOf } from '@/lib/data/levels';
import { useLanguageStore } from '@/stores/languageStore';
import { useSay } from '@/lib/hooks/useSay';
import type { Facility } from '@/types/facility';

/** How many facilities a station names. A district has hundreds of Sub-Centres. */
const NAMED = 3;

export default function CareRoute({ facilities }: { facilities: Facility[] }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    return (
        // Down the page on a phone, across it on a wide screen. There each column is
        // as wide as its name, and the five share their rows, so the places line up.
        <ol
            aria-label={say('From your village to the district hospital', 'आपके गाँव से जिला अस्पताल तक', 'तुमच्या गावापासून जिल्हा रुग्णालयापर्यंत')}
            className="grid grid-cols-1 bg-page px-5 pb-1 pt-5 lg:grid-cols-[repeat(5,auto)] lg:grid-rows-[repeat(3,auto)] lg:gap-x-4 lg:pb-5 xl:px-6"
        >
            {LEVELS.map((level, i) => {
                const last = i === LEVELS.length - 1;
                const here = facilities.filter(f => f.type === level.type);
                return (
                    <li key={level.type} className="relative pb-4 pl-[3.75rem] lg:row-span-3 lg:grid lg:grid-rows-subgrid lg:gap-0 lg:pb-0 lg:pl-0 lg:pt-8">
                        {!last && <span aria-hidden="true" className="absolute -bottom-1 left-[1.3125rem] top-1 w-0.5 bg-brand lg:-right-4 lg:bottom-auto lg:left-0 lg:top-[0.6875rem] lg:h-0.5 lg:w-auto" />}
                        <span aria-hidden="true" className={`absolute left-0 top-0 w-11 border-2 border-brand text-center text-xs font-bold leading-5 ${last ? 'bg-brand text-on-brand' : 'bg-page text-brand'}`}>{level.code}</span>
                        <h2 className="text-base leading-snug text-brand">{level.name[language]}</h2>
                        <p className="text-sm text-ink-2 lg:mt-0.5 lg:w-0 lg:min-w-full">{level.brief[language]}</p>
                        <ul className="mt-0.5 text-sm lg:mt-2 lg:w-0 lg:min-w-full">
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
