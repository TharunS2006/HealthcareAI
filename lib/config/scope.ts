/**
 * How much of the app a deployment uses.
 *
 *   REFERRALS  a patient is entered once, when they are referred: the referral
 *              and its slip, what became of the patient, the registers, and the
 *              district's view of all of it. The default.
 *   FULL       also OPD registration and queue, appointments, follow-up visits,
 *              teleconsultation, beds, medicine stock and laboratory. For a
 *              facility that keeps none of these in a government app already;
 *              anywhere else they are a second register of the same patients.
 *
 * Set by "scope" in config/district.json. NEXT_PUBLIC_APP_SCOPE, when given,
 * wins over the file for one build. A screen outside the scope is in no menu,
 * and its address says that it is not in use. Records made in it are kept.
 */

import districtConfig from '@/config/district.json';

export const APP_SCOPES = ['REFERRALS', 'FULL'] as const;
export type AppScope = (typeof APP_SCOPES)[number];

/** Anything but FULL is the smaller app: scripts/verify-district-config.mts stops a build with a misspelt value. */
export const APP_SCOPE: AppScope = (process.env.NEXT_PUBLIC_APP_SCOPE || districtConfig.scope) === 'FULL' ? 'FULL' : 'REFERRALS';

export const REFERRALS_ONLY = APP_SCOPE === 'REFERRALS';

/** Screens that only the full app has, and everything beneath them. */
export const FULL_ONLY: readonly string[] = [
    '/opd', '/triage', '/queue', '/appointments', '/followup', '/teleconsult',
    '/facility-resources', '/medicine', '/diagnostics',
    // For the public: the services list, and the ABHA number check.
    '/services-info', '/login',
];

export function inScope(path: string): boolean {
    return !REFERRALS_ONLY || !FULL_ONLY.some(p => path === p || path.startsWith(`${p}/`));
}
