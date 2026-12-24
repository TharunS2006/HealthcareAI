/**
 * The referrals one session may see, grouped by where each stands: waiting for
 * an answer, accepted, at the receiving centre, closed. The most urgent come
 * first in each group.
 *
 * Rows are exactly those canViewReferral() allows, so a Sub-Centre sees its
 * own referrals, a PHC sees what it sent and received, a specialist sees
 * accepted patients only, and the District Health Officer sees the district.
 */

'use client';

import { useMemo, useState } from 'react';
import { Tabs } from '@/components/ui/Choice';
import { Empty, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { can, isDistrictWide } from '@/lib/auth/permissions';
import { useNow } from '@/lib/capacity/useAvailability';
import { useSay } from '@/lib/hooks/useSay';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { timeAgo } from '@/lib/utils/time';
import type { StaffSession } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { ReferralRecord } from '@/types/patient';
import FromTo from './FromTo';
import { ReferralState, StageKey, stateNote } from './ReferralState';

type Scope = 'INCOMING' | 'OUTGOING' | 'ALL';

const PHASES: wf.ReferralPhase[] = ['AWAITING', 'ACCEPTED', 'AT_FACILITY', 'CLOSED'];
const PRIORITY_RANK: Record<ReferralRecord['priority'], number> = { EMERGENCY: 0, URGENT: 1, SEMI_URGENT: 2, ROUTINE: 3 };

export default function ReferralBoard({ session, selectedId, onOpen, compact = false }: {
    session: StaffSession;
    selectedId?: string | null;
    onOpen: (referralId: string) => void;
    /** A narrow column: beside an open referral, or in a pane of the two-user demo. */
    compact?: boolean;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const referrals = useReferralStore(s => s.referrals);
    const notifications = useReferralStore(s => s.notifications);
    const loaded = useReferralStore(s => s.loaded);
    const now = useNow(30_000);

    const districtWide = isDistrictWide(session.role);
    const receives = can(session.role, 'referral:receive') || session.role === 'SPECIALIST';
    const sends = can(session.role, 'referral:create');
    const [scope, setScope] = useState<Scope>(districtWide ? 'ALL' : receives ? 'INCOMING' : 'OUTGOING');
    const [showClosed, setShowClosed] = useState(false);

    const unread = useMemo(() => {
        const ids = new Map<string, number>();
        for (const n of notifications) {
            if (n.recipient_user_id === session.userId && !n.is_read) ids.set(n.referral_id, (ids.get(n.referral_id) ?? 0) + 1);
        }
        return ids;
    }, [notifications, session.userId]);

    const mine = useMemo(
        () => referrals
            .filter(r => wf.canViewReferral({ role: session.role, facilityId: session.facilityId }, r))
            .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
        [referrals, session.role, session.facilityId]
    );
    const inScope: Record<Scope, ReferralRecord[]> = {
        ALL: mine,
        INCOMING: mine.filter(r => r.toFacilityId === session.facilityId || r.routeHistory?.some(h => h.facilityId === session.facilityId)),
        OUTGOING: mine.filter(r => r.fromFacilityId === session.facilityId),
    };
    const visible = inScope[scope];

    const open = (s: Scope) => inScope[s].filter(r => wf.phaseOf(r.status) !== 'CLOSED').length;
    const tabs = [
        ...(receives && !districtWide ? [{ value: 'INCOMING' as const, label: say('Incoming', 'आने वाले', 'येणारे'), count: open('INCOMING') }] : []),
        ...(sends && !districtWide ? [{ value: 'OUTGOING' as const, label: say('Outgoing', 'भेजे गए', 'पाठवलेले'), count: open('OUTGOING') }] : []),
        ...(districtWide || (receives && sends) ? [{ value: 'ALL' as const, label: say('All', 'सभी', 'सर्व'), count: open('ALL') }] : []),
    ];

    const phaseTitle: Record<wf.ReferralPhase, string> = {
        AWAITING: say('Pending', 'लंबित', 'प्रलंबित'),
        ACCEPTED: say('Accepted', 'स्वीकृत', 'स्वीकारलेले'),
        AT_FACILITY: say('Arrived and admitted', 'पहुँचे और भर्ती', 'पोहोचलेले व दाखल'),
        CLOSED: say('Closed', 'बंद', 'बंद'),
    };

    const from = (r: ReferralRecord) => centreLabel(r.fromFacilityId, r.fromFacilityName, language);
    const to = (r: ReferralRecord) => centreLabel(r.toFacilityId, r.toFacilityName, language);
    const news = (r: ReferralRecord) => {
        const n = unread.get(r.id) ?? 0;
        return n > 0 && <span className="text-sm font-semibold text-brand">{say(`${n} new`, `${n} नया`, `${n} नवीन`)}</span>;
    };
    const standing = (r: ReferralRecord) => {
        const note = stateNote(r, now, say, language);
        return (
            <>
                <ReferralState status={r.status} />
                {note.text && <span className={`block ${note.urgent ? 'font-semibold text-red' : 'text-ink-2'}`}>{note.text}</span>}
            </>
        );
    };

    /** A narrow list, where each row opens its referral. */
    const list = (rows: ReferralRecord[]) => (
        <ul className="flush">
            {rows.map(r => (
                <li key={r.id} className="border-b last:border-b-0">
                    <button
                        type="button"
                        onClick={() => onOpen(r.id)}
                        aria-current={selectedId === r.id ? 'true' : undefined}
                        className={`block w-full px-4 py-2.5 text-left text-sm ${selectedId === r.id ? 'bg-brand-tint' : 'hover:bg-wash'}`}
                    >
                        <span className="flex flex-wrap items-baseline gap-x-2">
                            <span className="text-base font-semibold">{r.patientName}<span className="font-normal text-ink-2">, {r.patientAge}</span></span>
                            {(r.priority === 'EMERGENCY' || r.priority === 'URGENT') && <PriorityTag priority={r.priority} />}
                            {news(r)}
                        </span>
                        <span className="mb-1 block text-ink-2">
                            {scope === 'INCOMING' ? say(`from ${from(r)}`, `${from(r)} से`, `${from(r)}कडून`) : scope === 'OUTGOING' ? say(`to ${to(r)}`, `${to(r)} को`, `${to(r)}कडे`) : say(`${from(r)} to ${to(r)}`, `${from(r)} से ${to(r)}`, `${from(r)} ते ${to(r)}`)}
                        </span>
                        {standing(r)}
                    </button>
                </li>
            ))}
        </ul>
    );

    const groups = PHASES.map(phase => ({ phase, rows: visible.filter(r => wf.phaseOf(r.status) === phase) })).filter(group => group.rows.length > 0);
    const closedToggle = (
        <button type="button" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)} className="btn-text">
            {showClosed ? say('Hide', 'छिपाएँ', 'लपवा') : say('Show', 'दिखाएँ', 'दाखवा')}
        </button>
    );

    /** The register: every referral in one table, under a row for each phase. */
    const register = (
        <table className="table table-stack">
            <thead>
                <tr>
                    <th scope="col" className="w-52 xl:w-56">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                    <th scope="col">{say('Reason for referral', 'रेफर का कारण', 'संदर्भाचे कारण')}</th>
                    <th scope="col" className="w-36 xl:w-48">{scope === 'INCOMING' ? say('From', 'कहाँ से', 'कोठून') : scope === 'OUTGOING' ? say('To', 'कहाँ', 'कोठे') : say('From and to', 'कहाँ से कहाँ', 'कोठून कोठे')}</th>
                    <th scope="col" className="w-52 xl:w-64">{say('Status', 'स्थिति', 'स्थिती')}</th>
                </tr>
            </thead>
            {groups.map(({ phase, rows }) => (
                <tbody key={phase}>
                    <tr>
                        <th scope="rowgroup" colSpan={4}>
                            <span className="flex items-baseline justify-between gap-4">
                                <span>{phaseTitle[phase]} <span className="tnum font-normal">({rows.length})</span></span>
                                {phase === 'CLOSED' && <span className="text-sm font-medium">{closedToggle}</span>}
                            </span>
                        </th>
                    </tr>
                    {(phase !== 'CLOSED' || showClosed) && rows.map(r => {
                        const alarm = stateNote(r, now, say, language).urgent && r.status !== 'REJECTED';
                        return (
                            // The name is the control; a click anywhere on the row is a convenience for a mouse or a thumb.
                            <tr key={r.id} onClick={() => onOpen(r.id)} className={`cursor-pointer ${alarm ? 'bg-red-tint' : 'bg-page hover:bg-wash'}`}>
                                <th scope="row">
                                    <button type="button" onClick={e => { e.stopPropagation(); onOpen(r.id); }} className="link text-left text-base font-semibold">{r.patientName}</button>
                                    <span className="font-normal text-ink-2">, {r.patientAge}</span>
                                    <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1"><PriorityTag priority={r.priority} />{news(r)}</span>
                                </th>
                                <td className="max-sm:mt-1.5"><span className="line-clamp-3">{r.reason}</span></td>
                                <td className="max-sm:mt-1.5 max-sm:text-ink-2">
                                    {scope === 'INCOMING' ? <><span className="sm:hidden">{say('From ', 'भेजा: ', 'पाठवले: ')}</span>{from(r)}</> : scope === 'OUTGOING' ? <><span className="sm:hidden">{say('To ', 'को: ', 'येथे: ')}</span>{to(r)}</> : <FromTo from={from(r)} to={to(r)} emergency={r.priority === 'EMERGENCY'} />}
                                </td>
                                <td className="max-sm:mt-1.5">
                                    {standing(r)}
                                    <span className="block text-ink-2">{say(`Updated ${timeAgo(r.updatedAt, now, language)}`, `अद्यतन: ${timeAgo(r.updatedAt, now, language)}`, `अद्ययावत: ${timeAgo(r.updatedAt, now, language)}`)}</span>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            ))}
        </table>
    );

    return (
        <div>
            {tabs.length > 1 && <Tabs label={say('Referrals', 'रेफरल', 'संदर्भ')} options={tabs} value={scope} onChange={setScope} fill={compact} className={compact ? 'mb-3' : 'mb-5'} />}

            {!loaded || visible.length === 0 ? (
                <Section main={!compact} level={compact ? 3 : 2} title={compact ? say('Referrals', 'रेफरल', 'संदर्भ') : say('Referral register', 'रेफरल रजिस्टर', 'संदर्भ नोंदवही')}>
                    <Empty>{loaded ? say('No referrals.', 'कोई रेफरल नहीं।', 'संदर्भ नाहीत.') : say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</Empty>
                </Section>
            ) : compact ? (
                <div className="space-y-3">
                    {groups.map(({ phase, rows }) => (
                        <Section
                            key={phase}
                            level={3}
                            title={phaseTitle[phase]}
                            aside={<span className="flex items-baseline gap-x-4">{phase === 'CLOSED' && closedToggle}<span className="tnum">{rows.length}</span></span>}
                        >
                            {(phase !== 'CLOSED' || showClosed) && list(rows)}
                        </Section>
                    ))}
                </div>
            ) : (
                <>
                    <Section main title={say('Referral register', 'रेफरल रजिस्टर', 'संदर्भ नोंदवही')}>{register}</Section>
                    <StageKey />
                </>
            )}
        </div>
    );
}
