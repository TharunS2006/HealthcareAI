/**
 * The web address a referral's slip and SMS carry, so that a hospital without
 * NalamMesh can read the referral and answer it on any phone: no app, no
 * account (app/reply/page.tsx).
 *
 *   https://<this site>/reply#<digits>        in the slip's QR code: the whole
 *                                             referral, readable with no relay
 *   https://<this site>/reply#S<no.>.<key>    in the SMS: the relay is asked
 *                                             for it, without the patient's name;
 *                                             ".1" follows after one re-routing,
 *                                             so that an earlier hospital's SMS
 *                                             does not answer for the next
 *
 * Everything after the # stays in the browser: it is never sent to the web
 * server, so it is in no server's log. The key is made with the referral and
 * is what lets its holder answer (server/relay/slipReply.ts).
 */

import { isNativeApp } from '../native/platform';
import type { ReferralRecord } from '../../types/patient';

const PAGE = '/reply';

/**
 * Where the reply page is served, or null where there is no address to print.
 * NEXT_PUBLIC_REPLY_URL sets it, and the Android and iOS apps need it: an app
 * has no address of its own that another phone can open. A website over HTTPS
 * uses its own.
 */
export function replyBase(): string | null {
    const set = process.env.NEXT_PUBLIC_REPLY_URL?.trim().replace(/\/+$/, '');
    if (set) return /^https:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(set) ? set : null;
    if (typeof window === 'undefined' || !window.location || isNativeApp()) return null;
    return window.location.protocol === 'https:' ? window.location.origin : null;
}

/** The part of the slip's address before its digits, or null where the slip carries no address. */
export function slipAddress(ref: Pick<ReferralRecord, 'replyKey'>, base = replyBase()): string | null {
    return base && ref.replyKey ? `${base}${PAGE}#` : null;
}

/** The address for an SMS. Null for a referral with no key, or where no page is served. */
export function smsReplyLink(ref: Pick<ReferralRecord, 'id' | 'replyKey' | 'routeHistory'>, base = replyBase()): string | null {
    const round = ref.routeHistory?.length ?? 0;
    return base && ref.replyKey ? `${base}${PAGE}#S${ref.id.replace(/^REF-/, '')}.${ref.replyKey}${round ? `.${round}` : ''}` : null;
}

/** The referral an SMS address names. */
export function readSmsReply(fragment: string): { id: string; key: string; round: number } | null {
    const found = /^#?S(\d{6}-[0-9A-F]{5,16})\.([0-9A-Z]{8,24})(?:\.(\d{1,2}))?$/.exec(fragment.trim());
    return found ? { id: `REF-${found[1]}`, key: found[2], round: Number(found[3] ?? 0) } : null;
}
