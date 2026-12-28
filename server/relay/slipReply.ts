/**
 * A hospital without NalamMesh answers a referral from the patient's slip or
 * the SMS (app/reply/page.tsx): no account, only the key made with the
 * referral and printed on its slip (lib/referrals/replyLink.ts).
 *
 * What that key allows is small. It opens one referral, without the patient's
 * name, and adds a REPORT to it: the status, the beds and every other step stay
 * with signed-in staff. The report says that it came from the slip, with the
 * name as typed.
 *
 * A reply can come before the referral itself, when the patient travels faster
 * than the sender's phone finds signal. The relay then holds it (HeldReply) and
 * adds it when the referral arrives, if the key matches.
 *
 * @module server/relay/slipReply
 */

import { timingSafeEqual } from 'node:crypto';
import { applyAction, notificationsFor, normalizeReferral, REPORT_TEXT_MAX, reportOf } from '../../lib/referrals/workflow';
import type { StaffUser } from '../../lib/auth/users';
import type { ReferralRecord } from '../../types/patient';
import type { RejectReasonCode, ReportCode } from '../../types/referral';
import type { CachedReferral } from './store';

/** Replies one referral takes, and requests one address makes with a wrong or unknown key, in an hour. */
export const SLIP_WINDOW_SECONDS = 60 * 60;
export const MAX_SLIP_REPLIES = 12;
export const MAX_SLIP_MISSES = 30;
/** Replies waiting for one referral, and how long they wait. */
export const MAX_HELD_REPLIES = 5;
export const HELD_REPLY_MS = 14 * 24 * 60 * 60 * 1000;

export interface HeldReply {
    /** Made by the page, so that a repeated request counts once. */
    replyId: string;
    key: string;
    /** The facility answering, as the slip or the SMS names it. */
    to: string;
    code: ReportCode;
    reason?: RejectReasonCode;
    text?: string;
    name: string;
    /** When it reached the relay. */
    at: string;
}

/** What a hospital may say. Only the sending centre can know that a patient never went. */
const CODES: readonly ReportCode[] = ['WILL_TAKE', 'CANNOT_TAKE', 'ARRIVED', 'ADMITTED', 'TREATED', 'ELSEWHERE', 'DIED'];
const REASONS: readonly RejectReasonCode[] = ['NO_BED', 'EQUIPMENT_MAINTENANCE', 'SPECIALIST_UNAVAILABLE', 'OTHER'];

const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w:.-]{1,120}$/.test(v);
const isKey = (v: unknown): v is string => typeof v === 'string' && /^[0-9A-Z]{8,24}$/.test(v);

/** Which referral, and the key to it. Null when the request names none. */
export function readSlipKey(body: unknown): { id: string; key: string; round?: number } | null {
    const { id, key, round } = (body ?? {}) as { id?: unknown; key?: unknown; round?: unknown };
    if (!isId(id) || !isKey(key) || (round !== undefined && !Number.isInteger(round))) return null;
    return { id, key, ...(round === undefined ? {} : { round: round as number }) };
}

/** The reply in a request, or what is wrong with it. */
export function readReply(body: unknown, now: number): HeldReply | string {
    const b = (body ?? {}) as Record<string, unknown>;
    const name = typeof b.name === 'string' ? b.name.replace(/\s+/g, ' ').trim() : '';
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!isId(b.replyId) || !isKey(b.key) || !isId(b.to)) return 'Send the referral, its key, the facility and a reply id';
    if (!CODES.includes(b.code as ReportCode)) return 'Select a reply';
    if (name.length < 2 || name.length > 80) return 'Enter your name and designation';
    if (text.length > REPORT_TEXT_MAX) return `The details can have at most ${REPORT_TEXT_MAX} characters`;
    if (b.code === 'CANNOT_TAKE' && !REASONS.includes(b.reason as RejectReasonCode)) return 'Select the reason';
    if (((b.code === 'CANNOT_TAKE' && b.reason === 'OTHER') || b.code === 'ELSEWHERE') && !text) return 'Enter the details';
    return {
        replyId: b.replyId, key: b.key, to: b.to, code: b.code as ReportCode, name, at: new Date(now).toISOString(),
        ...(b.code === 'CANNOT_TAKE' ? { reason: b.reason as RejectReasonCode } : {}),
        ...(text ? { text } : {}),
    };
}

export function keyFits(referral: Pick<ReferralRecord, 'replyKey'>, key: string): boolean {
    const held = Buffer.from(referral.replyKey ?? '');
    const given = Buffer.from(key);
    return held.length > 0 && held.length === given.length && timingSafeEqual(held, given);
}

/** The entry with the reply added, and who is told. A string where it cannot be added. */
export function addReply(entry: CachedReferral, reply: HeldReply, directory: readonly StaffUser[], now: number): { entry: CachedReferral; fresh: CachedReferral['notifications'] } | string {
    const ref = normalizeReferral(entry.referral);
    const eventId = `${ref.id}:slip:${reply.replyId}`;
    if (ref.timeline.some(e => e.id === eventId)) return { entry, fresh: [] };
    if (reply.to !== ref.toFacilityId) return `This patient has been referred to ${ref.toFacilityName} instead`;
    const result = applyAction(ref, {
        action: 'REPORT',
        eventId,
        at: reply.at,
        actor: { userId: 'slip', role: 'SLIP', name: reply.name, facilityId: ref.toFacilityId, facilityName: ref.toFacilityName },
        report: { code: reply.code, source: 'SLIP_REPLY', reason: reply.reason, text: reply.text },
    });
    if (!result.ok) return result.message;
    const seen = new Set(entry.notifications.map(n => n.id));
    const fresh = notificationsFor(result.referral, result.event, directory).filter(n => !seen.has(n.id));
    return { entry: { ...entry, referral: result.referral, notifications: [...entry.notifications, ...fresh].slice(-60), ts: now }, fresh };
}

/** `text` with the patient's name taken out: whoever typed the reason may have typed it there. */
function withoutName(text: string | undefined, name: string): string | undefined {
    if (!text) return undefined;
    const parts = name.split(/[\s.,]+/).filter(p => [...p].length > 2).sort((a, b) => b.length - a.length);
    return parts.reduce((t, part) => t.replace(new RegExp(part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu'), '…'), text);
}

/** What the relay tells the holder of the key. No name, telephone, address or patient id. */
export function slipView(ref: ReferralRecord, fromPhone: string | undefined) {
    const told = reportOf(ref);
    return {
        id: ref.id,
        to: { id: ref.toFacilityId, name: ref.toFacilityName },
        from: { id: ref.fromFacilityId, name: ref.fromFacilityName, ...(fromPhone ? { phone: fromPhone } : {}) },
        priority: ref.priority,
        age: ref.patientAge,
        gender: ref.patientGender,
        reason: withoutName(ref.reason, ref.patientName),
        summary: withoutName(ref.clinicalSummary, ref.patientName),
        vitals: ref.vitalsAtReferral ? { ...ref.vitalsAtReferral, injuryType: '' } : undefined,
        transport: ref.transportMode,
        referredBy: ref.referredBy,
        referredAt: ref.referredAt,
        departedAt: ref.inTransitAt,
        etaMinutes: ref.etaMinutes,
        last: told?.event.actor.role === 'SLIP' ? { code: told.report.code, reason: told.report.reason, name: told.event.actor.name, at: told.event.at } : undefined,
    };
}
export type SlipView = ReturnType<typeof slipView>;
