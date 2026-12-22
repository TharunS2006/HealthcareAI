/**
 * How many health centres the state has, as the Ministry's Rural Health
 * Statistics give them (lib/data/official/rhs.ts, from data.gov.in), beside
 * the whole of India and the norm the Ministry plans by.
 */

'use client';

import { useState } from 'react';
import { Section } from '@/components/ui/Page';
import { DEPLOYMENT } from '@/lib/config/deployment';
import { ALL_INDIA, RHS_BY_STATE, RHS_NORMS, RHS_SOURCES, rhsFor, type StateHealthInfrastructure } from '@/lib/data/official/rhs';
import { useSay } from '@/lib/hooks/useSay';
import { fullDate } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';

const count = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('en-IN'));

export default function StateFigures() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [state, setState] = useState(() => rhsFor(DEPLOYMENT.statisticsState)?.state ?? ALL_INDIA);
    const here = rhsFor(state) ?? RHS_BY_STATE[0];
    const india = rhsFor(ALL_INDIA) ?? RHS_BY_STATE[0];
    const alone = state === ALL_INDIA;

    const per = (people: number) => say(`1 per ${count(people)} people`, `${count(people)} लोगों पर 1`, `${count(people)} लोकांमागे 1`);
    const about = (n: number) => say(`Approx. ${n}`, `लगभग ${n}`, `सुमारे ${n}`);
    const rows: { label: string; year: string; of: (r: StateHealthInfrastructure) => number | null; norm?: string }[] = [
        { label: say('Sub-Centres', 'उप-केंद्र', 'उपकेंद्रे'), year: '2021-22', of: r => r.subHealthCentres, norm: per(RHS_NORMS.populationPerSubCentre) },
        { label: say('Primary Health Centres', 'प्राथमिक स्वास्थ्य केंद्र', 'प्राथमिक आरोग्य केंद्रे'), year: '2021-22', of: r => r.phcs, norm: per(RHS_NORMS.populationPerPhc) },
        { label: say('Community Health Centres', 'सामुदायिक स्वास्थ्य केंद्र', 'सामुदायिक आरोग्य केंद्रे'), year: '2020-21', of: r => r.chcsTotal, norm: per(RHS_NORMS.populationPerChc) },
        { label: say('District Hospitals', 'जिला अस्पताल', 'जिल्हा रुग्णालये'), year: '2021-22', of: r => r.districtHospitals },
        { label: say('Sub-Centres per PHC', 'प्रति PHC उप-केंद्र', 'प्रति PHC उपकेंद्रे'), year: '2021-22', of: r => r.shcPerPhc, norm: about(RHS_NORMS.subCentresPerPhc) },
        { label: say('Rural PHCs per rural CHC', 'प्रति ग्रामीण CHC ग्रामीण PHC', 'प्रति ग्रामीण CHC ग्रामीण PHC'), year: '2020-21', of: r => r.ruralPhcPerRuralChc, norm: about(RHS_NORMS.phcsPerChc) },
    ];
    const title = say('Public health facilities in the state', 'राज्य में सरकारी स्वास्थ्य केंद्र', 'राज्यातील सरकारी आरोग्य संस्था');

    return (
        <>
            <div className="filters joined one-line mb-5">
                <label htmlFor="rhs-state" className="label">{say('State or union territory', 'राज्य या केंद्रशासित प्रदेश', 'राज्य किंवा केंद्रशासित प्रदेश')}</label>
                <select id="rhs-state" value={state} onChange={e => setState(e.target.value)} className="input">
                    {RHS_BY_STATE.map(s => <option key={s.state} value={s.state}>{s.state}</option>)}
                </select>
            </div>
            <Section main id="state" title={title}>
                <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col">{say('Type of facility', 'केंद्र का प्रकार', 'संस्थेचा प्रकार')}</th>
                                <th scope="col" className="num">{state}</th>
                                {!alone && <th scope="col" className="num">{ALL_INDIA}</th>}
                                <th scope="col" className="num max-sm:hidden">{say('Norm', 'मानक', 'निकष')}</th>
                                <th scope="col" className="num max-sm:hidden">{say('Year', 'वर्ष', 'वर्ष')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(row => (
                                <tr key={row.label}>
                                    <th scope="row">
                                        {row.label}
                                        <span className="block font-normal text-ink-2 sm:hidden">{row.norm === undefined ? row.year : `${row.year}. ${say(`Norm: ${row.norm}`, `मानक: ${row.norm}`, `निकष: ${row.norm}`)}`}</span>
                                    </th>
                                    <td className="num font-semibold">{count(row.of(here))}</td>
                                    {!alone && <td className="num">{count(row.of(india))}</td>}
                                    <td className="num text-ink-2 max-sm:hidden">{row.norm ?? '-'}</td>
                                    <td className="num text-ink-2 max-sm:hidden">{row.year}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className="mt-3 space-y-1 text-sm text-ink-2">
                    <p>
                        {say(
                            'Norms by population are for plain areas; lower in hilly and tribal areas.',
                            'जनसंख्या के मानक मैदानी क्षेत्र के लिए हैं; पहाड़ी और आदिवासी क्षेत्र में कम।',
                            'लोकसंख्येचे निकष सपाट भागासाठी आहेत; डोंगराळ व आदिवासी भागात कमी.'
                        )}
                    </p>
                    <p>
                        {say('Source: Rural Health Statistics', 'स्रोत: ग्रामीण स्वास्थ्य सांख्यिकी', 'स्रोत: ग्रामीण आरोग्य सांख्यिकी')}{' '}
                        <a href={RHS_SOURCES.infrastructure2022.page} target="_blank" rel="noreferrer" className="link">2021-22</a>{' '}
                        {say('and', 'और', 'आणि')}{' '}
                        <a href={RHS_SOURCES.phcChc2021.page} target="_blank" rel="noreferrer" className="link">2020-21</a>
                        {say(
                            `, data.gov.in, as on ${fullDate(RHS_SOURCES.retrievedAt, language)}.`,
                            `, data.gov.in, ${fullDate(RHS_SOURCES.retrievedAt, language)} को उपलब्ध।`,
                            `, data.gov.in, ${fullDate(RHS_SOURCES.retrievedAt, language)} रोजी उपलब्ध.`
                        )}
                    </p>
                </div>
            </Section>
        </>
    );
}
