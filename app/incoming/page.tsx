/**
 * Pre-arrival board: who is on the way to this hospital, when they are due,
 * and what to have ready before the ambulance is at the gate.
 *
 * Two things this page must never do:
 *
 *   - Show an empty board because the district service could not be reached. To
 *     a nurse glancing at a screen the two look the same, so the failure is
 *     said in place of the list, with what to do about it, and the referrals
 *     this device already holds are shown under their own heading.
 *   - Present a referral on its own as a complete case. When the patient's
 *     record has not arrived yet the list of what to prepare is shorter, and
 *     the board says so.
 */

'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import Readings from '@/components/shared/Readings';
import { Empty, Facts, Notice, Page, PageHead } from '@/components/ui/Page';
import { TriageTag } from '@/components/ui/Tag';
import { can, isDistrictWide } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { useAvailability } from '@/lib/capacity/useAvailability';
import { prepareFor, type ReadinessItem } from '@/lib/care/equipment';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { COLOUR_RANK, colourForPatient, colourForPriority } from '@/lib/care/priority';
import { riskName } from '@/lib/care/riskNames';
import { shortName } from '@/lib/data/levels';
import { facilitiesInUse, firstFacilityId, useFacilities } from '@/lib/facilities/directory';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { arrivalEstimate, dispatchedAt } from '@/lib/referrals/eta';
import { transportWord } from '@/lib/referrals/words';
import { isOpenCase } from '@/lib/referrals/workflow';
import { fetchIncoming, type IncomingCase, type IncomingResult } from '@/lib/sync/cloudRecords';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime, duration, timeAgo } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { Facility } from '@/types/facility';
import type { TriageStatus } from '@/types/patient';

/** How often the board asks the district service again. */
const POLL_MS = 20_000;

type Failure = Extract<IncomingResult, { ok: false }>['reason'];
type LoadState =
    | { kind: 'loading' }
    | { kind: 'ok'; cases: IncomingCase[]; at: number }
    | { kind: 'error'; reason: Failure; at: number };

function failureText(reason: Failure, say: Say): string {
    switch (reason) {
        case 'offline': return say('This device is offline.', 'यह डिवाइस ऑफ़लाइन है।', 'हे उपकरण ऑफलाइन आहे.');
        case 'forbidden': return say('The district record service did not permit this request for your role or facility.', 'जिला रिकॉर्ड सेवा ने आपकी भूमिका या केंद्र के लिए अनुमति नहीं दी।', 'जिल्हा नोंद सेवेने तुमच्या भूमिकेसाठी किंवा संस्थेसाठी परवानगी दिली नाही.');
        case 'no-session': return say('Signed in without a network. Sign in again when connected.', 'नेटवर्क के बिना साइन इन किया गया है। नेटवर्क आने पर फिर साइन इन करें।', 'नेटवर्कशिवाय साइन इन केले आहे. नेटवर्क आल्यावर पुन्हा साइन इन करा.');
        case 'timeout': return say('The district record service did not respond in time.', 'जिला रिकॉर्ड सेवा से समय पर उत्तर नहीं मिला।', 'जिल्हा नोंद सेवेकडून वेळेत उत्तर मिळाले नाही.');
        case 'unreachable': return say('The district record service cannot be reached.', 'जिला रिकॉर्ड सेवा से संपर्क नहीं हो रहा है।', 'जिल्हा नोंद सेवेशी संपर्क होत नाही.');
        case 'error': return say('The district record service returned an error.', 'जिला रिकॉर्ड सेवा में त्रुटि है।', 'जिल्हा नोंद सेवेत त्रुटी आहे.');
    }
}

export default function IncomingPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const referrals = useReferralStore(s => s.referrals);
    const patients = usePatientStore(s => s.patients);

    // A centre sees what is coming to it; only district roles pick another one.
    const pinned = session?.facilityId && !isDistrictWide(session.role) ? session.facilityId : null;
    const facilities = useFacilities();
    // District roles start on the district hospital, where most referrals arrive.
    const [facilityId, setFacilityId] = useState(() => pinned ?? firstFacilityId('DH', facilities));
    useEffect(() => {
        if (pinned) setFacilityId(pinned);
    }, [pinned]);
    const facility = useMemo(() => facilities.find(f => f.id === facilityId) ?? null, [facilities, facilityId]);

    const [state, setState] = useState<LoadState>({ kind: 'loading' });
    // A slow tick, so that "12 min" counts down without anyone refreshing.
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(t);
    }, []);

    const load = useCallback(async () => {
        const result = await fetchIncoming(facilityId);
        setState(result.ok ? { kind: 'ok', cases: result.cases, at: Date.now() } : { kind: 'error', reason: result.reason, at: Date.now() });
        setNow(Date.now());
    }, [facilityId]);
    useEffect(() => {
        setState({ kind: 'loading' });
        void load();
        const poll = setInterval(() => void load(), POLL_MS);
        return () => clearInterval(poll);
    }, [load]);

    // What this device already knows, for when the service cannot be asked.
    const held = useMemo<IncomingCase[]>(
        () => referrals
            .filter(r => r.toFacilityId === facilityId && isOpenCase(r) && r.status !== 'CREATED')
            .map(r => ({
                referral: r,
                patient: patients.find(p => p.id === r.patientId) ?? null,
                eta_minutes: r.etaMinutes ?? null,
                raised_at: String(r.referredAt),
                priority: r.priority,
                status: r.status,
            }))
            .sort((a, b) => COLOUR_RANK[levelFor(a)] - COLOUR_RANK[levelFor(b)] || Date.parse(a.raised_at) - Date.parse(b.raised_at)),
        [referrals, patients, facilityId]
    );

    const centre = facility ? shortName(facility, language) : '';
    const cases = state.kind === 'ok' ? state.cases : state.kind === 'error' ? held : null;

    return (
        <Page>
            <PageHead title={say('Pre-arrival board', 'आगमन-पूर्व बोर्ड', 'आगमनपूर्व फलक')} note={centre}>
                {!pinned && (
                    <select value={facilityId} onChange={e => setFacilityId(e.target.value)} aria-label={say('Facility', 'केंद्र', 'संस्था')} className="input w-auto">
                        {facilitiesInUse(facilities).map(f => <option key={f.id} value={f.id}>{shortName(f, language)}</option>)}
                    </select>
                )}
                <p className="mr-2 text-sm text-ink-2" role="status">
                    {state.kind === 'loading'
                        ? say('Loading', 'लोड हो रहा है', 'लोड होत आहे')
                        : state.kind === 'ok'
                          ? say(`Updated at ${clockTime(state.at, language)}`, `अद्यतन: ${clockTime(state.at, language)}`, `अद्ययावत: ${clockTime(state.at, language)}`)
                          : say(`Last attempt at ${clockTime(state.at, language)}`, `पिछला प्रयास: ${clockTime(state.at, language)}`, `शेवटचा प्रयत्न: ${clockTime(state.at, language)}`)}
                </p>
                {pinned && session && can(session.role, 'referral:receive') && (
                    <Link href="/referrals?scan=1" className="btn">{say('Scan referral slip', 'रेफरल पर्ची स्कैन करें', 'संदर्भ चिठ्ठी स्कॅन करा')}</Link>
                )}
                <button type="button" onClick={() => void load()} className="btn">{say('Refresh', 'रीफ़्रेश करें', 'रिफ्रेश करा')}</button>
            </PageHead>

            {state.kind === 'error' && (
                <Notice tone="attention" className="mb-5">
                    <p className="font-semibold">{say('This board is not live.', 'यह बोर्ड लाइव नहीं है।', 'हा फलक थेट नाही.')} {failureText(state.reason, say)}</p>
                    <p>
                        {say(
                            'Recent referrals may not be shown. Confirm by phone with the referring facility or the 108 / 102 control room.',
                            'हाल के रेफरल न दिखने की संभावना है। रेफर करने वाले केंद्र या 108 / 102 कंट्रोल रूम से फ़ोन पर पुष्टि करें।',
                            'अलीकडचे संदर्भ दिसत नसण्याची शक्यता आहे. संदर्भ देणाऱ्या संस्थेकडून किंवा 108 / 102 नियंत्रण कक्षाकडून फोनवर खात्री करा.'
                        )}
                    </p>
                </Notice>
            )}

            {cases && (
                <>
                    <h2 className="mb-3 text-lg text-brand">
                        {state.kind === 'error'
                            ? say('Referrals on this device', 'इस डिवाइस पर उपलब्ध रेफरल', 'या उपकरणावरील संदर्भ')
                            : say('Incoming patients', 'आने वाले मरीज़', 'येणारे रुग्ण')} <span className="tnum font-normal">({cases.length})</span>
                    </h2>
                    {cases.length === 0
                        ? <div className="box"><div className="box-body"><Empty>{say(`No incoming referrals for ${centre}.`, `${centre} के लिए कोई रेफरल नहीं।`, `${centre}साठी संदर्भ नाहीत.`)}</Empty></div></div>
                        : <ul className="space-y-5">{cases.map(c => <li key={c.referral.id}><Case incoming={c} facility={facility} now={now} /></li>)}</ul>}
                </>
            )}
        </Page>
    );
}

/** The more urgent of what the device triaged and what the sender put on the referral. */
function levelFor({ referral, patient }: IncomingCase): TriageStatus {
    const asked = colourForPriority(referral.priority);
    const triaged = patient ? colourForPatient(patient) : asked;
    return COLOUR_RANK[triaged] < COLOUR_RANK[asked] ? triaged : asked;
}

function Case({ incoming, facility, now }: { incoming: IncomingCase; facility: Facility | null; now: number }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const availability = useAvailability()(facility?.id ?? '');
    const { referral, patient } = incoming;
    const report = prepareFor(referral, patient, facility, language, availability.reported ? availability.equipment : undefined);
    const due = arrival(incoming, now, say, language);
    const age = referral.patientAge ?? patient?.age;
    const sex = referral.patientGender ?? patient?.gender;

    const level = levelFor(incoming);
    const risks = [...new Set((patient?.highRiskFlags ?? []).map(flag => riskName(flag.type, language)))];
    // What the patient said at registration, unless the referral already says it.
    const said = patient?.vitals?.injuryType && patient.vitals.injuryType !== 'Not recorded' ? patient.vitals.injuryType : '';
    const complaint = said && !alreadySaid(said, `${referral.reason ?? ''} ${referral.clinicalSummary ?? ''}`) ? said : '';
    const facts: [string, ReactNode][] = [];
    if (referral.reason || referral.clinicalSummary) facts.push([say('Reason for referral', 'रेफर करने का कारण', 'संदर्भाचे कारण'), <>{referral.reason}{referral.clinicalSummary && <span className="block text-ink-2">{referral.clinicalSummary}</span>}</>]);
    if (complaint) facts.push([say('Chief complaint', 'मुख्य शिकायत', 'मुख्य तक्रार'), complaint]);
    if (risks.length > 0) facts.push([say('Risk factors', 'जोखिम कारक', 'जोखीम घटक'), risks.join(', ')]);
    facts.push(
        [say('Referred by', 'रेफर करने वाला केंद्र', 'संदर्भ देणारी संस्था'), (
            <>
                {centreLabel(referral.fromFacilityId, referral.fromFacilityName ?? referral.fromFacilityId, language)}
                {referral.transportMode && `, ${transportWord(referral.transportMode, language).replace(/^[A-Z]/, c => c.toLowerCase())}`}
                {referral.ambulanceVehicleNo && ` ${referral.ambulanceVehicleNo}`}
                {'. '}
                <Link href={`/referrals?id=${encodeURIComponent(referral.id)}`} className="link whitespace-nowrap">{say('View referral', 'रेफरल देखें', 'संदर्भ पाहा')}</Link>
            </>
        )],
    );

    return (
        <article className={`box ${level === 'RED' ? 'box-urgent' : 'box-pale'}`}>
            <div className="box-head">
                <h3 className="!text-lg">
                    {referral.patientName || patient?.name || say('Name not received', 'नाम नहीं मिला', 'नाव मिळाले नाही')}
                    <span className="font-normal">{[age, sex && sexWord(sex, say)].filter(Boolean).map(part => `, ${part}`).join('')}</span>
                    <TriageTag level={level} className="ml-2.5 align-[0.125rem]" />
                </h3>
                <p className="flex flex-wrap items-baseline gap-x-4 text-sm">
                    <strong className="tnum text-base font-semibold">{due.when}</strong>
                    {due.note}
                </p>
            </div>
            <div className="box-body">
                <Facts items={facts} className="[--facts:11rem] max-sm:[--facts:7.5rem]" />
                {patient ? <Readings vitals={patient.vitals} age={age} className="[&:is(p)]:py-3" /> : (
                    <Notice tone="attention" className="my-4">
                        {say(
                            'Patient record not received. The list below is based on the referral alone and may be incomplete.',
                            'मरीज़ का रिकॉर्ड प्राप्त नहीं हुआ। नीचे की सूची केवल रेफरल पर आधारित है और अधूरी हो सकती है।',
                            'रुग्णाची नोंद प्राप्त झालेली नाही. खालील यादी फक्त संदर्भावर आधारित आहे आणि अपूर्ण असू शकते.'
                        )}
                    </Notice>
                )}
                {report.items.length === 0 ? (
                    <p className="pt-3 font-semibold">{say('No special preparation required.', 'विशेष तैयारी आवश्यक नहीं।', 'विशेष तयारी आवश्यक नाही.')}</p>
                ) : (
                    <Preparation items={report.items} />
                )}
            </div>
        </article>
    );
}

/** Whether most of one sentence's words are already in the other, so the same complaint is not printed twice. */
function alreadySaid(said: string, elsewhere: string): boolean {
    const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 3);
    const known = new Set(words(elsewhere));
    const mine = words(said);
    return mine.length > 0 && mine.filter(word => known.has(word)).length >= mine.length * 0.6;
}

/**
 * What to have ready, under what is known of it here. What the facility lacks,
 * or has not reported, comes first and is said once, over the list of it.
 */
function Preparation({ items }: { items: ReadinessItem[] }) {
    const say = useSay();
    const out = (item: ReadinessItem) => item.working?.working === 0;
    // Where nobody keeps an equipment list, it is a list to go through, and no more.
    const groups: [string, ReadinessItem[]][] = REFERRALS_ONLY ? [['', items]] : [
        [say('Out of order', 'ख़राब', 'नादुरुस्त'), items.filter(out)],
        [
            say('Not in the facility’s equipment list: confirm before diverting the patient', 'केंद्र की उपकरण सूची में नहीं: मरीज़ को अन्यत्र भेजने से पहले पुष्टि करें', 'संस्थेच्या उपकरण यादीत नाही: रुग्णाला अन्यत्र पाठवण्यापूर्वी खात्री करा'),
            items.filter(item => !out(item) && item.state === 'GAP'),
        ],
        [
            say('Equipment list of the facility not received: confirm availability', 'केंद्र की उपकरण सूची प्राप्त नहीं: उपलब्धता की पुष्टि करें', 'संस्थेची उपकरण यादी प्राप्त नाही: उपलब्धतेची खात्री करा'),
            items.filter(item => !out(item) && item.state === 'UNKNOWN'),
        ],
        [say('Available', 'उपलब्ध', 'उपलब्ध'), items.filter(item => !out(item) && item.state === 'READY')],
    ];
    return (
        <table className="table">
            <thead>
                <tr>
                    <th scope="col">{say('Preparation required', 'आवश्यक तैयारी', 'आवश्यक तयारी')}</th>
                    <th scope="col" className="w-72 max-sm:hidden">{say('Indication', 'आधार', 'आधार')}</th>
                </tr>
            </thead>
            {groups.filter(([, group]) => group.length > 0).map(([title, group]) => (
                <tbody key={title}>
                    {title && <tr><th scope="rowgroup" colSpan={2}>{title}</th></tr>}
                    {group.map(({ need, working }, i) => {
                        // One reason often asks for several things: it is written once, beside the first.
                        const first = i === 0 || group[i - 1].need.reason !== need.reason;
                        const same = group.slice(i).findIndex(item => item.need.reason !== need.reason);
                        return (
                            <tr key={need.id}>
                                <td>
                                    {need.label}
                                    {need.urgency === 'ON_ARRIVAL' && <span className="text-ink-2"> ({say('on arrival', 'पहुँचने पर', 'पोहोचल्यावर')})</span>}
                                    {!REFERRALS_ONLY && working && working.working > 0 && (
                                        <span className="text-ink-2">, {say(`${working.working} of ${working.units} working`, `${working.units} में ${working.working} चालू`, `${working.units} पैकी ${working.working} चालू`)}</span>
                                    )}
                                    <span className="block text-ink-2 sm:hidden">{need.reason}</span>
                                </td>
                                {first && <td rowSpan={same === -1 ? group.length - i : same} className="text-ink-2 max-sm:hidden">{need.reason}</td>}
                            </tr>
                        );
                    })}
                </tbody>
            ))}
        </table>
    );
}

function sexWord(sex: string, say: Say): string {
    return sex === 'F' ? say('female', 'महिला', 'स्त्री') : sex === 'M' ? say('male', 'पुरुष', 'पुरुष') : say('other', 'अन्य', 'इतर');
}

/**
 * When the patient is expected. The sender's estimate is made when the
 * ambulance leaves, so it is counted down from then (lib/referrals/eta.ts): a
 * board that still says "35 min" an hour later is worse than one that says the
 * time has passed. Until a departure is recorded there is no countdown, since
 * a referral is often raised long before the patient leaves.
 */
function arrival({ referral, raised_at, eta_minutes }: IncomingCase, now: number, say: Say, language: 'en' | 'hi' | 'mr'): { when: string; note: string } {
    const made = timeAgo(raised_at, now, language);
    const referred = made ? say(`Referred ${made}`, `रेफर: ${made}`, `संदर्भ: ${made}`) : '';
    const estimate = arrivalEstimate(dispatchedAt(referral), referral.etaMinutes ?? eta_minutes, now);
    const time = (minutes: number) => duration(minutes * 60_000, language);
    const when = () => {
        switch (estimate.kind) {
            case 'NOT_DISPATCHED': return say('Departure not recorded', 'रवानगी दर्ज नहीं', 'प्रस्थानाची नोंद नाही');
            case 'NO_ESTIMATE': return say('In transit', 'रास्ते में', 'प्रवासात');
            case 'COUNTDOWN': return say(`Expected in ${time(estimate.remainingMin)}`, `${time(estimate.remainingMin)} में अपेक्षित`, `${time(estimate.remainingMin)} मध्ये अपेक्षित`);
            case 'PASSED': return estimate.overByMin === 0
                ? say('Expected now', 'अभी अपेक्षित', 'आता अपेक्षित')
                : say(`Overdue by ${time(estimate.overByMin)}`, `${time(estimate.overByMin)} विलंब`, `${time(estimate.overByMin)} उशीर`);
        }
    };
    return { when: when(), note: referred };
}
