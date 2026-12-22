/**
 * Where a referral stands, drawn as its five steps joined by a line: sent,
 * seen, accepted, arrived, admitted. The line is filled as far as the
 * referral has got; a rejected one stops at a red point.
 *
 * ReferralState is the small form for lists, with the word beside it, and
 * StageKey names the five points once under such a list.
 * RouteLine is the large one at the top of a referral, with each step's time.
 */

'use client';

import { useSay, type Say } from '@/lib/hooks/useSay';
import { reasonWord, statusWord } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { clockTime, dateTime, duration } from '@/lib/utils/time';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import type { ReferralRecord } from '@/types/patient';
import type { ReferralStatus } from '@/types/referral';

/** How many of the five steps are done. */
const REACHED: Record<ReferralStatus, number> = {
    CREATED: 0, SENT: 1, DELIVERED: 2, ACKNOWLEDGED: 2, ACCEPTED: 3, REJECTED: 2, PATIENT_ARRIVED: 4, ADMITTED: 5, DISCHARGED: 5,
};
const STEPS = 5;
const GAP = 15;

function Progress({ status }: { status: ReferralStatus }) {
    const reached = REACHED[status];
    const rejected = status === 'REJECTED';
    return (
        <svg width={(STEPS - 1) * GAP + 10} height="10" viewBox={`-5 -5 ${(STEPS - 1) * GAP + 10} 10`} aria-hidden="true" className="shrink-0">
            <path d={`M0 0H${(STEPS - 1) * GAP}`} className="stroke-line-strong" strokeWidth="1.25" />
            {reached > 1 && <path d={`M0 0H${(reached - 1) * GAP}`} className="stroke-brand" strokeWidth="2" />}
            {Array.from({ length: STEPS }, (_, i) => (
                <circle
                    key={i}
                    cx={i * GAP}
                    r={rejected && i === reached ? 4 : 3.25}
                    strokeWidth="1.25"
                    className={rejected && i === reached ? 'fill-red stroke-red' : i < reached ? 'fill-brand stroke-brand' : 'fill-page stroke-line-strong'}
                />
            ))}
        </svg>
    );
}

export function ReferralState({ status, className = '' }: { status: ReferralStatus; className?: string }) {
    const language = useLanguageStore(s => s.language);
    return (
        <span className={`inline-flex flex-wrap items-center gap-x-2 ${className}`}>
            <Progress status={status} />
            <span className={`font-medium ${status === 'REJECTED' ? 'text-red' : ''}`}>{statusWord(status, language)}</span>
        </span>
    );
}

export function StageKey() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const stages: ReferralStatus[][] = [['SENT'], ['DELIVERED', 'ACKNOWLEDGED'], ['ACCEPTED'], ['PATIENT_ARRIVED'], ['ADMITTED']];
    return (
        <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-ink-2">
            <span>{say('Stages', 'चरण', 'टप्पे')}:</span>
            {stages.map((same, i) => (
                <span key={same[0]}>{i + 1}. {same.map(status => statusWord(status, language)).join(' / ')}</span>
            ))}
        </p>
    );
}

export function RouteLine({ referral }: { referral: ReferralRecord }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const reached = REACHED[referral.status];
    const rejected = referral.status === 'REJECTED';
    const today = new Date().toDateString();
    const when = (at: string | undefined) => (at ? (new Date(at).toDateString() === today ? clockTime(at, language) : dateTime(at, language)) : '');

    const steps: { status: ReferralStatus; at: string | undefined }[] = [
        { status: 'SENT', at: wf.lastEvent(referral, 'SEND')?.at },
        { status: 'DELIVERED', at: referral.deliveredAt },
        rejected ? { status: 'REJECTED', at: referral.rejection?.at } : { status: 'ACCEPTED', at: referral.acceptedAt },
        { status: 'PATIENT_ARRIVED', at: referral.arrivedAt },
        referral.status === 'DISCHARGED' ? { status: 'DISCHARGED', at: referral.dischargedAt } : { status: 'ADMITTED', at: referral.admittedAt },
    ];

    return (
        <ol className="grid grid-cols-5">
            {steps.map((step, i) => {
                const done = i < reached || (rejected && i === reached);
                const stopped = rejected && i === reached;
                return (
                    <li key={step.status} className="relative min-w-0 pr-2 pt-5">
                        {i < STEPS - 1 && <span aria-hidden="true" className={`absolute left-1 right-0 top-[5px] ${i + 1 < reached || (rejected && i + 1 === reached) ? 'h-0.5 bg-brand' : 'mt-px h-px bg-line-strong'}`} />}
                        <span aria-hidden="true" className={`absolute left-0 top-0 h-3 w-3 rounded-full border-2 ${stopped ? 'border-red bg-red' : done ? 'border-brand bg-brand' : 'border-line-strong bg-page'}`} />
                        <span className={`block text-sm leading-tight ${stopped ? 'font-semibold text-red' : done ? 'font-semibold' : 'text-ink-2'}`}>
                            {statusWord(step.status, language)}
                            {!done && <span className="sr-only">{say(', not yet', ', अभी नहीं', ', अजून नाही')}</span>}
                        </span>
                        {done && <span className="tnum mt-0.5 block text-xs leading-tight text-ink-2">{when(step.at)}</span>}
                    </li>
                );
            })}
        </ol>
    );
}

/** The one fact about a referral's state that a list has room for. */
export function stateNote(r: ReferralRecord, now: number, say: Say, language: Language): { text: string; urgent?: boolean } {
    if (r.escalation && (r.status === 'SENT' || r.status === 'DELIVERED')) {
        return { text: say('Not acknowledged. Escalated to the District Health Officer.', 'पावती नहीं मिली। जिला स्वास्थ्य अधिकारी को भेजा गया।', 'पोच नाही. जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग.'), urgent: true };
    }
    switch (r.status) {
        case 'CREATED':
            return { text: say('Will be sent when online', 'ऑनलाइन होने पर भेजा जाएगा', 'ऑनलाइन झाल्यावर पाठवले जाईल') };
        case 'SENT': {
            const at = clockTime(wf.lastEvent(r, 'SEND')?.at, language);
            return { text: say(`${at}, not yet opened`, `${at}, अभी खोला नहीं गया`, `${at}, अद्याप उघडले नाही`) };
        }
        case 'DELIVERED':
            return { text: say(`${clockTime(r.deliveredAt, language)}, acknowledgement pending`, `${clockTime(r.deliveredAt, language)}, पावती लंबित`, `${clockTime(r.deliveredAt, language)}, पोच प्रलंबित`) };
        case 'ACKNOWLEDGED':
            return { text: say('Decision pending', 'निर्णय लंबित', 'निर्णय प्रलंबित') };
        case 'ACCEPTED': {
            if (r.inTransitAt) {
                const due = wf.expectedAt(r);
                if (due !== null && now - due >= 60_000) {
                    const late = duration(now - due, language);
                    return { text: say(`In transit, overdue by ${late}`, `रास्ते में, ${late} विलंब`, `प्रवासात, ${late} उशीर`), urgent: r.priority === 'EMERGENCY' };
                }
                const gone = duration(now - Date.parse(String(r.inTransitAt)), language);
                return { text: say(`In transit, ${gone}`, `रास्ते में, ${gone}`, `प्रवासात, ${gone}`) };
            }
            const until = r.reservation?.state === 'HELD' ? clockTime(r.reservation.expiresAt, language) : '';
            return { text: until ? say(`Bed reserved until ${until}`, `बिस्तर ${until} तक आरक्षित`, `खाट ${until} पर्यंत राखीव`) : say('Not departed', 'रवाना नहीं', 'निघालेले नाही') };
        }
        case 'REJECTED':
            return { text: r.rejection ? reasonWord(r.rejection.code, language) : '', urgent: true };
        case 'PATIENT_ARRIVED':
            return { text: clockTime(r.arrivedAt, language) };
        case 'ADMITTED':
            return { text: clockTime(r.admittedAt, language) };
        case 'DISCHARGED':
            return { text: dateTime(r.dischargedAt, language) };
    }
}
