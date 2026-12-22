/**
 * When to warn that records have been on this device only for too long.
 *
 * A record waiting in the outbox exists nowhere else. Waiting an hour for
 * signal is the app working as designed; waiting a day means a lost or broken
 * phone takes that day's work with it. NEXT_PUBLIC_UNSENT_WARN_HOURS sets the
 * line (default 12; 0 turns the warning off).
 *
 * @module lib/sync/unsentWarning
 */

import type { OutboxSummary } from './outbox';

const DEFAULT_HOURS = 12;

export function unsentWarnHours(raw: string | undefined = process.env.NEXT_PUBLIC_UNSENT_WARN_HOURS): number {
    if (raw === undefined || raw.trim() === '') return DEFAULT_HOURS;
    const hours = Number(raw.trim());
    return Number.isFinite(hours) && hours >= 0 ? hours : DEFAULT_HOURS;
}

export interface UnsentWarning {
    /** Records on this device only (waiting, or refused by the service). */
    records: number;
    /** Whole hours since the oldest of them was made. */
    hours: number;
    /** Some were refused by the district service: waiting will not send those. */
    refused: number;
}

/** The warning to show, or null when nothing has waited past the line. */
export function unsentWarning(summary: OutboxSummary | null, now: number, thresholdHours: number = unsentWarnHours()): UnsentWarning | null {
    if (!summary || thresholdHours <= 0) return null;
    const records = summary.pending + summary.blocked;
    if (records === 0 || !summary.oldestPendingAt) return null;
    const since = Date.parse(summary.oldestPendingAt);
    if (!Number.isFinite(since)) return null;
    const hours = Math.floor((now - since) / 3_600_000);
    if (now - since < thresholdHours * 3_600_000) return null;
    return { records, hours, refused: summary.blocked };
}
