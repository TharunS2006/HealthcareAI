/**
 * The health facilities on a map of Sangamner taluka and its villages, with the
 * whole district in a small frame in the corner for the District Hospital. Each
 * stands where its village is, under the letters staff call its level of care
 * by, and opens the facility.
 *
 * The lines come with the app (lib/data/talukaMap.ts), so the map needs no
 * network and no one learns which facility was looked up.
 */

'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { LEVELS, levelOf, placeOf, shortName } from '@/lib/data/levels';
import { DISTRICT_MAP, MAP_SIZE, TALUKA_MAP, type MapGrid } from '@/lib/data/talukaMap';
import { useSay } from '@/lib/hooks/useSay';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import type { Facility } from '@/types/facility';

/** Where the boundaries come from. Their licence (ODbL) asks for this to be said beside the map. */
const SOURCE = 'https://github.com/datameet/indian_village_boundaries';

/** What lies on each side of the taluka. */
const NEIGHBOURS: readonly { x: number; y: number; name: Record<Language, string> }[] = [
    { x: 160, y: 24, name: { en: 'Nashik district', hi: 'नाशिक जिला', mr: 'नाशिक जिल्हा' } },
    { x: 288, y: 50, name: { en: 'Kopargaon', hi: 'कोपरगाँव', mr: 'कोपरगाव' } },
    { x: 324, y: 114, name: { en: 'Rahata', hi: 'राहाता', mr: 'राहाता' } },
    { x: 318, y: 336, name: { en: 'Rahuri', hi: 'राहुरी', mr: 'राहुरी' } },
    { x: 236, y: 396, name: { en: 'Parner', hi: 'पारनेर', mr: 'पारनेर' } },
    { x: 66, y: 421, name: { en: 'Pune district', hi: 'पुणे जिला', mr: 'पुणे जिल्हा' } },
    { x: 48, y: 330, name: { en: 'Akole', hi: 'अकोले', mr: 'अकोले' } },
];

/** Labels that would touch are moved down until they are this far apart. */
const LINE = 16;
/** East of this a name is written on the west side of its dot, clear of the taluka's boundary. */
const EAST = MAP_SIZE.width * 0.6;

/** High contrast draws every line in yellow. The many small ones step back there, so that the names stand out. */
const FAINT = '[[data-contrast=high]_&]:opacity-40';

interface Spot { facility: Facility; x: number; y: number }

function spot(facility: Facility, grid: MapGrid): Spot {
    const { lat, lng } = facility.location;
    return { facility, x: (lng - grid.west) * grid.perLng, y: (grid.north - lat) * grid.perLat };
}

const within = ({ x, y }: Spot, { width, height }: { width: number; height: number }) => x > 0 && x < width && y > 0 && y < height;

/** Each facility where it falls: on the taluka's map, or on the small one of the district. One in another district is on neither. */
function place(facilities: readonly Facility[]): { here: Spot[]; away: Spot[] } {
    const here = facilities.map(f => spot(f, TALUKA_MAP.grid)).filter(s => within(s, MAP_SIZE)).sort((a, b) => a.y - b.y);
    const away = facilities
        .filter(f => !here.some(s => s.facility.id === f.id))
        .map(f => spot(f, DISTRICT_MAP.grid))
        .filter(s => within(s, DISTRICT_MAP.size));
    return { here, away };
}

/** Whether the map has anything to show for these. */
export function onMap(facilities: readonly Facility[]): boolean {
    const { here, away } = place(facilities);
    return here.length + away.length > 0;
}

interface FacilityMapProps {
    facilities: readonly Facility[];
    /** The facility whose record is open beside the map. */
    chosen?: string;
    onChoose?: (id: string) => void;
    /** Says what the letters and lines stand for, on a page that does not say it beside the map. */
    legend?: boolean;
    /** Beside the line under the map. */
    children?: ReactNode;
    className?: string;
}

export default function FacilityMap({ facilities, chosen, onChoose, legend = false, children, className = '' }: FacilityMapProps) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    const { here, away } = place(facilities);

    let last = -LINE;
    const lines = here.map(s => (last = Math.max(s.y, last + LINE)));

    return (
        <figure className={`flex flex-col justify-between gap-1 [container-type:inline-size] ${className}`}>
            <div className="my-auto [@container(min-width:36rem)]:flex [@container(min-width:36rem)]:items-end">
                <svg
                    viewBox={`0 0 ${MAP_SIZE.width} ${MAP_SIZE.height}`}
                    role="group"
                    aria-label={say('Map of health facilities in Sangamner taluka', 'संगमनेर तहसील के स्वास्थ्य केंद्रों का नक्शा', 'संगमनेर तालुक्यातील आरोग्य संस्थांचा नकाशा')}
                    className="mx-auto block h-auto w-full max-w-[29rem]"
                >
                    <g aria-hidden="true" fill="none" strokeLinejoin="round">
                        <path d={TALUKA_MAP.outline} fill="rgb(var(--c-page))" />
                        <path d={TALUKA_MAP.villages} stroke="rgb(var(--c-brand-line))" strokeWidth="0.6" className={FAINT} />
                        <path d={TALUKA_MAP.outline} stroke="rgb(var(--c-brand))" strokeWidth="1.6" />

                        <rect x="0.5" y="0.5" width={DISTRICT_MAP.size.width} height={DISTRICT_MAP.size.height + 14} stroke="rgb(var(--c-brand-line))" />
                        <path d={DISTRICT_MAP.outline} fill="rgb(var(--c-page))" />
                        <path d={DISTRICT_MAP.talukas} stroke="rgb(var(--c-brand-line))" strokeWidth="0.6" className={FAINT} />
                        <path d={DISTRICT_MAP.here} fill="rgb(var(--c-brand-line))" />
                        <path d={DISTRICT_MAP.outline} stroke="rgb(var(--c-brand))" />
                    </g>

                    {/* A narrow map is drawn smaller, so the writing on it is set larger. */}
                    <g aria-hidden="true" textAnchor="middle" fill="rgb(var(--c-ink-3))" className="text-[12px] [@container(min-width:24rem)]:text-[11px]">
                        {NEIGHBOURS.map(({ x, y, name }) => <text key={name.en} x={x} y={y}>{name[language]}</text>)}
                        <text x={DISTRICT_MAP.size.width / 2} y={DISTRICT_MAP.size.height + 8} className="text-[11px] [@container(min-width:24rem)]:text-[10px]">{say('Ahilyanagar district', 'अहिल्यानगर जिला', 'अहिल्यानगर जिल्हा')}</text>
                    </g>

                    {/* Ten kilometres, and north. */}
                    <g aria-hidden="true" textAnchor="middle" fontSize="11" fill="rgb(var(--c-ink-2))" stroke="none">
                        <path d={`M270 412v5h${(TALUKA_MAP.grid.perLat / 11.06).toFixed(1)}v-5`} fill="none" stroke="rgb(var(--c-ink-2))" />
                        <text x="301" y="410">{say('10 km', '10 किमी', '10 किमी')}</text>
                        <path d="M301 365l4.5 14-4.5-3-4.5 3z" />
                        <text x="301" y="391">{say('N', 'उ', 'उ')}</text>
                    </g>

                    {away.map(s => <Marker key={s.facility.id} {...s} line={s.y} chosen={s.facility.id === chosen} onChoose={onChoose} />)}
                    {here.map((s, i) => <Marker key={s.facility.id} {...s} line={lines[i]} name={s.x > EAST ? 'west' : 'east'} chosen={s.facility.id === chosen} onChoose={onChoose} />)}
                </svg>
                {legend && <Legend />}
            </div>
            <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-ink-2">
                <span>
                    {say('Village boundaries: ', 'गाँव की सीमाएँ: ', 'गावांच्या सीमा: ')}
                    <a href={SOURCE} target="_blank" rel="noreferrer" className="link">DataMeet (ODbL)</a>
                </span>
                {children}
            </figcaption>
        </figure>
    );
}

/** What the letters and lines stand for, as the legend in the corner of a printed map. */
function Legend() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const lines: { sample: string; name: string }[] = [
        { sample: 'border-t-2 border-brand', name: say('Taluka boundary', 'तहसील की सीमा', 'तालुक्याची सीमा') },
        { sample: `border-t border-brand-line ${FAINT}`, name: say('Village boundary', 'गाँव की सीमा', 'गावाची सीमा') },
        { sample: 'h-3 bg-brand-line', name: say('Sangamner taluka in the district', 'जिले में संगमनेर तहसील', 'जिल्ह्यातील संगमनेर तालुका') },
    ];
    return (
        <div className="border border-brand-line bg-page px-3 py-2 text-xs">
            <h3 className="text-sm text-brand">{say('Legend', 'संकेत सूची', 'सूची')}</h3>
            <div className="mt-1 grid gap-x-6 gap-y-1 [@container(min-width:27rem)_and_(max-width:35.99rem)]:grid-cols-2">
            <ul className="space-y-1">
                {LEVELS.map(level => (
                    <li key={level.type} className="flex items-center gap-2">
                        <span className={`w-8 shrink-0 border border-brand text-center font-bold leading-4 ${level.type === 'DH' ? 'bg-brand text-on-brand' : 'text-brand'}`}>{level.code}</span>
                        {level.name[language]}
                    </li>
                ))}
            </ul>
            <ul className="space-y-1">
                {lines.map(({ sample, name }) => (
                    <li key={name} className="flex items-center gap-2">
                        <span aria-hidden="true" className={`w-8 shrink-0 ${sample}`} />
                        {name}
                    </li>
                ))}
            </ul>
            </div>
        </div>
    );
}

interface MarkerProps extends Spot {
    /** How far down the letters stand, which is where the dot is unless another name is there. */
    line: number;
    /** The side of the dot the name is on. Without one the letters alone stand on the spot: the district's map has no room for more. */
    name?: 'east' | 'west';
    chosen: boolean;
    onChoose?: (id: string) => void;
}

/** A dot at the village, and beside it the letters of the level and the name of the place. */
function Marker({ facility, x, y, line, name, chosen, onChoose }: MarkerProps) {
    const language = useLanguageStore(s => s.language);
    const level = levelOf(facility.type);
    const plate = level.code.length > 2 ? 27 : 20;
    const left = name === 'east' ? x + 7 : name === 'west' ? x - 7 - plate : x - plate / 2;
    const solid = chosen || !name;
    return (
        <Link
            href={`/facilities?id=${encodeURIComponent(facility.id)}`}
            onClick={onChoose && (event => { event.preventDefault(); onChoose(facility.id); })}
            aria-label={`${shortName(facility, language)}, ${level.name[language]}`}
            aria-current={chosen || undefined}
            className="group"
        >
            {/* What answers to a tap: the dot, the letters and the name, or a finger's width around the letters alone. */}
            <rect x={name === 'east' ? x - 6 : name === 'west' ? left - 90 : x - 24} y={name ? line - 9 : line - 20} width={name ? plate + 103 : 48} height={name ? 18 : 40} fill="transparent" />
            {name && <circle cx={x} cy={y} r="3.6" fill="rgb(var(--c-brand))" stroke="rgb(var(--c-page))" strokeWidth="1.2" />}
            <rect x={left} y={line - 7} width={plate} height="14" fill={solid ? 'rgb(var(--c-brand))' : 'rgb(var(--c-page))'} stroke="rgb(var(--c-brand))" strokeWidth="1.2" />
            <text x={left + plate / 2} y={line + 3.6} textAnchor="middle" fontSize="10" fontWeight="700" fill={solid ? 'rgb(var(--c-on-brand))' : 'rgb(var(--c-brand))'}>{level.code}</text>{' '}
            {name && (
                <text
                    x={name === 'east' ? left + plate + 4 : left - 4}
                    y={line + 4}
                    textAnchor={name === 'east' ? 'start' : 'end'}
                    fontWeight={chosen ? 700 : 600}
                    fill="rgb(var(--c-brand))"
                    stroke="rgb(var(--c-page))"
                    strokeWidth="3"
                    strokeLinejoin="round"
                    paintOrder="stroke"
                    className="text-[13.5px] underline-offset-2 group-hover:underline [@container(min-width:24rem)]:text-[12px]"
                >
                    {placeOf(facility, language)}
                </text>
            )}
        </Link>
    );
}
