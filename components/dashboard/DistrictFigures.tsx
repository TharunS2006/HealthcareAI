/**
 * The district's indicators: what the records add up to, what happened to
 * patients with a danger sign, the travel patients were spared, and how each
 * centre stands against the norm for its level.
 *
 * Every table says where its numbers come from, because the district service
 * and the officer's own device can give different ones: the service holds
 * every record sent to it, the device only the patients the district acts on.
 * A rate with nothing to measure says "No data", never zero.
 */

'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { Empty, Notice, Section } from '@/components/ui/Page';
import type { DistrictFigures as Figures } from '@/lib/analytics/districtFigures';
import type { FacilityScorecard, ScorecardPart, TravelSavings } from '@/lib/analytics/facilityMetrics';
import { neededService } from '@/lib/analytics/scorecardWords';
import { canAccessRoute, type StaffRole } from '@/lib/auth/permissions';
import { inScope, REFERRALS_ONLY } from '@/lib/config/scope';
import { useSay } from '@/lib/hooks/useSay';
import type { DistrictOverview } from '@/lib/sync/cloudRecords';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime, dateTime } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';

export type Source =
    | { from: 'service'; overview: DistrictOverview }
    /** The service's last answer; it cannot be reached now. */
    | { from: 'earlier'; overview: DistrictOverview; at: number }
    | { from: 'asking' }
    | { from: 'device' };

export default function DistrictFigures({ figures: f, source, travel, scorecards, role }: {
    figures: Figures;
    source: Source;
    travel: TravelSavings;
    scorecards: FacilityScorecard[];
    role: StaffRole;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const overview = source.from === 'service' || source.from === 'earlier' ? source.overview : null;
    const danger = f.dangerSigns;
    // Referred, and neither admitted nor on the way: every centre asked said no.
    const turnedAway = danger.escalated - danger.reachedDefinitiveCare - danger.inTransit;
    const of = (part: number, whole: number) => say(`${part} of ${whole}`, `${whole} में ${part}`, `${whole} पैकी ${part}`);
    const pct = (value: number | null) => (value === null ? null : `${value}%`);

    /** `value` is null where there is nothing to measure. */
    const rows = ([
        {
            label: say('Patients registered', 'पंजीकृत मरीज़', 'नोंदणीकृत रुग्ण'),
            value: f.patients,
            note: [
                say(`Emergency: ${f.triage.red}`, `आपातकालीन: ${f.triage.red}`, `आपत्कालीन: ${f.triage.red}`),
                say(`Urgent: ${f.triage.yellow}`, `तत्काल: ${f.triage.yellow}`, `तातडीचे: ${f.triage.yellow}`),
                say(`Routine: ${f.triage.green}`, `सामान्य: ${f.triage.green}`, `सामान्य: ${f.triage.green}`),
                // Uploaded without a triage result, so in none of the three.
                f.triage.unrecorded > 0 && say(`No triage: ${f.triage.unrecorded}`, `ट्राइएज नहीं हुआ: ${f.triage.unrecorded}`, `ट्राइएज न झालेले: ${f.triage.unrecorded}`),
            ].filter(Boolean).join(', '),
        },
        {
            label: say('High-risk patients', 'उच्च जोखिम वाले मरीज़', 'अतिजोखमीचे रुग्ण'), href: '/followup',
            value: f.highRiskPatients,
            note: say('Emergency at triage, or marked for follow-up', 'ट्राइएज में आपातकालीन, या फॉलो-अप के लिए चिह्नित', 'ट्राइएजमध्ये आपत्कालीन, किंवा पाठपुराव्यासाठी चिन्हांकित'),
        },
        {
            label: say('Active referrals', 'सक्रिय रेफरल', 'सक्रिय संदर्भ'), href: '/referrals',
            value: f.openReferrals,
            note: say(`In transit: ${f.inTransit}`, `रास्ते में: ${f.inTransit}`, `प्रवासात: ${f.inTransit}`),
        },
        {
            label: say('Referral completion rate', 'रेफरल पूर्णता दर', 'संदर्भ पूर्णता दर'),
            value: pct(f.referralCompletionPct),
            note: say(`Reached the hospital: ${of(f.referralsCompleted, f.referralsDecided)}. Active referrals excluded.`, `अस्पताल पहुँचे: ${of(f.referralsCompleted, f.referralsDecided)}। सक्रिय रेफरल शामिल नहीं।`, `रुग्णालयात पोहोचले: ${of(f.referralsCompleted, f.referralsDecided)}. सक्रिय संदर्भ वगळून.`),
        },
        {
            label: say('Patients waiting, OPD', 'प्रतीक्षारत मरीज़, ओपीडी', 'प्रतीक्षेतील रुग्ण, ओपीडी'), href: '/queue',
            value: f.queue.waiting,
            note: say('Token issued, not yet called', 'टोकन जारी, अभी बुलाए नहीं गए', 'टोकन दिले, अजून बोलावले नाही'),
        },
        {
            label: say('Average waiting time, OPD', 'औसत प्रतीक्षा समय, ओपीडी', 'सरासरी प्रतीक्षा वेळ, ओपीडी'), from: '/queue',
            value: f.queue.avgWaitMinutes === null ? null : say(`${f.queue.avgWaitMinutes} min`, `${f.queue.avgWaitMinutes} मिनट`, `${f.queue.avgWaitMinutes} मिनिटे`),
            note: say(`Token to call. Patients seen: ${f.queue.consulted}`, `टोकन से बुलाने तक। देखे गए मरीज़: ${f.queue.consulted}`, `टोकनपासून बोलावेपर्यंत. तपासलेले रुग्ण: ${f.queue.consulted}`),
        },
        {
            label: say('Essential medicines in adequate stock', 'पर्याप्त स्टॉक वाली आवश्यक दवाएँ', 'पुरेसा साठा असलेली अत्यावश्यक औषधे'), href: '/medicine',
            value: pct(f.medicines.availabilityPct),
            note: say(`IPHS list: ${of(f.medicines.adequate, f.medicines.essentialLines)}`, `IPHS सूची: ${of(f.medicines.adequate, f.medicines.essentialLines)}`, `IPHS यादी: ${of(f.medicines.adequate, f.medicines.essentialLines)}`),
        },
        {
            label: say('High-risk mothers with visits up to date', 'उच्च जोखिम वाली माताएँ, जिनकी सभी जाँचें समय पर', 'वेळेवर भेटी झालेल्या अतिजोखमीच्या माता'), from: '/followup',
            value: pct(f.maternal.pct),
            note: say(`No visit overdue: ${of(f.maternal.onSchedule, f.maternal.flagged)}`, `कोई जाँच बकाया नहीं: ${of(f.maternal.onSchedule, f.maternal.flagged)}`, `भेट थकीत नाही: ${of(f.maternal.onSchedule, f.maternal.flagged)}`),
        },
    ] as { label: string; /** The screen it opens. */ href?: string; /** The screen it is counted from, if not that one. */ from?: string; value: ReactNode; note: string }[])
        .filter(row => inScope(row.from ?? row.href ?? '/'));

    return (
        <div className="space-y-5">
            <Section
                main
                id="district-figures"
                title={say('District indicators', 'जिले के संकेतक', 'जिल्ह्याचे निर्देशक')}
                aside={source.from === 'service' && (overview?.records_through
                    ? say(`Source: district service, up to ${dateTime(overview.records_through, language)}`, `स्रोत: जिला सेवा, ${dateTime(overview.records_through, language)} तक`, `स्रोत: जिल्हा सेवा, ${dateTime(overview.records_through, language)} पर्यंत`)
                    : say('Source: district service', 'स्रोत: जिला सेवा', 'स्रोत: जिल्हा सेवा'))}
            >
                <SourceNote source={source} />
                <table className="table">
                    <thead>
                        <tr>
                            <th scope="col">{say('Indicator', 'संकेतक', 'निर्देशक')}</th>
                            <th scope="col" className="num w-28">{say('Figure', 'आँकड़ा', 'आकडा')}</th>
                            <th scope="col" className="w-1/2 max-sm:hidden">{say('Basis', 'आधार', 'आधार')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(row => (
                            <tr key={row.label}>
                                <th scope="row">
                                    {row.href && canAccessRoute(role, row.href) ? <Link href={row.href} className="link">{row.label}</Link> : row.label}
                                    <span className="block font-normal text-ink-2 sm:hidden">{row.note}</span>
                                </th>
                                {row.value === null
                                    ? <td className="num text-ink-2">{say('No data', 'आँकड़े नहीं', 'आकडेवारी नाही')}</td>
                                    : <td className="num text-base font-bold">{row.value}</td>}
                                <td className="max-sm:hidden">{row.note}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Section>

            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
                <Section id="danger-signs" title={say('Patients with danger signs', 'ख़तरे के लक्षण वाले मरीज़', 'धोक्याची लक्षणे असलेले रुग्ण')}>
                    {danger.detected === 0 ? <Empty>{say('No patients recorded.', 'कोई मरीज़ दर्ज नहीं।', 'रुग्णांची नोंद नाही.')}</Empty> : (
                        <Ledger rows={[
                            { label: say('Identified', 'पहचाने गए', 'आढळलेले'), value: danger.detected },
                            danger.awaitingEscalation > 0 && { label: say('Not referred', 'रेफर नहीं किए गए', 'संदर्भित न केलेले'), value: danger.awaitingEscalation, urgent: true, note: say('Contact the facility today.', 'आज ही केंद्र से संपर्क करें।', 'आजच संस्थेशी संपर्क साधा.') },
                            { label: say('Referred', 'रेफर किए गए', 'संदर्भित'), value: danger.escalated },
                            { label: say('Admitted', 'भर्ती', 'दाखल'), value: danger.reachedDefinitiveCare, under: true },
                            danger.inTransit > 0 && { label: say('Not yet admitted', 'अभी भर्ती नहीं', 'अजून दाखल नाहीत'), value: danger.inTransit, under: true },
                            turnedAway > 0 && { label: say('Rejected, not referred elsewhere', 'अस्वीकृत, अन्यत्र रेफर नहीं', 'नाकारलेले, अन्यत्र संदर्भित नाही'), value: turnedAway, under: true, urgent: true },
                        ]} />
                    )}
                </Section>

                {!REFERRALS_ONLY && <Section id="travel" title={say('Travel to the District Hospital avoided', 'जिला अस्पताल की यात्रा की बचत', 'जिल्हा रुग्णालयापर्यंतच्या प्रवासाची बचत')}>
                    {travel.episodesResolvedLocally === 0 ? <Empty>{say('No data. All patients on this device were referred.', 'आँकड़े नहीं। इस डिवाइस के सभी मरीज़ रेफर किए गए।', 'आकडेवारी नाही. या उपकरणावरील सर्व रुग्णांना संदर्भित केले.')}</Empty> : (
                        <>
                            <Ledger rows={[
                                { label: say('Patients treated at a facility near home', 'घर के पास के केंद्र पर इलाज', 'घराजवळच्या संस्थेत उपचार'), value: travel.episodesResolvedLocally },
                                { label: say('Distance, both ways', 'दूरी, आना-जाना', 'अंतर, येणे-जाणे'), value: say(`${Math.round(travel.kilometresAvoided).toLocaleString('en-IN')} km`, `${Math.round(travel.kilometresAvoided).toLocaleString('en-IN')} किमी`, `${Math.round(travel.kilometresAvoided).toLocaleString('en-IN')} किमी`) },
                                { label: say('Time, both ways', 'समय, आना-जाना', 'वेळ, येणे-जाणे'), value: say(`${Math.round(travel.hoursAvoided)} hours`, `${Math.round(travel.hoursAvoided)} घंटे`, `${Math.round(travel.hoursAvoided)} तास`) },
                            ]} />
                            <p className="mt-3 text-sm text-ink-2">
                                {say(
                                    'Estimate from the patients on this device, at 30 km an hour. Referred patients excluded.',
                                    'इस डिवाइस के मरीज़ों से अनुमान, 30 किमी प्रति घंटे की दर से। रेफर मरीज़ शामिल नहीं।',
                                    'या उपकरणावरील रुग्णांवरून अंदाज, ताशी 30 किमी धरून. संदर्भित रुग्ण वगळून.'
                                )}
                            </p>
                        </>
                    )}
                </Section>}
            </div>

            {!REFERRALS_ONLY && <Section
                id="norms"
                title={say('Facilities against IPHS 2022 norms', 'IPHS 2022 मानकों के अनुसार केंद्र', 'IPHS 2022 निकषांनुसार संस्था')}
                aside={say('Lowest score first', 'न्यूनतम अंक पहले', 'सर्वात कमी गुण प्रथम')}
            >
                <div className="table-scroll" tabIndex={0} role="region" aria-label={say('Facilities against IPHS 2022 norms', 'IPHS 2022 मानकों के अनुसार केंद्र', 'IPHS 2022 निकषांनुसार संस्था')}>
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>
                                <th scope="col" className="num">{say('Score (of 100)', 'अंक (100 में)', 'गुण (100 पैकी)')}</th>
                                <th scope="col" className="num max-sm:hidden">{say('Doctors', 'डॉक्टर', 'डॉक्टर')}</th>
                                <th scope="col" className="num max-sm:hidden">{say('Nurses', 'नर्स', 'परिचारिका')}</th>
                                <th scope="col" className="num max-sm:hidden">{say('Ambulances', 'एम्बुलेंस', 'रुग्णवाहिका')}</th>
                                <th scope="col" className="max-sm:hidden">{say('Services not available', 'अनुपलब्ध सेवाएँ', 'उपलब्ध नसलेल्या सेवा')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {scorecards.map(card => {
                                const list = card.missingServices.map(key => neededService(key, language)).join(', ');
                                const lacks = list && list[0].toUpperCase() + list.slice(1);
                                return (
                                    <tr key={card.facilityId}>
                                        <th scope="row" className="sm:whitespace-nowrap">
                                            {centreLabel(card.facilityId, card.facilityName, language)}
                                            <Shortfalls card={card} lacks={list} />
                                        </th>
                                        <td className="num font-semibold">{card.score}</td>
                                        <Against part={card.doctors} />
                                        <Against part={card.nurses} />
                                        <Against part={card.ambulances} />
                                        <td className="max-sm:hidden">{lacks || <span className="text-ink-2">{say('Nil', 'शून्य', 'नाही')}</span>}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
                <p className="mt-3 text-sm text-ink-2">
                    {say(
                        'Each facility is scored against the norm for its own level. Bold: below the norm.',
                        'हर केंद्र के अंक उसके अपने स्तर के मानक से। मोटे अक्षर: मानक से कम।',
                        'प्रत्येक संस्थेचे गुण तिच्या स्वतःच्या स्तराच्या निकषानुसार. ठळक अक्षरे: निकषापेक्षा कमी.'
                    )}
                </p>
            </Section>}

            {overview && overview.facilities.length > 0 && <CentreTotals overview={overview} />}
        </div>
    );
}

interface Entry { label: string; value: ReactNode; note?: string; urgent?: boolean; /** Part of the row above. */ under?: boolean }

/** A short account: what was counted on the left, how many on the right. */
function Ledger({ rows }: { rows: (Entry | false)[] }) {
    return (
        <table className="table">
            <tbody>
                {rows.filter((row): row is Entry => Boolean(row)).map(row => (
                    <tr key={row.label}>
                        <th scope="row" className={`${row.under ? '!pl-8 !font-normal' : ''} ${row.urgent ? 'text-red' : ''}`}>
                            {row.label}
                            {row.note && <span className="block font-normal text-ink-2">{row.note}</span>}
                        </th>
                        <td className={`num w-28 text-base font-bold ${row.urgent ? 'text-red' : ''}`}>{row.value}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

/** "3 of 5" in bold where the centre is short of its norm; otherwise how many it has. */
function Against({ part }: { part: ScorecardPart }) {
    const say = useSay();
    if (part.have >= part.need) return <td className="num text-ink-2 max-sm:hidden">{part.have}</td>;
    return <td className="num font-semibold max-sm:hidden">{say(`${part.have} of ${part.need}`, `${part.need} में ${part.have}`, `${part.need} पैकी ${part.have}`)}</td>;
}

/** The same shortfalls under the centre's name, for a phone, which has no room for their columns. */
function Shortfalls({ card, lacks }: { card: FacilityScorecard; lacks: string }) {
    const say = useSay();
    const staff = ([
        [card.doctors, say('doctors', 'डॉक्टर', 'डॉक्टर')],
        [card.nurses, say('nurses', 'नर्स', 'परिचारिका')],
        [card.ambulances, say('ambulances', 'एम्बुलेंस', 'रुग्णवाहिका')],
    ] as const)
        .filter(([part]) => part.have < part.need)
        .map(([part, name]) => say(`${part.have} of ${part.need} ${name}`, `${part.need} में ${part.have} ${name}`, `${part.need} पैकी ${part.have} ${name}`))
        .join(', ');
    if (!staff && !lacks) return null;
    return (
        <span className="block font-normal text-ink-2 sm:hidden">
            {staff && <span className="block">{staff}</span>}
            {lacks && <span className="block">{say(`Not available: ${lacks}`, `अनुपलब्ध: ${lacks}`, `उपलब्ध नाही: ${lacks}`)}</span>}
        </span>
    );
}

function SourceNote({ source }: { source: Source }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    if (source.from === 'service') return null;
    if (source.from === 'earlier') {
        const at = clockTime(source.at, language);
        return <Notice tone="attention" role="status" className="mb-4">{say(`The district service cannot be reached. Figures as at ${at}.`, `जिला सेवा से संपर्क नहीं हो रहा है। आँकड़े ${at} तक के हैं।`, `जिल्हा सेवेशी संपर्क होत नाही. आकडे ${at} पर्यंतचे आहेत.`)}</Notice>;
    }
    return (
        <Notice tone={source.from === 'asking' ? 'plain' : 'attention'} role="status" className="mb-4">
            {source.from === 'asking'
                ? say('Loading from the district service. Until then, figures are from this device.', 'जिला सेवा से लोड हो रहा है। तब तक आँकड़े इस डिवाइस के हैं।', 'जिल्हा सेवेकडून लोड होत आहे. तोपर्यंत आकडे या उपकरणावरील आहेत.')
                : say(
                    'The district service cannot be reached. Figures are from this device and may be incomplete.',
                    'जिला सेवा से संपर्क नहीं हो रहा है। आँकड़े इस डिवाइस के हैं और अधूरे हो सकते हैं।',
                    'जिल्हा सेवेशी संपर्क होत नाही. आकडे या उपकरणावरील आहेत आणि अपूर्ण असू शकतात.'
                )}
        </Notice>
    );
}

function CentreTotals({ overview }: { overview: DistrictOverview }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const title = say('Records received, by facility', 'केंद्रवार प्राप्त रिकॉर्ड', 'संस्थानिहाय प्राप्त नोंदी');
    return (
        <Section id="centre-totals" title={title}>
            <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
                <table className="table">
                    <thead>
                        <tr>
                            <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>
                            <th scope="col" className="num">{say('Patients', 'मरीज़', 'रुग्ण')}</th>
                            <th scope="col" className="num">{say('Emergency', 'आपातकालीन', 'आपत्कालीन')}</th>
                            {!REFERRALS_ONLY && <th scope="col" className="num">{say('High-risk', 'उच्च जोखिम', 'अतिजोखीम')}</th>}
                            <th scope="col" className="num">{say('Referred out', 'रेफर भेजे', 'संदर्भित पाठवले')}</th>
                            <th scope="col" className="num">{say('Referred in', 'रेफर आए', 'संदर्भित आले')}</th>
                            {!REFERRALS_ONLY && <th scope="col" className="num">{say('In OPD queue', 'ओपीडी कतार में', 'ओपीडी रांगेत')}</th>}
                            {!REFERRALS_ONLY && <th scope="col" className="num">{say('Medicines in stock', 'दवा स्टॉक', 'औषध साठा')}</th>}
                            <th scope="col" className="num">{say('Unsent records', 'न भेजे गए रिकॉर्ड', 'न पाठवलेल्या नोंदी')}</th>
                            <th scope="col">{say('Latest record', 'नवीनतम रिकॉर्ड', 'अलीकडील नोंद')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {overview.facilities.map(row => (
                            <tr key={row.facility_id}>
                                <th scope="row" className="whitespace-nowrap">{centreLabel(row.facility_id, row.facility_id, language)}</th>
                                <td className="num">{row.patients}</td>
                                <td className="num">{row.red}</td>
                                {!REFERRALS_ONLY && <td className="num">{row.high_risk}</td>}
                                <td className="num">{row.referrals_out}</td>
                                <td className="num">{row.referrals_in}</td>
                                {!REFERRALS_ONLY && <td className="num">{row.queue_waiting}</td>}
                                {!REFERRALS_ONLY && <td className="num">{row.essential_medicines_pct === null ? '' : `${row.essential_medicines_pct}%`}</td>}
                                <td className={`num ${row.unsent_records > 0 && row.quiet_devices > 0 ? 'font-semibold text-red' : ''}`}>{row.unsent_records}</td>
                                <td className="whitespace-nowrap">{row.last_received_at ? dateTime(row.last_received_at, language) : ''}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Section>
    );
}
