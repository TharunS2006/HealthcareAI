/**
 * The district service's totals for the command centre, kept fresh.
 *
 * Fetched when the page opens, every five minutes, and when the network
 * returns. A failed fetch keeps the last answer (the page says how old it is)
 * rather than dropping to figures from this device's records, which on a
 * district officer's device cover only the patients the district acts on.
 *
 * @module lib/hooks/useDistrictOverview
 */

'use client';

import { useEffect, useState } from 'react';
import { fetchDistrictOverview, type DistrictOverview, type DistrictOverviewResult } from '@/lib/sync/cloudRecords';

const REFRESH_MS = 5 * 60_000;

type Failure = Exclude<DistrictOverviewResult, { ok: true }>['reason'];

export type DistrictOverviewState =
    | { status: 'off' }
    | { status: 'loading' }
    | { status: 'ok'; overview: DistrictOverview; fetchedAt: number }
    /** `last` is the most recent answer this page had, if any. */
    | { status: 'failed'; reason: Failure; last: { overview: DistrictOverview; fetchedAt: number } | null };

/**
 * `enabled`: district-wide roles only (analytics:view). `sessionKey` changes
 * when someone else signs in, so their answer is fetched with their token.
 */
export function useDistrictOverview(enabled: boolean, sessionKey: string | null, days = 7): DistrictOverviewState {
    const [state, setState] = useState<DistrictOverviewState>({ status: enabled ? 'loading' : 'off' });

    useEffect(() => {
        if (!enabled) {
            setState({ status: 'off' });
            return;
        }
        setState({ status: 'loading' });
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let early = 0;
        const load = async () => {
            const result = await fetchDistrictOverview(days);
            if (cancelled) return;
            if (result.ok) {
                setState({ status: 'ok', overview: result.overview, fetchedAt: Date.now() });
                return;
            }
            setState(prev => ({
                status: 'failed',
                reason: result.reason,
                last: prev.status === 'ok' ? { overview: prev.overview, fetchedAt: prev.fetchedAt } : prev.status === 'failed' ? prev.last : null,
            }));
            // Just signed in: the token reaches the client a moment after the page.
            // A few quick tries; after that the five-minute refresh, or the network returning.
            if (result.reason === 'no-session' && early++ < 5) retry = setTimeout(() => void load(), 2000);
        };
        void load();
        const timer = setInterval(() => void load(), REFRESH_MS);
        const online = () => void load();
        window.addEventListener('online', online);
        return () => {
            cancelled = true;
            clearInterval(timer);
            if (retry) clearTimeout(retry);
            window.removeEventListener('online', online);
        };
    }, [enabled, sessionKey, days]);

    return state;
}
