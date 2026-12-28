/**
 * Where a referral stands, drawn as its five steps joined by a line: sent,
 * seen, accepted, arrived, admitted. A step is filled once it is recorded, by
 * the receiving facility or by what the sender was told; a rejected referral
 * stops at a red point.
 *
 * ReferralState is the small form for lists, with the word beside it, and
 * StageKey names the five points once under such a list.
 * RouteLine is the large one at the top of a referral, with each step's time.
 */

'use client';

import { useSay, type Say } from '@/lib/hooks/useSay';
import { reasonWord, reportSourceWord, reportWord, statusWord } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { clockTime, dateTime, duration } from '@/lib/utils/time';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import type { ReferralRecord } from '@/types/patient';
import type { ReferralStatus, ReportCode } from '@/types/referral';

const STEPS = 5;
const GAP = 15;
/** The step where the facility says yes or no. */
const DECISION = 2;

/** How many of the five steps the facility's own record shows done. */
const REACHED: Record<ReferralStatus, number> = {
    CREATED: 0, SENT: 1, DELIVERED: 2, ACKNOWLEDGED: 2, ACCEPTED: 3, REJECTED: 2, PATIENT_ARRIVED: 4, ADMITTED: 5, DISCHARGED: 5,
};
/** The steps a report settles. One nobody recorded stays open. */
const TOLD: Partial<Record<ReportCode, number[]>> = {
    WILL_TAKE: [2], ARRIVED: [3], ADMITTED: [3, 4], TREATED: [3, 4],
};

function stepsOf(referral: ReferralRecord): { done: boolean[]; stopped: boolean } {
    const told = wf.tellingReport(referral)?.report.code;
    return {
        done: Array.from({ length: STEPS }, (_, i) => i < REACHED[referral.status] || Boolean(told && TOLD[told]?.includes(i))),
        stopped: wf.needsAnotherFacility(referral),
    };
}

/** "Accepted", or what the sender was told where the facility keeps no record in the app. */
export function standingWord(referral: ReferralRecord, language: Language): string {
    const told = wf.tellingReport(referral);
    return told ? reportWord(told.report.code, language) : statusWord(referral.status, language);
}

function Progress({ referral }: { referral: ReferralRecord }) {
    const { done, stopped } = stepsOf(referral);
    return (
        <svg width={(STEPS - 1) * GAP + 10} height="10" viewBox={`-5 -5 ${(STEPS - 1) * GAP + 10} 10`} aria-hidden="true" className="shrink-0">
            <path d={`M0 0H${(STEPS - 1) * GAP}`} className="stroke-line-strong" strokeWidth="1.25" />
            {done.map((d, i) => d && done[i + 1] && <path key={i} d={`M${i * GAP} 0h${GAP}`} className="stroke-brand" strokeWidth="2" />)}
            {done.map((d, i) => {
                const stop = stopped && i === DECISION;
                return (
                    <circle
                        key={i}
                        cx={i * GAP}
                        r={stop ? 4 : 3.25}
                        strokeWidth="1.25"
                        className={stop ? 'fill-red stroke-red' : d ? 'fill-brand stroke-brand' : 'fill-page stroke-line-strong'}
                    />
                );
            })}
        </svg>
    );
}

export function ReferralState({ referral, className = '' }: { referral: ReferralRecord; className?: string }) {
    const language = useLanguageStore(s => s.language);
    return (
        <span className={`inline-flex flex-wrap items-center gap-x-2 ${className}`}>
            <Progress referral={referral} />
            <span className={`font-medium ${wf.needsAnotherFacility(referral) ? 'text-red' : ''}`}>{standingWord(referral, language)}</span>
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
    const { done, stopped } = stepsOf(referral);
    const told = wf.tellingReport(referral);
    const toldAt = (i: number, recorded: string | undefined) => recorded ?? (told && TOLD[told.report.code]?.includes(i) ? told.event.at : undefined);
    const today = new Date().toDateString();
    const when = (at: string | undefined) => (at ? (new Date(at).toDateString() === today ? clockTime(at, language) : dateTime(at, language)) : '');

    const steps: { name: string; at: string | undefined }[] = [
        { name: statusWord('SENT', language), at: wf.lastEvent(referral, 'SEND')?.at },
        { name: statusWord('DELIVERED', language), at: referral.deliveredAt },
        stopped
            ? { name: statusWord('REJECTED', language), at: referral.status === 'REJECTED' ? referral.rejection?.at : told?.event.at }
            : { name: statusWord('ACCEPTED', language), at: toldAt(2, referral.acceptedAt) },
        { name: statusWord('PATIENT_ARRIVED', language), at: toldAt(3, referral.arrivedAt) },
        wf.standingOf(referral) === 'DISCHARGED'
            ? { name: told ? reportWord('TREATED', language) : statusWord('DISCHARGED', language), at: toldAt(4, referral.dischargedAt) }
            : { name: statusWord('ADMITTED', language), at: toldAt(4, referral.admittedAt) },
    ];

    return (
        <ol className="grid grid-cols-5">
            {steps.map((step, i) => {
                const stop = stopped && i === DECISION;
                const here = done[i] || stop;
                return (
                    <li key={i} className="relative min-w-0 pr-2 pt-5">
                        {i < STEPS - 1 && <span aria-hidden="true" className={`absolute left-1 right-0 top-[5px] ${here && (done[i + 1] || (stopped && i + 1 === DECISION)) ? 'h-0.5 bg-brand' : 'mt-px h-px bg-line-strong'}`} />}
                        <span aria-hidden="true" className={`absolute left-0 top-0 h-3 w-3 rounded-full border-2 ${stop ? 'border-red bg-red' : here ? 'border-brand bg-brand' : 'border-line-strong bg-page'}`} />
                        <span className={`block text-sm leading-tight ${stop ? 'font-semibold text-red' : here ? 'font-semibold' : 'text-ink-2'}`}>
                            {step.name}
                            {!here && <span className="sr-only">{say(', not recorded', ', दर्ज नहीं', ', नोंद नाही')}</span>}
                        </span>
                        {here && <span className="tnum mt-0.5 block text-xs leading-tight text-ink-2">{when(step.at)}</span>}
                    </li>
                );
            })}
        </ol>
    );
}

/** The one fact about a referral's state that a list has room for. */
export function stateNote(r: ReferralRecord, now: number, say: Say, language: Language): { text: string; urgent?: boolean } {
    const told = wf.tellingReport(r);
    if (told) {
        const { source, reason, text } = told.report;
        return { text: [reason && reasonWord(reason, language), text, `${reportSourceWord(source, language)}, ${dateTime(told.event.at, language)}`].filter(Boolean).join(language === 'hi' ? '। ' : '. '), urgent: wf.needsAnotherFacility(r) };
    }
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
