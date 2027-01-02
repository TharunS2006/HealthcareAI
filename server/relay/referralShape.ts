/**
 * What the relay accepts as a referral, beside who may send it and which steps
 * it carries (./app.ts). Like ./patientShape.ts it passes fields it has never
 * heard of, and checks only what the relay and every device rely on: names and
 * the reason are text, because alerts are written from them, and times are
 * times. One referral that breaks this used to stop the clock for all of them.
 *
 * @module server/relay/referralShape
 */

const TEXT = ['patientId', 'patientName', 'fromFacilityId', 'fromFacilityName', 'toFacilityId', 'toFacilityName', 'reason'] as const;
const TIMES = ['referredAt', 'updatedAt', 'lastUpdatedAt', 'inTransitAt', 'completedAt'] as const;

/** Why this is not a referral the relay will carry — null when it is. */
export function referralProblem(referral: object): string | null {
    const r = referral as Record<string, unknown>;
    // A field an older build leaves out passes: normalizeReferral fills what it can.
    const sent = (field: string) => r[field] !== undefined && r[field] !== null;
    for (const field of TEXT) if (sent(field) && typeof r[field] !== 'string') return `${field} must be text`;
    for (const field of TIMES) if (sent(field) && !Number.isFinite(new Date(r[field] as string).getTime())) return `${field} is not a time`;
    return null;
}
