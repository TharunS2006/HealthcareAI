/**
 * The mesh relay on a facility network — one long-lived process with
 * websockets, so a referral reaches the other device the moment it is sent.
 * Its rules live in server/relay/app.ts, shared with the hosted relay
 * (server/relay/vercel.ts). `npm run server`.
 *
 * @module server/mesh-server
 */

import { createServer } from 'http';
import { createServer as createTlsServer } from 'https';
import { Server as SocketIO } from 'socket.io';
import { createRelay, districtDeviceRecordsFromEnv } from './relay/app';
import { resolveAuthKey, tokenTtlFromEnv, type AuthKey } from './relay/auth';
import { describeOrigins, originAllowed, originPolicyFromEnv } from './relay/origins';
import { tlsFromEnv } from './relay/tls';
import { storeFromEnv } from './relay/store';
import { abdmConfigFromEnv, createAbdmClient } from './relay/abha';
import { bhashiniConfigFromEnv, createBhashiniClient } from './relay/bhashini';
import { alertsFromEnv } from './relay/alerts';
import { REFERRAL_TIMING } from '../lib/referrals/config';
import { durabilityProblem, relayModeFromEnv } from './relay/mode';
import type { RelayStore } from './relay/store';

function log(message: string, data?: object): void {
    console.log(JSON.stringify({ timestamp: new Date().toISOString(), message, ...data }));
}

let secret: AuthKey | null;
try {
    secret = resolveAuthKey();
} catch (err) {
    console.error(`\nMesh relay: cannot start — ${(err as Error).message}.\n`);
    process.exit(1);
}
if (!secret) {
    console.error('\nMesh relay: no signing key. Set NALAMMESH_AUTH_SECRET (32+ characters), or NALAMMESH_AUTH_PRIVATE_KEY_FILE (npm run auth:keygen) — sign-in stays disabled until you do.\n');
}

const mode = relayModeFromEnv(process.env);
if (mode.problems.length > 0) {
    console.error(`\nMesh relay (production): cannot start — set ${mode.problems.join('; ')}.\n`);
    process.exit(1);
}

let store: RelayStore;
try {
    store = storeFromEnv();
} catch (err) {
    console.error(`\nMesh relay: cannot start — ${(err as Error).message}.\n`);
    process.exit(1);
}
const durability = durabilityProblem(mode, store.kind);
if (durability) {
    console.error(`\nMesh relay (production): cannot start — set ${durability}.\n`);
    process.exit(1);
}

const tls = tlsFromEnv(process.env, mode.production);
if (tls.problem) {
    console.error(`\nMesh relay${mode.production ? ' (production)' : ''}: cannot start — set ${tls.problem}.\n`);
    process.exit(1);
}

// The same origin rule for websockets as for HTTP (server/relay/origins.ts).
const origins = originPolicyFromEnv(process.env, mode.production);
const io = new SocketIO({
    cors: { origin: origins.any ? '*' : true, methods: ['GET', 'POST'] },
    allowRequest: (req, done) => done(null, originAllowed(origins, req.headers.origin, req.headers.host)),
    pingTimeout: 10000,
    pingInterval: 5000,
});
const trustProxy = tls.behindProxy || /^(1|true|yes)$/i.test(process.env.NALAMMESH_TRUST_PROXY?.trim() ?? '');
const abdmConfig = abdmConfigFromEnv();
const bhashiniConfig = bhashiniConfigFromEnv();
const { alerts, problem: alertsProblem } = alertsFromEnv();
if (alertsProblem) console.error(`\nMesh relay: the District Health Officer is not texted. ${alertsProblem}.\n`);
const relay = createRelay({
    store, secret, io, log, origins, trustProxy, alerts,
    tokenTtlSeconds: tokenTtlFromEnv(process.env),
    demoAccounts: mode.demoAccounts,
    bootstrapAdmin: mode.bootstrapAdmin,
    abdm: abdmConfig ? createAbdmClient(abdmConfig) : null,
    bhashini: bhashiniConfig ? createBhashiniClient(bhashiniConfig) : null,
    escrowSecret: process.env.NALAMMESH_VAULT_ESCROW_SECRET ?? null,
    escrowPreviousSecrets: (process.env.NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS ?? '').split(',').filter(Boolean),
    districtDeviceRecords: districtDeviceRecordsFromEnv(process.env.NALAMMESH_DISTRICT_DEVICE_RECORDS),
});
const httpServer = tls.credentials ? createTlsServer(tls.credentials, relay.app) : createServer(relay.app);
io.attach(httpServer);
relay.attachSockets(io);

const PORT = process.env.PORT || 3001;

/**
 * A relay left running from an earlier session is the usual reason this port is
 * taken. Node's default here is an unhandled 'error' event and a stack trace,
 * which is alarming and says nothing useful — print the fix instead.
 */
httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
        console.error(
            `\nMesh relay: port ${PORT} is already in use.\n\n` +
            `Another relay is probably still running. Either use it as-is, or stop it:\n` +
            `    lsof -ti :${PORT} | xargs kill\n\n` +
            `To run on a different port instead:\n` +
            `    PORT=3002 npm run server\n`
        );
        process.exit(1);
    }
    throw err;
});

// The escalation clock, whether or not any app is open: at once, for what fell
// due while the relay was off, then as often as an open app checks.
const runClock = () => void relay.runClock().catch((error: unknown) => log('The referral clock failed; it runs again', { error: error instanceof Error ? error.message : String(error) }));

httpServer.listen(PORT, () => {
    runClock();
    setInterval(runClock, REFERRAL_TIMING.SWEEP_INTERVAL_MS);
    log(`Mesh relay running on port ${PORT}`, { store: store.kind, ...(store.kind === 'file' ? { storeFile: process.env.NALAMMESH_RELAY_STORE_FILE?.trim() } : {}), signIn: secret ? 'enabled' : 'disabled', tokens: !secret ? 'none' : typeof secret === 'string' ? 'HS256' : 'EdDSA', transport: tls.credentials ? 'https' : tls.behindProxy ? 'http behind a TLS proxy' : 'http', origins: describeOrigins(origins), mode: mode.production ? 'production' : 'evaluation' });
    // Public by nature: what an APK reaching this relay over plain HTTP pins as NEXT_PUBLIC_VAULT_ESCROW_KEY.
    if (relay.escrowPublicKey) log('Device recovery key (pin it as NEXT_PUBLIC_VAULT_ESCROW_KEY)', relay.escrowPublicKey);
});
