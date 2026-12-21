/**
 * Where this device's catch-ups have got to, kept in localStorage: how far it
 * has read the relay's patients and referrals (per user), and up to when it
 * has offered its own referral changes to the relay.
 *
 * Forgotten when a device is started over (lib/db.ts startDeviceOver): its
 * records are cleared, so it must ask the relay again from the beginning for
 * what its new user may see, as a replacement phone does.
 *
 * @module lib/sync/syncPoints
 */

/** Patients read from the relay, per user: `${PATIENT_SYNC_KEY}:${userId}` (stores/patientStore.ts). */
export const PATIENT_SYNC_KEY = 'nalammesh-last-sync-at';
/** Referrals read from the relay, per user: `${REFERRAL_SYNC_KEY}:${userId}` (lib/referrals/transport.ts). */
export const REFERRAL_SYNC_KEY = 'nalammesh-referral-sync-at';
/** This device's referral changes offered to the relay up to this time (stores/referralStore.ts). */
export const REFERRALS_PUSHED_KEY = 'nalammesh-referrals-pushed-at';

const ALL = [PATIENT_SYNC_KEY, REFERRAL_SYNC_KEY, REFERRALS_PUSHED_KEY];

/** Forget every catch-up point on this device. */
export function forgetSyncPoints(): void {
    try {
        const doomed: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && ALL.some(prefix => key === prefix || key.startsWith(`${prefix}:`))) doomed.push(key);
        }
        doomed.forEach(key => localStorage.removeItem(key));
    } catch {
        /* private mode: nothing was kept */
    }
}
