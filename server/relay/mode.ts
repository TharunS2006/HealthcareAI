/**
 * Evaluation or production — read once from the environment, for the hosted
 * relay (./hosted.ts) and the facility relay (../mesh-server.ts) alike.
 *
 *   NALAMMESH_DEPLOYMENT_MODE      "production", or anything else for an
 *                                  evaluation relay (the default)
 *   NALAMMESH_BOOTSTRAP_ADMIN_PIN  production: 6-8 digits, the first Super
 *                                  Admin's PIN; used only while no Super
 *                                  Admin exists
 *   NALAMMESH_BOOTSTRAP_ADMIN_NAME production, optional
 *   NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID  production, optional: the Staff ID the
 *                                  first Super Admin signs in with, in place
 *                                  of the published default ADMIN-01
 *   NALAMMESH_VAULT_ESCROW_SECRET  production: 32+ characters, not the sign-in
 *                                  secret — what the key that recovers a
 *                                  device's encrypted records comes from
 *                                  (./escrow.ts). A district service checking
 *                                  tokens with the shared secret holds that
 *                                  secret too, so a recovery key derived from
 *                                  it could be used there, unlogged.
 *
 * An evaluation relay signs in the seeded demo roster on the public PIN. A
 * production relay never does, and will not start without the bootstrap PIN
 * — otherwise nobody could ever sign in to create the first account — nor
 * with nowhere durable to keep its state (durabilityProblem below).
 */

import { pinProblem } from '../../lib/auth/pin';

export interface RelayMode {
    production: boolean;
    demoAccounts: boolean;
    bootstrapAdmin: { pin: string; name?: string; staffId?: string } | null;
    /** What stops a production relay from serving; empty when it can. */
    problems: string[];
}

export function relayModeFromEnv(env: Record<string, string | undefined>): RelayMode {
    const production = env.NALAMMESH_DEPLOYMENT_MODE?.trim().toLowerCase() === 'production';
    if (!production) return { production, demoAccounts: true, bootstrapAdmin: null, problems: [] };
    const pin = env.NALAMMESH_BOOTSTRAP_ADMIN_PIN?.trim() ?? '';
    const problems: string[] = [];
    if (pinProblem(pin) !== null) problems.push('NALAMMESH_BOOTSTRAP_ADMIN_PIN (6 to 8 digits, not a pattern such as 123456) — a production relay has no demo accounts, so it needs the first Super Admin\'s PIN');
    const staffId = env.NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID?.trim().toUpperCase() ?? '';
    if (staffId && !/^[A-Z0-9][A-Z0-9-]{3,23}$/.test(staffId)) problems.push('NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID must be 4–24 letters, digits or hyphens');
    // Tokens must be signed with a key the department set, never the developer secret file.
    const hasKeyPair = Boolean(env.NALAMMESH_AUTH_PRIVATE_KEY?.trim() || env.NALAMMESH_AUTH_PRIVATE_KEY_FILE?.trim());
    if (!hasKeyPair && (env.NALAMMESH_AUTH_SECRET?.trim().length ?? 0) < 32) {
        problems.push('NALAMMESH_AUTH_PRIVATE_KEY_FILE (npm run auth:keygen), or NALAMMESH_AUTH_SECRET of 32+ characters — a production relay never signs with the developer secret file');
    }
    const escrow = env.NALAMMESH_VAULT_ESCROW_SECRET?.trim() ?? '';
    if (escrow.length < 32 || escrow === env.NALAMMESH_AUTH_SECRET?.trim()) {
        problems.push('NALAMMESH_VAULT_ESCROW_SECRET (32+ random characters, not the sign-in secret) — it makes the key that recovers a device\'s encrypted records, which the district service, holding the sign-in secret, must not be able to make');
    }
    return {
        production,
        demoAccounts: false,
        bootstrapAdmin: problems.length === 0 ? { pin, name: env.NALAMMESH_BOOTSTRAP_ADMIN_NAME, ...(staffId ? { staffId } : {}) } : null,
        problems,
    };
}

/**
 * A production relay keeps the staff directory and referrals still waiting for
 * an offline facility. In memory, a restart or a crash would lose both — every
 * account, and the relay would make a fresh bootstrap Super Admin — so it must
 * have a file (NALAMMESH_RELAY_STORE_FILE) or Upstash. Null when it may start.
 */
export function durabilityProblem(mode: Pick<RelayMode, 'production'>, storeKind: 'memory' | 'file' | 'upstash'): string | null {
    return mode.production && storeKind === 'memory'
        ? 'NALAMMESH_RELAY_STORE_FILE (a path on persistent, encrypted, backed-up storage), or Upstash credentials — in memory a restart would lose every staff account and any referral still waiting for an offline facility'
        : null;
}
