/** The reply page's two requests to the relay (server/relay/slipReply.ts). Public: no sign-in, only the slip's key. */

import { blockedAsMixedContent } from '@/lib/cloudEndpoint';
import { relayBaseUrl } from '@/lib/relayUrl';
import type { RejectReasonCode, ReportCode } from '@/types/referral';
import type { SlipView } from '@/server/relay/slipReply';

export type { SlipView };

const TIMEOUT_MS = 12_000;

/** `unreachable`: no answer at all, so nothing is known of the request. */
export type SlipAnswer<T> = { ok: true; value: T } | { ok: false; unreachable: boolean; status?: number; reason?: string };

async function ask<T>(path: string, body: object): Promise<SlipAnswer<T>> {
    const url = `${relayBaseUrl()}${path}`;
    if (blockedAsMixedContent(url)) return { ok: false, unreachable: true };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal });
        const answer = await res.json() as T & { error?: string };
        return res.ok ? { ok: true, value: answer } : { ok: false, unreachable: res.status >= 500, status: res.status, reason: answer.error };
    } catch {
        return { ok: false, unreachable: true };
    } finally {
        clearTimeout(timer);
    }
}

export const viewSlip = (slip: { id: string; key: string; round?: number }) => ask<SlipView | { movedTo: string }>('/api/slip/view', slip);

export interface SlipReply {
    id: string;
    key: string;
    to: string;
    /** The same on every try of one reply, so that it counts once. */
    replyId: string;
    code: ReportCode;
    reason?: RejectReasonCode;
    text?: string;
    name: string;
}
export const sendSlipReply = (reply: SlipReply) => ask<{ held: boolean }>('/api/slip/reply', reply);
