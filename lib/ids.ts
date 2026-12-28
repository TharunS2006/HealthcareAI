/**
 * Identifiers made on a device, offline, that must not collide across a district.
 *
 * A patient id used to be `PAT-` plus 8 hex digits (32 bits): with a few
 * hundred thousand registrations across devices that cannot ask each other,
 * two patients sharing an id becomes likely, and the sync would then treat
 * them as one record. 64 random bits make that a non-event; the referral id's
 * random part grows from 20 bits to 40 for the same reason.
 *
 * Older, shorter ids stay valid everywhere — nothing parses the random part.
 */

function randomHex(bytes: number): string {
    const buffer = new Uint8Array(bytes);
    globalThis.crypto.getRandomValues(buffer);
    return Array.from(buffer, b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** `PAT-` + 16 hex digits; `PAT-EMG-` for an unidentified emergency patient. */
export function newPatientId(kind: 'OPD' | 'EMERGENCY' = 'OPD'): string {
    return `${kind === 'EMERGENCY' ? 'PAT-EMG-' : 'PAT-'}${randomHex(8)}`;
}

/** A queue entry. The district service files every facility's together, so 24 random bits were too few. */
export const newQueueEntryId = (): string => `Q-${randomHex(8)}`;

const KEY_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** What lets the holder of a referral's slip answer it: 12 letters, 60 random bits, none that is misread for another. */
export function newReplyKey(): string {
    const buffer = new Uint8Array(12);
    globalThis.crypto.getRandomValues(buffer);
    return Array.from(buffer, b => KEY_LETTERS[b % KEY_LETTERS.length]).join('');
}

/** `REF-YYMMDD-` + 10 hex digits. */
export function newReferralId(now: Date = new Date()): string {
    const ymd = `${now.getFullYear() % 100}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    return `REF-${ymd}-${randomHex(5)}`;
}
