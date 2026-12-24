/**
 * The hosted relay's configuration check, apart from the Vercel entry so it can
 * be tested.
 *
 * Serverless instances come and go and run side by side. Without Upstash each
 * would keep referrals in its own memory, and a referral sent through one would
 * never reach a device polling another — the relay would appear to work while
 * losing patients. Without a signing secret nobody could sign in. Either way
 * this answers every request with 503 and names what is missing, so the app
 * shows the relay as unavailable and keeps work on the device, rather than
 * trusting a relay that drops it.
 */

import express from 'express';
import { createRelay, districtDeviceRecordsFromEnv } from './app';
import { resolveAuthKey, tokenTtlFromEnv, type AuthKey } from './auth';
import { originAllowed, originPolicyFromEnv } from './origins';
import { storeFromEnv } from './store';
import { abdmConfigFromEnv, createAbdmClient } from './abha';
import { bhashiniConfigFromEnv, createBhashiniClient } from './bhashini';
import { alertsFromEnv } from './alerts';
import { relayModeFromEnv } from './mode';

/** The signing key; never the development secret file, which a hosted relay must not fall back to. */
const hostedKey = (env: NodeJS.ProcessEnv): AuthKey | null => resolveAuthKey({ ...env, VERCEL: env.VERCEL ?? '1' });

/** What a hosted deployment is missing; empty when it can serve. */
export function hostedMisconfiguration(env: NodeJS.ProcessEnv): string[] {
    const missing: string[] = [];
    if (storeFromEnv(env).kind !== 'upstash') missing.push('Upstash credentials (KV_REST_API_URL and KV_REST_API_TOKEN)');
    try {
        if (!hostedKey(env)) missing.push('NALAMMESH_AUTH_SECRET (32+ characters), or NALAMMESH_AUTH_PRIVATE_KEY (an Ed25519 key)');
    } catch (error) {
        missing.push((error as Error).message);
    }
    missing.push(...relayModeFromEnv(env).problems);
    return missing;
}

type Log = (message: string, data?: object) => void;

export const createHostedApp = (env?: NodeJS.ProcessEnv, log?: Log): express.Express => createHostedRelay(env, log).app;

/**
 * The hosted relay and its escalation clock (./clock.ts). No instance stays up
 * to run the clock, so it runs when a device asks for news — every 10 seconds
 * while any is open — and `runClock` is for a schedule, for when none is
 * (scripts/build-relay-deploy.sh).
 */
export function createHostedRelay(env: NodeJS.ProcessEnv = process.env, log: Log = (message, data) => console.log(JSON.stringify({ message, ...data }))): { app: express.Express; runClock: () => Promise<number> } {
    const missing = hostedMisconfiguration(env);
    const origins = originPolicyFromEnv(env, relayModeFromEnv(env).production);
    if (missing.length > 0) {
        console.error(`Hosted relay refusing requests — missing ${missing.join('; ')}`);
        const refuse = express();
        refuse.use((req, res) => {
            const origin = req.header('origin');
            if (origins.any) res.setHeader('Access-Control-Allow-Origin', '*');
            else if (origin && originAllowed(origins, origin, req.header('host'))) {
                res.setHeader('Access-Control-Allow-Origin', origin);
                res.setHeader('Vary', 'Origin');
            }
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
            if (req.method === 'OPTIONS') return res.sendStatus(204);
            res.status(503).json({ status: 'misconfigured', error: `The relay is not configured: missing ${missing.join('; ')}.` });
        });
        return { app: refuse, runClock: () => Promise.reject(new Error(`The relay is not configured: missing ${missing.join('; ')}`)) };
    }

    const abdmConfig = abdmConfigFromEnv(env);
    const bhashiniConfig = bhashiniConfigFromEnv(env);
    const { alerts, problem } = alertsFromEnv(env);
    if (problem) console.error(`Hosted relay: the District Health Officer is not texted. ${problem}`);
    const mode = relayModeFromEnv(env);
    const relay = createRelay({
        demoAccounts: mode.demoAccounts,
        bootstrapAdmin: mode.bootstrapAdmin,
        store: storeFromEnv(env),
        secret: hostedKey(env),
        tokenTtlSeconds: tokenTtlFromEnv(env),
        origins,
        // Vercel's edge writes the last X-Forwarded-For entry.
        trustProxy: true,
        abdm: abdmConfig ? createAbdmClient(abdmConfig) : null,
        bhashini: bhashiniConfig ? createBhashiniClient(bhashiniConfig) : null,
        escrowSecret: env.NALAMMESH_VAULT_ESCROW_SECRET ?? null,
        escrowPreviousSecrets: (env.NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS ?? '').split(',').filter(Boolean),
        districtDeviceRecords: districtDeviceRecordsFromEnv(env.NALAMMESH_DISTRICT_DEVICE_RECORDS),
        alerts,
        clockOnRequests: true,
        log,
    });
    return { app: relay.app, runClock: () => relay.runClock() };
}
