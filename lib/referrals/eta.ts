/**
 * When a referred patient is expected — the pre-arrival board's countdown.
 *
 * The ETA is the sender's estimate entered at DISPATCH, so it counts down from
 * the dispatch time (`inTransitAt`), never from when the referral was raised:
 * dispatch usually comes much later, and counting from the referral would show
 * "Due now" while the patient is still being loaded. With no dispatch time on
 * record there is no countdown at all — a wrong one is worse than none.
 *
 * Pure, so scripts/verify-referral-flow.mts can check the arithmetic.
 */

import type { ReferralRecord } from '@/types/patient';

export type ArrivalEstimate =
    /** Dispatched with an estimate that has not run out yet. */
    | { kind: 'COUNTDOWN'; remainingMin: number; estimateMin: number; sinceDispatchMin: number }
    /** Dispatched, and the estimate has run out (the patient may be at the door). */
    | { kind: 'PASSED'; overByMin: number; estimateMin: number; sinceDispatchMin: number }
    /** Dispatched, but no estimate was given. */
    | { kind: 'NO_ESTIMATE'; sinceDispatchMin: number }
    /** No dispatch recorded yet; an estimate without a dispatch time is not counted down. */
    | { kind: 'NOT_DISPATCHED'; estimateMin: number | null };

const minutesBetween = (fromMs: number, toMs: number) => Math.max(0, Math.floor((toMs - fromMs) / 60_000));

/** When the patient left: the DISPATCH step's time, or the dispatch stamp older records carry. */
export function dispatchedAt(referral: Pick<ReferralRecord, 'inTransitAt' | 'timeline'> | null | undefined): number | null {
    const stamp = referral?.inTransitAt ?? [...(referral?.timeline ?? [])].reverse().find(e => e?.action === 'DISPATCH')?.at;
    const ms = stamp ? new Date(stamp).getTime() : NaN;
    return Number.isFinite(ms) ? ms : null;
}

/**
 * `etaMinutes` is the estimate from the referral (or the district service's
 * copy of it). A dispatch time ahead of this device's clock counts as just
 * dispatched rather than going negative.
 */
export function arrivalEstimate(dispatchMs: number | null, etaMinutes: number | null | undefined, now: number): ArrivalEstimate {
    const estimate = typeof etaMinutes === 'number' && Number.isFinite(etaMinutes) && etaMinutes >= 0 ? Math.round(etaMinutes) : null;
    if (dispatchMs === null) return { kind: 'NOT_DISPATCHED', estimateMin: estimate };
    const since = minutesBetween(dispatchMs, now);
    if (estimate === null) return { kind: 'NO_ESTIMATE', sinceDispatchMin: since };
    const remaining = estimate - since;
    return remaining > 0
        ? { kind: 'COUNTDOWN', remainingMin: remaining, estimateMin: estimate, sinceDispatchMin: since }
        : { kind: 'PASSED', overByMin: -remaining, estimateMin: estimate, sinceDispatchMin: since };
}
