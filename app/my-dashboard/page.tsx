/**
 * A nurse's day at one Sub-Centre: what needs doing now, who came today, which
 * visits are due this week, and where each referral has got to. Everything is
 * their own centre's; the command centre is the district's.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ReportDialog from '@/components/referrals/ReportForm';
import { ReferralState } from '@/components/referrals/ReferralState';
import RestoreRecords from '@/components/shared/RestoreRecords';
import { Empty, Page, PageHead, Section } from '@/components/ui/Page';
import { PriorityTag, TriageTag } from '@/components/ui/Tag';
import { can, canAccessRoute } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { useNow } from '@/lib/capacity/useAvailability';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { useFacilities } from '@/lib/facilities/directory';
import { recallTasksFrom, type RecallTask } from '@/lib/followup/recall';
import { useSay } from '@/lib/hooks/useSay';
import { reasonWord } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime, durationAgo, shortDate, timeAgo, weekday } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { ReferralRecord } from '@/types/patient';

const URGENCY = { EMERGENCY: 0, URGENT: 1, SEMI_URGENT: 2, ROUTINE: 3 } as const;

/** A patient due for two conditions on the same day needs one visit, not two. */
function byVisit(tasks: RecallTask[]) {
    const visits = new Map<string, RecallTask & { conditions: string[] }>();
    for (const task of tasks) {
        const key = `${task.patientId} ${task.dueInDays}`;
        const visit = visits.get(key);
        if (visit) visit.conditions.push(task.condition);
        else visits.set(key, { ...task, conditions: [task.condition] });
    }
    return [...visits.values()];
}

/** The next step is this centre's own: send it, choose another facility, or send the patient. */
const waitsForSender = (r: ReferralRecord) =>
    wf.needsAnotherFacility(r) || wf.standingOf(r) === 'CREATED' || (r.status === 'ACCEPTED' && !r.inTransitAt && !wf.outcomeKnown(r));

export default function MyWorkPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);
    const referrals = useReferralStore(s => s.referrals);
    const facilities = useFacilities();
    const now = useNow(60_000);
    const [reporting, setReporting] = useState<string | null>(null);

    useEffect(() => {
        void loadPatients();
    }, [loadPatients]);

    const facilityId = session?.facilityId ?? null;
    const mine = useMemo(() => patients.filter(p => p.registeredAtFacilityId === facilityId), [patients, facilityId]);
    const today = mine
        .filter(p => new Date(p.timestamp).toDateString() === new Date(now).toDateString())
        .sort((a, b) => Date.parse(String(b.timestamp)) - Date.parse(String(a.timestamp)));
    const sent = useMemo(
        () => referrals
            .filter(r => r.fromFacilityId === facilityId)
            .sort((a, b) => Number(wf.isOpenCase(b)) - Number(wf.isOpenCase(a)) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
        [referrals, facilityId]
    );
    const visits = useMemo(() => (REFERRALS_ONLY ? [] : byVisit(recallTasksFrom(mine, new Date(now)).filter(t => !t.visited && t.dueInDays !== null))), [mine, now]);

    if (!session) return null;

    const toWhom = (r: (typeof sent)[number]) => {
        const to = centreLabel(r.toFacilityId, r.toFacilityName, language);
        return say(`to ${to}`, `${to} को`, `${to}कडे`);
    };
    // Patients sent on, of whom nobody has said yet that they arrived.
    const unconfirmed = sent
        .filter(r => wf.isOpenCase(r) && !waitsForSender(r))
        .sort((a, b) => URGENCY[a.priority] - URGENCY[b.priority] || Date.parse(String(a.referredAt)) - Date.parse(String(b.referredAt)));
    const reported = sent.find(r => r.id === reporting);
    const overdue = visits.filter(t => t.dueInDays! < 0);
    const thisWeek = visits.filter(t => t.dueInDays! >= 0 && t.dueInDays! <= 7);

    // What the day is waiting on, most urgent first.
    const toDo = [
        ...sent
            .filter(waitsForSender)
            .sort((a, b) => URGENCY[a.priority] - URGENCY[b.priority])
            .map(r => {
                const to = centreLabel(r.toFacilityId, r.toFacilityName, language);
                const href = `/referrals?id=${encodeURIComponent(r.id)}`;
                if (wf.needsAnotherFacility(r)) {
                    const code = r.status === 'REJECTED' ? r.rejection?.code : wf.reportOf(r)?.report.reason;
                    const why = code ? reasonWord(code, language) : '';
                    return { key: r.id, name: r.patientName, urgent: true, href, text: say(`Referral rejected by ${to}. ${why}.`, `${to} द्वारा रेफरल अस्वीकृत। ${why}।`, `${to} कडून संदर्भ नाकारला. ${why}.`), action: say('Select another facility', 'दूसरा केंद्र चुनें', 'दुसरी संस्था निवडा') };
                }
                if (r.status === 'CREATED') {
                    return { key: r.id, name: r.patientName, urgent: r.priority === 'EMERGENCY', href, text: say(`Referral to ${to} not yet sent (offline). If urgent, inform by phone.`, `${to} का रेफरल अभी नहीं भेजा गया (ऑफलाइन)। अत्यावश्यक हो तो फ़ोन पर सूचित करें।`, `${to} कडील संदर्भ अद्याप पाठवलेला नाही (ऑफलाइन). तातडीचे असल्यास फोनवर कळवा.`), action: say('View referral', 'रेफरल देखें', 'संदर्भ पाहा') };
                }
                const bed = r.reservation?.state === 'HELD' ? clockTime(r.reservation.expiresAt, language) : null;
                return {
                    key: r.id, name: r.patientName, urgent: true, href,
                    text: bed
                        ? say(`Accepted by ${to}. Bed reserved until ${bed}.`, `${to} द्वारा स्वीकृत। बिस्तर ${bed} तक आरक्षित।`, `${to} कडून स्वीकृत. खाट ${bed} पर्यंत राखीव.`)
                        : say(`Accepted by ${to}.`, `${to} द्वारा स्वीकृत।`, `${to} कडून स्वीकृत.`),
                    action: say('Send patient', 'मरीज़ भेजें', 'रुग्ण पाठवा'),
                };
            }),
        ...overdue.map(t => ({
            key: t.id, name: t.patientName, urgent: false, href: '/followup',
            text: say(
                `${t.conditions.join('. ')}. Visit due ${shortDate(t.dueDate, language)}, overdue by ${-t.dueInDays!} ${t.dueInDays === -1 ? 'day' : 'days'}.`,
                `${t.conditions.join('। ')}। मुलाक़ात देय ${shortDate(t.dueDate, language)}, ${-t.dueInDays!} दिन विलंब।`,
                `${t.conditions.join('. ')}. भेट देय ${shortDate(t.dueDate, language)}, ${-t.dueInDays!} दिवस विलंब.`
            ),
            action: say('Record visit', 'मुलाक़ात दर्ज करें', 'भेट नोंदवा'),
        })),
    ];

    return (
        <Page>
            <PageHead title={say('My work today', 'आज का मेरा काम', 'माझे आजचे काम')} note={weekday(now, language)}>
                {can(session.role, 'referral:create') && <Link href="/referrals?new=1" className={REFERRALS_ONLY ? 'btn btn-primary' : 'btn'}>{say('New referral', 'नया रेफरल', 'नवीन संदर्भ')}</Link>}
                {canAccessRoute(session.role, '/opd') && <Link href="/opd" className="btn btn-primary">{say('Register patient', 'मरीज़ पंजीकरण', 'रुग्ण नोंदणी')}</Link>}
            </PageHead>

            <RestoreRecords />

            <div className={`grid grid-cols-1 items-start gap-6 ${REFERRALS_ONLY ? '' : 'xl:grid-cols-[minmax(0,1fr)_18rem]'}`}>
                <div className="min-w-0 space-y-6">
                    <Section main id="to-do" title={say('Pending actions', 'लंबित कार्य', 'प्रलंबित कामे')} aside={toDo.length > 0 && say(`Total: ${toDo.length}`, `कुल: ${toDo.length}`, `एकूण: ${toDo.length}`)}>
                        {toDo.length === 0 ? (
                            <Empty>{say('No pending actions.', 'कोई लंबित कार्य नहीं।', 'प्रलंबित कामे नाहीत.')}</Empty>
                        ) : (
                            <ul className="rows">
                                {toDo.map(item => (
                                    <li key={item.key} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                                        <span className={`w-full font-semibold sm:w-44 ${item.urgent ? 'text-red' : ''}`}>{item.name}</span>
                                        <span className="min-w-0 flex-1 basis-60 text-sm">{item.text}</span>
                                        <Link href={item.href} className="link text-sm font-semibold">{item.action}</Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>

                    {unconfirmed.length > 0 && (
                        <Section id="arrival-not-confirmed" title={say('Arrival not confirmed', 'पहुँचने की पुष्टि नहीं', 'पोहोचल्याची खात्री नाही')} aside={say(`Total: ${unconfirmed.length}`, `कुल: ${unconfirmed.length}`, `एकूण: ${unconfirmed.length}`)}>
                            <ul className="rows">
                                {unconfirmed.map(r => {
                                    const phone = facilities.find(f => f.id === r.toFacilityId)?.contact;
                                    const family = patients.find(p => p.id === r.patientId)?.phone;
                                    return (
                                        <li key={r.id} className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                                            <span className="w-full sm:w-44">
                                                <Link href={`/referrals?id=${encodeURIComponent(r.id)}`} className="link font-semibold">{r.patientName}</Link>
                                                <span className="mt-0.5 block"><PriorityTag priority={r.priority} /></span>
                                            </span>
                                            <span className="min-w-0 flex-1 basis-60 text-sm">
                                                {centreLabel(r.toFacilityId, r.toFacilityName, language)}
                                                {phone && <>, <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="link tnum">{phone}</a></>}
                                                {family && <span className="block">{say('Family', 'परिवार', 'कुटुंब')}, <a href={`tel:${family.replace(/[^\d+]/g, '')}`} className="link tnum">{family}</a></span>}
                                                <span className="block text-ink-2">{say('Referred', 'रेफर', 'संदर्भित')}: {durationAgo(now - Date.parse(String(r.referredAt)), language)}</span>
                                            </span>
                                            {can(session.role, 'referral:create') && (
                                                <button type="button" onClick={() => setReporting(r.id)} className="btn btn-sm">{say('Record outcome', 'परिणाम दर्ज करें', 'परिणाम नोंदवा')}</button>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </Section>
                    )}

                    {!REFERRALS_ONLY && <Section id="registered-today" title={say('Patients registered today', 'आज पंजीकृत मरीज़', 'आज नोंदणी झालेले रुग्ण')} aside={today.length > 0 && say(`Total: ${today.length}`, `कुल: ${today.length}`, `एकूण: ${today.length}`)}>
                        {today.length === 0 ? (
                            <Empty>{say('No registrations today.', 'आज कोई पंजीकरण नहीं।', 'आज नोंदणी नाही.')}</Empty>
                        ) : (
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th scope="col" className="sm:w-28">{say('Time', 'समय', 'वेळ')}</th>
                                        <th scope="col">{say('Name', 'नाम', 'नाव')}</th>
                                        <th scope="col" className="num w-16 max-sm:hidden">{say('Age', 'आयु', 'वय')}</th>
                                        <th scope="col" className="max-sm:hidden">{say('Village', 'गाँव', 'गाव')}</th>
                                        <th scope="col" className="sm:w-32">{say('Triage', 'ट्राइएज', 'ट्राइएज')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {today.map(p => (
                                        <tr key={p.id}>
                                            <td className="tnum whitespace-nowrap">{clockTime(p.timestamp, language)}</td>
                                            <th scope="row">
                                                <Link href={`/record?id=${encodeURIComponent(p.id)}`} className="link">{p.name}</Link>
                                                <span className="block font-normal text-ink-2 sm:hidden">{[p.age, p.village].filter(Boolean).join(', ')}</span>
                                            </th>
                                            <td className="num max-sm:hidden">{p.age}</td>
                                            <td className="max-sm:hidden">{p.village}</td>
                                            <td><TriageTag level={p.triageStatus} /></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </Section>}

                    <Section id="referrals-sent" title={say('Referrals sent', 'भेजे गए रेफरल', 'पाठवलेले संदर्भ')} aside={sent.length > 0 && say(`Total: ${sent.length}`, `कुल: ${sent.length}`, `एकूण: ${sent.length}`)}>
                        {sent.length === 0 ? (
                            <Empty>{say('No referrals sent.', 'कोई रेफरल नहीं भेजा गया।', 'संदर्भ पाठवलेले नाहीत.')}</Empty>
                        ) : (
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th scope="col">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                        <th scope="col" className="w-44 max-md:hidden">{say('Referred to', 'रेफर किया गया', 'संदर्भित संस्था')}</th>
                                        <th scope="col" className="sm:w-52">{say('Status', 'स्थिति', 'स्थिती')}</th>
                                        <th scope="col" className="num w-32 max-md:hidden">{say('Updated', 'अद्यतन', 'अद्यतन')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {sent.slice(0, 12).map(r => (
                                        <tr key={r.id}>
                                            <th scope="row">
                                                <Link href={`/referrals?id=${encodeURIComponent(r.id)}`} className="link">{r.patientName}</Link>
                                                <span className="block font-normal text-ink-2 md:hidden">{toWhom(r)}</span>
                                                <span className="mt-0.5 block"><PriorityTag priority={r.priority} /></span>
                                            </th>
                                            <td className="max-md:hidden">{centreLabel(r.toFacilityId, r.toFacilityName, language)}</td>
                                            <td>
                                                <ReferralState referral={r} />
                                                <span className="block text-ink-2 md:hidden">{timeAgo(r.updatedAt, now, language)}</span>
                                            </td>
                                            <td className="num max-md:hidden">{timeAgo(r.updatedAt, now, language)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </Section>
                </div>

                {!REFERRALS_ONLY && <Section
                    side
                    id="visits-this-week"
                    title={say('Visits due this week', 'इस सप्ताह देय मुलाक़ातें', 'या आठवड्यातील देय भेटी')}
                    aside={can(session.role, 'followup:manage') && <Link href="/followup" className="link">{say('All', 'सभी', 'सर्व')}</Link>}
                >
                    {thisWeek.length === 0 ? (
                        <Empty>{say('No visits due.', 'कोई मुलाक़ात देय नहीं।', 'देय भेटी नाहीत.')}</Empty>
                    ) : (
                        <ul className="rows text-sm">
                            {thisWeek.map(t => (
                                <li key={t.id} className="grid grid-cols-[3.75rem_minmax(0,1fr)] gap-x-3">
                                    <span className="tnum font-semibold text-brand">{t.dueInDays === 0 ? say('Today', 'आज', 'आज') : shortDate(t.dueDate, language)}</span>
                                    <span className="min-w-0">
                                        <span className="font-semibold">{t.patientName}</span>
                                        {t.village && <span className="text-ink-2">, {t.village}</span>}
                                        {t.conditions.map(condition => <span key={condition} className="block text-ink-2">{condition}</span>)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Section>}
            </div>
            {reported && <ReportDialog referral={reported} session={session} onClose={() => setReporting(null)} />}
        </Page>
    );
}
