/**
 * The directory of health centres: what each level of care offers, which
 * centres there are, and what is available where. Beds, staff and services are
 * as each facility's record states them (the Super Admin keeps that list), not
 * a live count.
 *
 * Home links here with ?q= (a search), ?need= (one of lib/data/careNeeds.ts),
 * ?type= (one level of care, lib/data/levels.ts) or ?id= (one centre).
 */

'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import FacilityMap, { onMap } from '@/components/public/FacilityMap';
import Icon from '@/components/ui/Icon';
import { Empty, Facts, Page, PageHead, Section } from '@/components/ui/Page';
import { canAccessRoute } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { dep } from '@/lib/config/deployment';
import { CARE_NEEDS, meetsNeed, needsMatching } from '@/lib/data/careNeeds';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { LEVELS, fullName, levelOf, levelRank, placeOf } from '@/lib/data/levels';
import { serviceName } from '@/lib/data/serviceNames';
import { clinicHours } from '@/lib/data/patientServices';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import type { Facility, FacilityType } from '@/types/facility';

/** The list's columns from 640px: the facility, its timings, its beds, and the arrow. */
const COLUMNS = 'gap-x-4 px-4 sm:grid-cols-[13rem_minmax(0,1fr)_3rem_1.25rem]';

/** From here a facility's record opens beside the list. On a narrower screen it opens in the list, under its name. */
const BESIDE = '(min-width: 64rem)';

const rowId = (facilityId: string) => `facility-${facilityId}`;

/** To a facility that was chosen somewhere else than in the list. */
function goToRow(facilityId: string) {
    const row = document.getElementById(rowId(facilityId));
    row?.scrollIntoView();
    row?.focus({ preventScroll: true });
}

export default function FacilitiesPage() {
    // The search in the address is read in the browser; the page itself is static.
    return (
        <Suspense fallback={<Directory query="" need="" type="" id="" />}>
            <FromAddress />
        </Suspense>
    );
}

function FromAddress() {
    const params = useSearchParams();
    const [query, need, type, id] = [params.get('q') ?? '', params.get('need') ?? '', params.get('type') ?? '', params.get('id') ?? ''];
    return <Directory key={`${query}|${need}|${type}|${id}`} query={query} need={need} type={type} id={id} />;
}

function Directory({ query, need, type, id }: { query: string; need: string; type: string; id: string }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const mayRefer = canAccessRoute(session?.role ?? null, '/referrals');

    const [search, setSearch] = useState(query);
    const [needKey, setNeedKey] = useState(CARE_NEEDS.some(n => n.key === need) ? need : '');
    const [level, setLevel] = useState<FacilityType | ''>(LEVELS.find(l => l.type === type)?.type ?? '');
    const [chosen, setChosen] = useState(id);
    const wide = useMediaQuery(BESIDE);

    useEffect(() => {
        if (id && !window.matchMedia(BESIDE).matches) goToRow(id);
    }, [id]);

    const { facilities: stored, loadAll } = useFacilityStore();
    useEffect(() => {
        void loadAll();
    }, [loadAll]);
    // The list the app ships with, until this device's own has loaded.
    const network = stored.length > 0 ? stored : FACILITY_NETWORK;

    const found = useMemo(() => {
        const q = search.trim().toLowerCase();
        const meant = needsMatching(q);
        const picked = CARE_NEEDS.find(n => n.key === needKey);
        return network.filter(f => {
            if (level && f.type !== level) return false;
            if (picked && !meetsNeed(f, picked)) return false;
            if (!q) return true;
            const words = [f.name, f.nameMarathi, f.tehsil, f.medicalOfficerInCharge, levelOf(f.type).name.hi, levelOf(f.type).name.mr, levelOf(f.type).code, ...f.services, ...f.equipment];
            return words.some(word => word?.toLowerCase().includes(q)) || meant.some(n => meetsNeed(f, n));
        }).sort((a, b) => levelRank(a.type) - levelRank(b.type));
    }, [network, search, needKey, level]);

    const selected = found.find(f => f.id === chosen);
    // A wide screen always has a centre open beside the list; a phone only when one is tapped.
    const beside = selected ?? found[0];

    const chooseOnMap = (facilityId: string) => {
        setChosen(facilityId);
        if (!wide) requestAnimationFrame(() => goToRow(facilityId));
    };

    const taluka = dep('subDivision', language);
    const district = dep('district', language);
    const count = found.length;

    return (
        <Page className="[container-type:inline-size]">
            <PageHead
                title={say('Health facilities', 'स्वास्थ्य केंद्र', 'आरोग्य संस्था')}
                note={taluka && district ? say(`${taluka} taluka, ${district} district`, `${taluka} तहसील, ${district} जिला`, `${taluka} तालुका, ${district} जिल्हा`) : undefined}
            />

            <form role="search" onSubmit={e => e.preventDefault()} className="filters mb-5 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-[1.4fr_1fr_1fr]">
                <div>
                    <label htmlFor="facility-search" className="label">{say('Village, facility or service', 'गाँव, केंद्र या सेवा', 'गाव, संस्था किंवा सेवा')}</label>
                    <input id="facility-search" type="search" value={search} onChange={e => setSearch(e.target.value)} className="input" />
                </div>
                <div>
                    <label htmlFor="facility-need" className="label">{say('Service required', 'आवश्यक सेवा', 'आवश्यक सेवा')}</label>
                    <select id="facility-need" value={needKey} onChange={e => setNeedKey(e.target.value)} className="input">
                        <option value="">{say('All services', 'सभी सेवाएँ', 'सर्व सेवा')}</option>
                        {CARE_NEEDS.map(n => <option key={n.key} value={n.key}>{n.label[language]}</option>)}
                    </select>
                </div>
                <div>
                    <label htmlFor="facility-level" className="label">{say('Type of facility', 'केंद्र का प्रकार', 'संस्थेचा प्रकार')}</label>
                    <select id="facility-level" value={level} onChange={e => setLevel(e.target.value as FacilityType | '')} className="input">
                        <option value="">{say('All types', 'सभी प्रकार', 'सर्व प्रकार')}</option>
                        {LEVELS.map(l => <option key={l.type} value={l.type}>{l.name[language]}</option>)}
                    </select>
                </div>
            </form>

            {/* The open record stays in view beside the list and the map under it. The map
                has a column of its own where there is room for one: not beside the staff
                menu, nor with larger text on a small screen. */}
            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr] lg:gap-6 [@container(min-width:76rem)]:grid-cols-[minmax(0,1fr)_21rem_22rem]">
                <Section
                    id="centres"
                    title={say('List of health facilities', 'स्वास्थ्य केंद्रों की सूची', 'आरोग्य संस्थांची यादी')}
                    aside={
                        <span role="status">
                            {count === network.length
                                ? say(`Total: ${count}`, `कुल: ${count}`, `एकूण: ${count}`)
                                : say(`${count} of ${network.length}`, `${network.length} में से ${count}`, `${network.length} पैकी ${count}`)}
                        </span>
                    }
                >
                    {count === 0 ? (
                        <Empty>
                            {say('No facility found.', 'कोई केंद्र नहीं मिला।', 'संस्था सापडली नाही.')}{' '}
                            <button type="button" onClick={() => { setSearch(''); setNeedKey(''); setLevel(''); }} className="btn-text">{say('Clear filters', 'फ़िल्टर हटाएँ', 'फिल्टर काढा')}</button>
                        </Empty>
                    ) : (
                        <div className="flush">
                        {/* The list's columns, named as a register names them. The rows say the same to a screen reader. */}
                        <div aria-hidden="true" className={`hidden border-b border-brand-line bg-wash py-[0.4375rem] text-sm font-semibold text-brand sm:grid ${COLUMNS}`}>
                            <span>{say('Facility', 'केंद्र', 'संस्था')}</span>
                            <span>{say('Timings', 'समय', 'वेळ')}</span>
                            <span className="text-right">{say('Beds', 'बिस्तर', 'खाटा')}</span>
                        </div>
                        <ol className="divide-y divide-brand-line">
                            {LEVELS.filter(l => found.some(f => f.type === l.type)).map(l => (
                                <li key={l.type}>
                                    <div className="border-b border-line bg-wash px-4 py-1.5">
                                        <h3 className="text-brand">{l.name[language]}</h3>
                                        <p className="text-sm text-ink-2">{l.offers[language]}</p>
                                    </div>
                                    <ul className="divide-y divide-line">
                                        {found.filter(f => f.type === l.type).map(f => (
                                            <li key={f.id}>
                                                <button
                                                    id={rowId(f.id)}
                                                    type="button"
                                                    onClick={() => setChosen(chosen === f.id ? '' : f.id)}
                                                    aria-expanded={selected?.id === f.id}
                                                    className={`grid w-full grid-cols-[minmax(0,1fr)_auto_1.25rem] items-center py-2.5 text-left hover:bg-brand-tint ${COLUMNS} ${beside?.id === f.id ? 'lg:bg-brand lg:text-on-brand lg:hover:bg-brand lg:[&_*]:text-inherit' : ''}`}
                                                >
                                                    <span className="link font-semibold">{placeOf(f, language)}</span>
                                                    <span className="text-sm text-ink-2 max-sm:col-start-1 max-sm:row-start-2">{hours(f.operatingHours, say, language)}</span>
                                                    <span className="tnum text-right text-sm max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1">
                                                        {f.beds.total > 0 ? f.beds.total : <span className="max-sm:hidden">{say('Nil', 'शून्य', 'नाही')}</span>}
                                                        {f.beds.total > 0 && <span className="sm:sr-only"> {say('beds', 'बिस्तर', 'खाटा')}</span>}
                                                    </span>
                                                    <Icon name="chevron-down" className={`h-5 w-5 text-ink-3 max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1 lg:-rotate-90 ${selected?.id === f.id ? 'rotate-180' : ''}`} />
                                                </button>
                                                {selected?.id === f.id && <div className="border-t border-line lg:hidden"><Details facility={f} mayRefer={mayRefer} staff={Boolean(session)} /></div>}
                                            </li>
                                        ))}
                                    </ul>
                                </li>
                            ))}
                        </ol>
                        </div>
                    )}
                </Section>

                {beside && (
                    <aside aria-label={beside.name} className="box sticky top-[calc(var(--header-h)+var(--sat)+1rem)] row-span-2 hidden lg:block">
                        <div className="box-head"><h2>{fullName(beside, language)}</h2></div>
                        <Details facility={beside} mayRefer={mayRefer} staff={Boolean(session)} />
                    </aside>
                )}

                {onMap(found) && (
                    <Section
                        id="map"
                        title={say('Map', 'नक्शा', 'नकाशा')}
                        className="[@container(min-width:76rem)]:sticky [@container(min-width:76rem)]:top-[calc(var(--header-h)+var(--sat)+1rem)] [@container(min-width:76rem)]:col-start-3 [@container(min-width:76rem)]:row-span-2 [@container(min-width:76rem)]:row-start-1"
                    >
                        <div className="flush bg-brand-tint p-3">
                            <FacilityMap legend facilities={found} chosen={(wide ? beside : selected)?.id} onChoose={chooseOnMap} />
                        </div>
                    </Section>
                )}
            </div>
        </Page>
    );
}

function Details({ facility: f, mayRefer, staff }: { facility: Facility; mayRefer: boolean; staff: boolean }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    const facts: [string, React.ReactNode][] = [
        [say('Address', 'पता', 'पत्ता'), f.location.address],
        [say('Timings', 'समय', 'वेळ'), hours(f.operatingHours, say, language)],
        [say('In charge', 'प्रभारी', 'प्रभारी'), f.medicalOfficerInCharge],
        [say('Doctors', 'डॉक्टर', 'डॉक्टर'), f.staff.doctors > 0 ? f.staff.doctors : say('Nil. Nurse-led facility.', 'शून्य। नर्स द्वारा संचालित केंद्र।', 'नाही. परिचारिका संचालित संस्था.')],
        [say('Beds', 'बिस्तर', 'खाटा'), f.beds.total > 0 ? bedCount(f, say) : say('Nil', 'शून्य', 'नाही')],
        [say('Ambulances', 'एम्बुलेंस', 'रुग्णवाहिका'), f.ambulanceAvailable > 0 ? f.ambulanceAvailable : say('Nil. Call 108.', 'शून्य। 108 पर कॉल करें।', 'नाही. 108 वर कॉल करा.')],
        [say('Services', 'सेवाएँ', 'सेवा'), <ul key="services">{f.services.map(s => <li key={s}>{serviceName(s, language)}</li>)}</ul>],
        ...(staff && f.equipment.length > 0 ? [[say('Equipment', 'उपकरण', 'उपकरणे'), f.equipment.join(', ')] as [string, React.ReactNode]] : []),
    ];

    return (
        <>
            <Facts items={facts} />

            {/* Staff only: /referrals answers 403 to a visitor. */}
            {mayRefer && (
                <div className="border-t border-line px-4 py-3">
                    <Link href="/referrals" className="btn btn-primary">{say('Refer a patient', 'मरीज़ रेफर करें', 'रुग्ण संदर्भित करा')}</Link>
                    {!f.isOnline && (
                        <p className="mt-2 text-sm text-ink-2">
                            {say(
                                'Not yet on the NalamMesh network. Confirm by phone before referral.',
                                'अभी नलममेश नेटवर्क पर नहीं है। रेफर करने से पहले फ़ोन पर पुष्टि करें।',
                                'अद्याप नलममेश नेटवर्कवर नाही. संदर्भित करण्यापूर्वी फोनवर खात्री करा.'
                            )}
                        </p>
                    )}
                </div>
            )}
        </>
    );
}

/** "30 (maternity 12, ICU 4)" */
function bedCount(f: Facility, say: Say): string {
    const { maternity, icu, total } = f.beds;
    const parts = [
        maternity?.total ? say(`maternity ${maternity.total}`, `प्रसूति ${maternity.total}`, `प्रसूती ${maternity.total}`) : '',
        icu?.total ? say(`ICU ${icu.total}`, `आईसीयू ${icu.total}`, `अतिदक्षता ${icu.total}`) : '',
    ].filter(Boolean).join(', ');
    return parts ? `${total} (${parts})` : String(total);
}

/** The hours in a facility's record, as a notice board has them: "OPD 8 am to 2 pm, emergency 24 hours". */
function hours(recorded: string, say: Say, language: Language): string {
    if (/^24 hours open$/i.test(recorded.trim())) return say('24 hours', '24 घंटे', '24 तास');
    const spoken = (from: string, a: string, to: string, b: string) => {
        const clock = (time: string, half: string) => `${time.includes(':') ? time : `${time}:00`} ${half.toUpperCase()}`;
        return clinicHours(`${clock(from, a)} – ${clock(to, b)}`, language);
    };
    return recorded
        .replace(/ \(Field Visits (\d+)-(\d+) (AM|PM)\)/i, (_, from, to, half) => `, ${say('home visits', 'गृह भेंट', 'गृहभेटी')} ${spoken(from, half, to, half)}`)
        .replace(/(\d+(?::\d\d)?) ?(AM|PM) - (\d+(?::\d\d)?) ?(AM|PM)/gi, (_, from, a, to, b) => spoken(from, a, to, b))
        .replace(/OPD: /, say('OPD ', 'ओपीडी ', 'ओपीडी '))
        .replace(/Emergency 24x7/, say('emergency 24 hours', 'आपातकाल 24 घंटे', 'आपत्कालीन 24 तास'));
}
