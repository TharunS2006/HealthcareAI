/**
 * Every open referral: those that someone must act on, with what is wrong, in
 * a panel of their own, then those that are moving as they should.
 *
 * An emergency nobody has accepted, an emergency that has not arrived by the
 * time it was expected, a refused patient who has been sent nowhere else, and a
 * patient whose held bed ran out before they arrived all need someone. The
 * longest wait comes first.
 */

'use client';

import Link from 'next/link';
import FromTo from '@/components/referrals/FromTo';
import { Empty, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { useSay } from '@/lib/hooks/useSay';
import { reasonWord, reportLine, reportSourceWord } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime, duration, durationAgo } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import type { ReferralRecord } from '@/types/patient';

const DAY = 86_400_000;
const RANK: Record<ReferralRecord['priority'], number> = { EMERGENCY: 0, URGENT: 1, SEMI_URGENT: 2, ROUTINE: 3 };

interface Line {
    r: ReferralRecord;
    /** Someone must act on it now. */
    act: boolean;
    state: string;
    note: string;
    since: number;
}

export default function OpenReferrals({ referrals, now }: { referrals: readonly ReferralRecord[]; now: number }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    const at = (moment: string | Date | undefined) => clockTime(moment, language);
    const sentAt = (r: ReferralRecord) => String(wf.lastEvent(r, 'SEND')?.at ?? r.referredAt);

    const lineFor = (r: ReferralRecord): Line | null => {
        const since = (moment: string | Date | undefined) => Date.parse(String(moment ?? sentAt(r)));
        const gone = (from: number) => duration(now - from, language);
        const ago = (from: number) => durationAgo(now - from, language);

        // The facility answered outside the app: by phone, or from the slip.
        const told = wf.tellingReport(r);
        if (told) {
            if (wf.outcomeKnown(r)) return null;
            const from = since(told.event.at);
            const refused = wf.needsAnotherFacility(r);
            return {
                r, act: refused, since: from,
                state: `${reportLine(told.report, language)}, ${ago(from)}`,
                note: [reportSourceWord(told.report.source, language), refused && say('Not referred elsewhere', 'अन्यत्र रेफर नहीं किया गया', 'अन्यत्र संदर्भित केलेले नाही')].filter(Boolean).join(say('. ', '। ', '. ')),
            };
        }

        if (r.status === 'REJECTED') {
            const from = since(r.rejectedAt);
            const why = r.rejection ? reasonWord(r.rejection.code, language) : '';
            const next = say('Not referred elsewhere', 'अन्यत्र रेफर नहीं किया गया', 'अन्यत्र संदर्भित केलेले नाही');
            return { r, act: true, state: say(`Rejected ${ago(from)}`, `${ago(from)} अस्वीकृत`, `${ago(from)} नाकारले`), note: [why, next].filter(Boolean).join(say('. ', '। ', '. ')), since: from };
        }

        if (wf.phaseOf(r.status) === 'AWAITING') {
            const from = since(undefined);
            const emergency = r.priority === 'EMERGENCY';
            const decided = r.status === 'ACKNOWLEDGED';
            const note = decided
                ? say(`Acknowledged at ${at(r.acknowledgedAt)}`, `पावती: ${at(r.acknowledgedAt)}`, `पोच: ${at(r.acknowledgedAt)}`)
                : r.escalation
                  ? say(`Escalated to the DHO at ${at(r.escalation.lastAt)}`, `जिला स्वास्थ्य अधिकारी को भेजा गया: ${at(r.escalation.lastAt)}`, `जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग: ${at(r.escalation.lastAt)}`)
                  : r.status === 'DELIVERED'
                    ? say(`Received at ${at(r.deliveredAt)}`, `प्राप्त: ${at(r.deliveredAt)}`, `प्राप्त: ${at(r.deliveredAt)}`)
                    : say('Not received', 'प्राप्त नहीं हुआ', 'प्राप्त झालेले नाही');
            return {
                r, act: emergency, note, since: from,
                state: decided
                    ? say(`Decision pending, ${gone(from)}`, `निर्णय लंबित, ${gone(from)}`, `निर्णय प्रलंबित, ${gone(from)}`)
                    : emergency
                      ? say(`Not acknowledged, ${gone(from)}`, `पावती नहीं, ${gone(from)}`, `पोच नाही, ${gone(from)}`)
                      : say(`Pending, ${gone(from)}`, `लंबित, ${gone(from)}`, `प्रलंबित, ${gone(from)}`),
            };
        }

        if (r.status !== 'ACCEPTED') return null;

        const gaveUp = r.reservation?.releaseReason === 'EXPIRED' ? Date.parse(r.reservation.releasedAt ?? '') : NaN;
        if (now - gaveUp < DAY) {
            return {
                r, act: true, since: gaveUp,
                state: say('Not arrived', 'नहीं पहुँचे', 'पोहोचलेले नाहीत'),
                note: say(`Bed reservation ended at ${at(r.reservation?.releasedAt)}`, `बिस्तर का आरक्षण समाप्त: ${at(r.reservation?.releasedAt)}`, `खाटेचे आरक्षण संपले: ${at(r.reservation?.releasedAt)}`),
            };
        }
        if (r.inTransitAt) {
            const from = since(r.inTransitAt);
            const due = wf.expectedAt(r);
            if (due !== null && now - due >= 60_000) {
                return {
                    r, act: r.priority === 'EMERGENCY', since: from,
                    state: say(`Overdue by ${gone(due)}`, `${gone(due)} विलंब`, `${gone(due)} उशीर`),
                    note: say(`In transit, expected at ${at(new Date(due))}`, `रास्ते में, अपेक्षित: ${at(new Date(due))}`, `प्रवासात, अपेक्षित: ${at(new Date(due))}`),
                };
            }
            return {
                r, act: false, since: from,
                state: say(`In transit, ${gone(from)}`, `रास्ते में, ${gone(from)}`, `प्रवासात, ${gone(from)}`),
                note: due === null ? '' : say(`Expected at ${at(new Date(due))}`, `अपेक्षित: ${at(new Date(due))}`, `अपेक्षित: ${at(new Date(due))}`),
            };
        }
        const from = since(r.acceptedAt);
        const held = r.reservation?.state === 'HELD' ? at(r.reservation.expiresAt) : '';
        return {
            r, act: false, since: from,
            state: say(`Accepted ${ago(from)}`, `${ago(from)} स्वीकृत`, `${ago(from)} स्वीकारले`),
            note: held
                ? say(`Not departed. Bed reserved until ${held}`, `रवाना नहीं। बिस्तर ${held} तक आरक्षित`, `निघालेले नाही. खाट ${held} पर्यंत राखीव`)
                : say('Not departed', 'रवाना नहीं', 'निघालेले नाही'),
        };
    };

    const lines = referrals.map(lineFor).filter((line): line is Line => line !== null)
        .sort((a, b) => RANK[a.r.priority] - RANK[b.r.priority] || a.since - b.since);
    const row = ({ r, act, state, note }: Line) => (
        <tr key={r.id}>
            <th scope="row">
                <Link href={`/referrals?id=${encodeURIComponent(r.id)}`} className="link text-base font-semibold">{r.patientName}</Link>
                <span className="font-normal text-ink-2">, {r.patientAge}</span>
                <span className="mt-1 block max-sm:ml-2 max-sm:mt-0 max-sm:inline"><PriorityTag priority={r.priority} /></span>
            </th>
            <td className="max-sm:mt-1.5">
                <FromTo
                    from={centreLabel(r.fromFacilityId, r.fromFacilityName, language)}
                    to={centreLabel(r.toFacilityId, r.toFacilityName, language)}
                    emergency={r.priority === 'EMERGENCY'}
                />
            </td>
            <td className="max-sm:mt-1.5">
                <span className={`block font-semibold ${act ? 'text-red' : ''}`}>{state}</span>
                {note && <span className="text-ink-2">{note}</span>}
            </td>
        </tr>
    );
    const table = (rows: Line[]) => (
        <table className="table table-stack">
            <thead>
                <tr>
                    <th scope="col" className="w-[30%]">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                    <th scope="col" className="w-[30%]">{say('From and to', 'कहाँ से कहाँ', 'कोठून कोठे')}</th>
                    <th scope="col">{say('Status', 'स्थिति', 'स्थिती')}</th>
                </tr>
            </thead>
            <tbody>{rows.map(row)}</tbody>
        </table>
    );
    const toAct = lines.filter(line => line.act);
    const moving = lines.filter(line => !line.act);
    const today = referrals.filter(r => now - Date.parse(String(r.referredAt)) < DAY).length;

    return (
        <>
            {toAct.length > 0 && (
                <Section urgent id="action-required" title={say('Action required', 'कार्रवाई आवश्यक', 'कृती आवश्यक')} aside={<span className="tnum">{say(`Total: ${toAct.length}`, `कुल: ${toAct.length}`, `एकूण: ${toAct.length}`)}</span>}>
                    {table(toAct)}
                </Section>
            )}
            <Section
                main={toAct.length === 0}
                id="open-referrals"
                title={<>{say('Referrals in progress', 'चालू रेफरल', 'सुरू असलेले संदर्भ')} <span className="tnum font-normal">({moving.length})</span></>}
                aside={say(`Referred in the last 24 hours: ${today}`, `पिछले 24 घंटे में रेफर: ${today}`, `गेल्या 24 तासांत संदर्भित: ${today}`)}
            >
                {moving.length > 0 ? table(moving) : <Empty>{say('No active referrals.', 'कोई सक्रिय रेफरल नहीं।', 'सक्रिय संदर्भ नाहीत.')}</Empty>}
            </Section>
        </>
    );
}
