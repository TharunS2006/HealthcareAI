/**
 * What the relay refuses and how much it keeps — `npm run verify:relay-hardening`
 *
 *   1. LIMITS      how many records are kept is a setting; the hosted staff
 *                  directory is never expired with the referral cache
 *   2. SHAPE       only a patient record is stored as one
 *   3. CLOCK       a record stamped in the future is brought back to the
 *                  relay's clock, so a wrong device clock cannot win for ever
 *   4. LOCKOUT     a daily allowance per account and a limit per address sit
 *                  behind the 5-wrong-PINs lock; the bootstrap Staff ID is a setting
 *   5. ORIGINS     a production relay answers its own pages, not any website's
 *   6. BROADCASTS  bed counts and tickets reach signed-in sockets only
 *   7. TLS         a production relay does not start on plain HTTP unasked
 *   8. KEY PAIR    tokens signed with an Ed25519 key; the district service
 *                  verifies with the public half and refuses HS256
 *   9. STAYS UP    neither a malformed message nor a store that fails ends the
 *                  relay, and a device waiting through it is answered afterwards
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Server as SocketServer } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';

const { createRelay } = await import('../server/relay/app');
const { MemoryStore, UpstashStore, relayLimitsFromEnv, DEFAULT_LIMITS } = await import('../server/relay/store');
const { patientProblem, MAX_PATIENT_BYTES } = await import('../server/relay/patientShape');
const { originPolicyFromEnv, originAllowed } = await import('../server/relay/origins');
const { tlsFromEnv } = await import('../server/relay/tls');
const auth = await import('../server/relay/auth');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');
const { SEED_RESOURCES } = await import('../lib/data/resources');
const { hashPin } = await import('../lib/auth/pin');
const { can } = await import('../lib/auth/permissions');

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
const SECRET = 'verify-hardening-secret-' + 'h'.repeat(24);
const anm = SEED_USERS.find(u => u.role === 'ANM')!;
const admin = SEED_USERS.find(u => u.role === 'SUPER_ADMIN')!;

type Reply = { status: number; body: any; headers: Headers };
async function serve(options: Partial<Parameters<typeof createRelay>[0]> = {}) {
    const store = options.store ?? new MemoryStore();
    const relay = createRelay({ store, secret: SECRET, ...options });
    const server = relay.app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (path: string, init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Reply> => {
        const res = await fetch(base + path, {
            method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
            headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...init.headers },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
        });
        return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
    };
    const login = async (userId: string, pin = DEMO_PIN) => (await call('/api/auth/login', { body: { userId, pin } })).body?.token as string;
    return { relay, store, base, call, login, close: () => new Promise(resolve => server.close(resolve)) };
}

// ── 1. LIMITS ────────────────────────────────────────────────────────────────
console.log('\n1. LIMITS');
{
    check('unset, the relay keeps 5,000 patients and referrals for 30 days', DEFAULT_LIMITS.patients === 5000 && DEFAULT_LIMITS.referrals === 5000 && DEFAULT_LIMITS.retentionSeconds === 30 * 86400);
    const limits = relayLimitsFromEnv({ NALAMMESH_RELAY_PATIENT_LIMIT: '120', NALAMMESH_RELAY_REFERRAL_LIMIT: '20000', NALAMMESH_RELAY_RETENTION_DAYS: '90' });
    check('the limits are read from the environment', limits.patients === 120 && limits.referrals === 20000 && limits.retentionSeconds === 90 * 86400);
    check('nonsense falls back to the default', relayLimitsFromEnv({ NALAMMESH_RELAY_PATIENT_LIMIT: 'lots' }).patients === 5000);
    const store = new MemoryStore(limits);
    for (let i = 0; i < 700; i += 1) await store.putPatient({ patient: { id: `PAT-${i}` }, ts: i });
    const kept = await store.listPatients();
    check('more than the old 500 are kept when the limit says so (120 here, of 700 sent)', kept.length === 120, String(kept.length));
    check('…and the newest are the ones kept', kept.some(e => e.patient.id === 'PAT-699') && !kept.some(e => e.patient.id === 'PAT-0'));
    const roomy = new MemoryStore();
    for (let i = 0; i < 700; i += 1) await roomy.putPatient({ patient: { id: `PAT-${i}` }, ts: i });
    check('by default all 700 are still there', (await roomy.listPatients()).length === 700);

    // The hosted store: which keys are given an expiry.
    const calls: Array<[string, ...unknown[]]> = [];
    const redis = new Proxy({}, {
        get: (_t, name: string) => async (...args: unknown[]) => {
            calls.push([name, ...args]);
            if (name === 'hgetall') return {};
            if (name === 'hlen') return 0;
            if (name === 'hvals' || name === 'hkeys') return [];
            return 1;
        },
    });
    const hosted = new UpstashStore(redis as never, limits);
    await hosted.putUser({ ...anm });
    const afterUser = calls.splice(0);
    check('the hosted staff directory is written with no expiry, and any old one is lifted', afterUser.some(c => c[0] === 'persist') && !afterUser.some(c => c[0] === 'expire'), JSON.stringify(afterUser.map(c => c[0])));
    await hosted.putPatient({ patient: { id: 'PAT-1' }, ts: 1 });
    const afterPatient = calls.splice(0);
    check('the hosted patient cache lapses after the configured retention', afterPatient.some(c => c[0] === 'expire' && c[2] === 90 * 86400), JSON.stringify(afterPatient.filter(c => c[0] === 'expire')));
}

// ── 2. SHAPE ─────────────────────────────────────────────────────────────────
console.log('\n2. SHAPE');
const now = () => new Date().toISOString();
const patient = (over: Record<string, unknown> = {}) => ({
    id: 'PAT-0123456789ABCDEF', name: 'Test Patient', age: 30, timestamp: now(), updatedAt: now(), triageStatus: 'GREEN',
    vitals: { spo2: 98, heartRate: 80 }, visits: [], registeredAtFacilityId: anm.facilityId, ...over,
});
{
    check('a real record is accepted', patientProblem(patient()) === null);
    check('a bare id is not a patient', patientProblem({ id: 'x-junk-1' }) !== null);
    check('a list is not a patient', patientProblem([patient()]) !== null);
    check('an id with a path in it is refused', patientProblem(patient({ id: '../../etc/passwd' })) !== null);
    check('a triage colour that does not exist is refused', patientProblem(patient({ triageStatus: 'PURPLE' })) !== null);
    check('vitals must be an object', patientProblem(patient({ vitals: 'fine' })) !== null);
    check('visits must be a list', patientProblem(patient({ visits: { length: 3 } })) !== null);
    check('a time that is not a time is refused', patientProblem(patient({ updatedAt: 'yesterday-ish' })) !== null);
    check('an oversized record is refused', patientProblem(patient({ notes: 'x'.repeat(MAX_PATIENT_BYTES) })) !== null);

    const s = await serve();
    const token = await s.login(anm.id);
    const junk = await s.call('/api/sync/patient', { token, body: { id: 'junk-record', anything: { goes: true } } });
    check('over HTTP, junk with an id is refused with 400', junk.status === 400, `${junk.status} ${JSON.stringify(junk.body)}`);
    check('…and is not stored', (await s.store.listPatients()).length === 0);
    const good = await s.call('/api/sync/patient', { token, body: patient() });
    check('a real record is stored', good.status === 202 && (await s.store.listPatients()).length === 1, `${good.status} ${JSON.stringify(good.body)}`);

    // ── 3. CLOCK ─────────────────────────────────────────────────────────────
    console.log('\n3. CLOCK');
    const nextYear = new Date(Date.now() + 365 * 86400_000).toISOString();
    const ahead = await s.call('/api/sync/patient', { token, body: patient({ name: 'Future Clock', updatedAt: nextYear }) });
    const stored = (await s.store.listPatients())[0].patient as unknown as { name: string; updatedAt: string };
    check('a record stamped next year is accepted…', ahead.status === 202 && stored.name === 'Future Clock');
    check('…but stored with the relay\'s time, not next year', Math.abs(Date.parse(stored.updatedAt) - Date.now()) < 60_000, stored.updatedAt);
    check('…and the sender is handed the corrected copy', Math.abs(Date.parse(ahead.body?.record?.updatedAt) - Date.now()) < 60_000 && typeof ahead.body?.serverTime === 'number');
    await new Promise(resolve => setTimeout(resolve, 15));
    const fix = await s.call('/api/sync/patient', { token, body: patient({ name: 'Corrected Later', updatedAt: now() }) });
    check('so a later, honest edit replaces it (it could not, before, until next year)', fix.status === 202 && fix.body?.stale === false && ((await s.store.listPatients())[0].patient as unknown as { name: string }).name === 'Corrected Later', JSON.stringify(fix.body));
    const old = await s.call('/api/sync/patient', { token, body: patient({ name: 'Old Copy', updatedAt: new Date(Date.now() - 3600_000).toISOString() }) });
    check('an older copy is still answered as stale, with the newer record', old.body?.stale === true && old.body?.record?.name === 'Corrected Later');
    const slight = new Date(Date.now() + 60_000).toISOString();
    await s.call('/api/sync/patient', { token, body: patient({ name: 'Slight Drift', updatedAt: slight }) });
    check('a minute of drift is left alone', ((await s.store.listPatients())[0].patient as unknown as { updatedAt: string }).updatedAt === slight);
    await s.close();
}

// ── 4. LOCKOUT ───────────────────────────────────────────────────────────────
console.log('\n4. LOCKOUT');
{
    const s = await serve();
    const wrong = () => s.relay.signIn({ userId: anm.id, pin: '0000' }, '10.0.0.5');
    let last = await wrong();
    for (let i = 1; i < auth.MAX_PIN_FAILURES; i += 1) last = await wrong();
    check('5 wrong PINs lock the account for 5 minutes', !last.ok && last.status === 423);
    // Each "five minutes later": the short lock lapses, the day's count does not.
    let rounds = 1;
    while (rounds * auth.MAX_PIN_FAILURES < auth.MAX_DAILY_PIN_FAILURES) {
        await s.store.clearPinFailures(anm.id);
        for (let i = 0; i < auth.MAX_PIN_FAILURES; i += 1) last = await wrong();
        rounds += 1;
    }
    await s.store.clearPinFailures(anm.id);
    const right = await s.relay.signIn({ userId: anm.id, pin: DEMO_PIN }, '10.0.0.9');
    check(`after ${auth.MAX_DAILY_PIN_FAILURES} wrong PINs in a day the account stays locked — even for the right PIN, after the 5 minutes`, !right.ok && right.status === 423 && /tomorrow|Super Admin/.test(right.ok ? '' : right.reason), JSON.stringify(right));

    const adminToken = await s.login(admin.id);
    const reset = await s.call('/api/users/publish', { token: adminToken, body: { user: { ...anm, pinHash: await hashPin('864209') } } });
    const reopened = await s.relay.signIn({ userId: anm.id, pin: '864209' }, '10.0.0.9');
    check('the Super Admin setting a new PIN opens it again', reset.status === 202 && reopened.ok, `${reset.status} ${JSON.stringify(reopened)}`);

    // One address walking the roster with one guess each.
    const walker = await serve({ trustProxy: true });
    const guess = (staffId: string, address: string) => walker.call('/api/auth/login', { body: { staffId, pin: '1111' }, headers: { 'X-Forwarded-For': `203.0.113.9, ${address}` } });
    let status = 0;
    for (let i = 0; i < auth.MAX_ADDRESS_FAILURES; i += 1) status = (await guess(`ANM-GUESS-${i}`, '198.51.100.7')).status;
    check(`${auth.MAX_ADDRESS_FAILURES} failed sign-ins from one address, each for a different Staff ID, are all refused as wrong`, status === 401, String(status));
    check('…and the next from that address is turned away, whoever it names (429)', (await guess(anm.staffId, '198.51.100.7')).status === 429);
    const elsewhere = await walker.call('/api/auth/login', { body: { userId: anm.id, pin: DEMO_PIN }, headers: { 'X-Forwarded-For': '198.51.100.8' } });
    check('…while staff at another address sign in as usual', elsewhere.status === 200, String(elsewhere.status));
    check('the address is the one the trusted proxy wrote last, not one the caller put in front', (await guess(anm.staffId, '198.51.100.7')).status === 429 && (await walker.call('/api/auth/login', { body: { userId: anm.id, pin: DEMO_PIN }, headers: { 'X-Forwarded-For': '198.51.100.7, 198.51.100.8' } })).status === 200);
    await walker.close();
    await s.close();

    const prod = await serve({ demoAccounts: false, bootstrapAdmin: { pin: '135790', staffId: 'DHQ-ROOT-7' } });
    const byStaff = (staffId: string) => prod.call('/api/auth/login', { body: { staffId, pin: '135790', build: 'production' } });
    check('the first Super Admin\'s Staff ID is the deployment\'s own…', (await byStaff('DHQ-ROOT-7')).status === 200);
    check('…and the published default ADMIN-01 is then not an account', (await byStaff('ADMIN-01')).status === 401);
    await prod.close();
}

// ── 5. ORIGINS ───────────────────────────────────────────────────────────────
console.log('\n5. ORIGINS');
{
    const production = originPolicyFromEnv({}, true);
    check('evaluation, unset: any origin', originPolicyFromEnv({}, false).any === true);
    check('production, unset: another website is not answered', !originAllowed(production, 'https://evil.example', 'relay.district.in'));
    check('…the app served from the relay\'s own host is', originAllowed(production, 'https://relay.district.in:8443', 'relay.district.in:3001'));
    check('…the installed app\'s shell is', originAllowed(production, 'capacitor://localhost', 'relay.district.in') && originAllowed(production, 'https://localhost', 'relay.district.in'));
    check('…and a request with no Origin (not a browser) is judged on its token', originAllowed(production, undefined, 'relay.district.in'));
    const named = originPolicyFromEnv({ NALAMMESH_ALLOWED_ORIGINS: 'https://app.district.in, https://nalam.example/' }, true);
    check('named origins: those and no others', originAllowed(named, 'https://app.district.in', 'x') && originAllowed(named, 'https://NALAM.example', 'x') && !originAllowed(named, 'https://localhost', 'x'));

    const s = await serve({ origins: production });
    const evil = await s.call('/health', { headers: { Origin: 'https://evil.example' } });
    check('over HTTP: a foreign origin gets 403 and no CORS header', evil.status === 403 && evil.headers.get('access-control-allow-origin') === null, `${evil.status}`);
    const preflight = await s.call('/api/auth/login', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    check('…its preflight too', preflight.status === 403);
    const own = await s.call('/health', { headers: { Origin: 'http://127.0.0.1:3000' } });
    check('the relay\'s own host is answered with its origin echoed, not "*"', own.status === 200 && own.headers.get('access-control-allow-origin') === 'http://127.0.0.1:3000' && (own.headers.get('vary') ?? '').includes('Origin'));
    check('/health says what the policy is', own.body?.origins === 'own host and the installed app' && own.body?.limits?.patients === 5000 && own.body?.tokens === 'HS256 shared secret');
    await s.close();
}

// ── 6. BROADCASTS and 7. TLS: the real relay process ─────────────────────────
const dir = mkdtempSync(join(tmpdir(), 'nalammesh-hardening-'));
const startRelay = (env: Record<string, string>) => {
    const port = 4950 + Math.floor(Math.random() * 900);
    const child = spawn('node_modules/.bin/tsx', ['server/mesh-server.ts'], {
        env: { ...process.env, PORT: String(port), NALAMMESH_AUTH_SECRET: SECRET, UPSTASH_REDIS_REST_URL: '', KV_REST_API_URL: '', NALAMMESH_DEPLOYMENT_MODE: '', NALAMMESH_TLS_CERT_FILE: '', NALAMMESH_TLS_KEY_FILE: '', NALAMMESH_PLAIN_HTTP: '', NALAMMESH_ALLOWED_ORIGINS: '', NALAMMESH_AUTH_PRIVATE_KEY: '', NALAMMESH_AUTH_PRIVATE_KEY_FILE: '', ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)));
    return { port, child, exited, output: () => output };
};
const waitFor = async (probe: () => Promise<boolean>, ms = 20_000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        if (await probe().catch(() => false)) return true;
        await new Promise(resolve => setTimeout(resolve, 150));
    }
    return false;
};
const children: Array<ReturnType<typeof startRelay>> = [];
const sockets: Socket[] = [];

try {
    console.log('\n6. BROADCASTS');
    {
        const r = startRelay({});
        children.push(r);
        const base = `http://127.0.0.1:${r.port}`;
        check('the relay starts', await waitFor(async () => (await fetch(`${base}/health`)).ok), r.output());
        const post = async (path: string, body: unknown, token?: string) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
        const login = async (userId: string) => (await (await post('/api/auth/login', { userId, pin: DEMO_PIN })).json()).token as string;
        const manager = SEED_USERS.find(u => can(u.role, 'capacity:manage') && u.facilityId)!;
        const managerToken = await login(manager.id);
        const anmToken = await login(anm.id);
        const open = (token?: string) => new Promise<Socket>(resolve => {
            const socket = connect(base, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true });
            sockets.push(socket);
            socket.on('connect', () => resolve(socket));
        });
        const stranger = await open();
        const colleague = await open(anmToken);
        const sender = await open(managerToken);
        const heard = { stranger: [] as string[], colleague: [] as string[] };
        for (const event of ['resources:update', 'ticket:update']) {
            stranger.on(event, () => heard.stranger.push(event));
            colleague.on(event, () => heard.colleague.push(event));
        }
        await new Promise(resolve => setTimeout(resolve, 400)); // identities settle
        const resources = SEED_RESOURCES.find(x => x.facilityId === manager.facilityId)!;
        const viaHttp = await post('/api/resources/publish', { resources }, managerToken);
        const ticket = { id: 'T-HARDENING-1', facilityId: manager.facilityId, title: 'Oxygen concentrator', status: 'OPEN', createdAt: now() };
        const ack = await new Promise<{ ok: boolean; reason?: string }>(resolve => sender.emit('ticket:publish', { ticket }, resolve));
        await new Promise(resolve => setTimeout(resolve, 500));
        check('the bed manager\'s changes are accepted (HTTP and socket)', viaHttp.status === 202 && ack.ok, `${viaHttp.status} ${JSON.stringify(ack)}`);
        check('a signed-in socket hears both', heard.colleague.includes('resources:update') && heard.colleague.includes('ticket:update'), JSON.stringify(heard.colleague));
        check('a socket that never signed in hears neither', heard.stranger.length === 0, JSON.stringify(heard.stranger));

        const picky = startRelay({ NALAMMESH_ALLOWED_ORIGINS: 'https://app.district.in' });
        children.push(picky);
        const pickyBase = `http://127.0.0.1:${picky.port}`;
        await waitFor(async () => (await fetch(`${pickyBase}/health`)).ok);
        const tryConnect = (origin: string) => new Promise<boolean>(resolve => {
            const socket = connect(pickyBase, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { Origin: origin } });
            sockets.push(socket);
            socket.on('connect', () => resolve(true));
            socket.on('connect_error', () => resolve(false));
            setTimeout(() => resolve(false), 4000);
        });
        check('a websocket from a named origin connects', await tryConnect('https://app.district.in'));
        check('a websocket from any other website is refused at the handshake', !(await tryConnect('https://evil.example')));
    }

    console.log('\n7. TLS');
    {
        check('evaluation: plain HTTP is allowed', tlsFromEnv({}, false).problem === null);
        check('production: plain HTTP is a start-up problem', /TLS_CERT_FILE/.test(tlsFromEnv({}, true).problem ?? ''));
        check('production: …unless a TLS proxy in front is stated', tlsFromEnv({ NALAMMESH_PLAIN_HTTP: 'behind-tls-proxy' }, true).problem === null && tlsFromEnv({ NALAMMESH_PLAIN_HTTP: 'yes' }, true).problem !== null);
        check('a certificate without its key is a problem', tlsFromEnv({ NALAMMESH_TLS_CERT_FILE: '/x/cert.pem' }, false).problem !== null);

        const production = { NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790', NALAMMESH_VAULT_ESCROW_SECRET: 'recovery-secret-' + 'r'.repeat(24), NALAMMESH_RELAY_STORE_FILE: join(dir, 'relay.json') };
        const plain = startRelay(production);
        children.push(plain);
        const code = await Promise.race([plain.exited, new Promise<'running'>(resolve => setTimeout(() => resolve('running'), 20_000))]);
        check('the real relay, in production with no certificate, refuses to start and says why', code === 1 && /NALAMMESH_TLS_CERT_FILE/.test(plain.output()), `${code} ${plain.output().slice(-200)}`);

        const cert = join(dir, 'cert.pem');
        const key = join(dir, 'key.pem');
        const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-keyout', key, '-out', cert], { stdio: 'ignore' });
        if (made.status !== 0) check('openssl is available to make a test certificate', false);
        else {
            const secure = startRelay({ ...production, NALAMMESH_TLS_CERT_FILE: cert, NALAMMESH_TLS_KEY_FILE: key });
            children.push(secure);
            const get = (protocol: 'https') => new Promise<{ status: number; body: string }>((resolve, reject) => {
                const req = httpsRequest({ host: '127.0.0.1', port: secure.port, path: '/health', rejectUnauthorized: false, protocol: `${protocol}:` }, res => {
                    let body = '';
                    res.on('data', d => { body += d; });
                    res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
                });
                req.on('error', reject);
                req.end();
            });
            const up = await waitFor(async () => (await get('https')).status === 200);
            check('with a certificate it serves HTTPS', up && JSON.parse((await get('https')).body).mode === 'production', secure.output().slice(-300));
            check('…and the same port does not answer plain HTTP', await fetch(`http://127.0.0.1:${secure.port}/health`).then(() => false, () => true));
        }
    }

    // ── 8. KEY PAIR ──────────────────────────────────────────────────────────
    console.log('\n8. KEY PAIR');
    {
        const { privateKey, publicKey } = generateKeyPairSync('ed25519');
        const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
        const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
        const pair = auth.resolveKeyPair({ NALAMMESH_AUTH_PRIVATE_KEY: privatePem.replace(/\n/g, '\\n') } as unknown as NodeJS.ProcessEnv)!;
        check('the relay reads an Ed25519 private key from its environment', pair?.algorithm === 'EdDSA' && auth.publicKeyPem(pair) === publicPem);
        let rsaRefused = false;
        try {
            auth.resolveKeyPair({ NALAMMESH_AUTH_PRIVATE_KEY: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() } as unknown as NodeJS.ProcessEnv);
        } catch { rsaRefused = true; }
        check('a key of another kind stops the relay rather than being half-used', rsaRefused);
        check('a key pair takes precedence over the shared secret', typeof auth.resolveAuthKey({ NALAMMESH_AUTH_PRIVATE_KEY: privatePem, NALAMMESH_AUTH_SECRET: SECRET } as unknown as NodeJS.ProcessEnv) === 'object');

        const claims = { sub: anm.id, role: anm.role, fac: anm.facilityId ?? null, name: anm.name };
        const signed = auth.signToken(claims, pair).token;
        const header = JSON.parse(Buffer.from(signed.split('.')[0], 'base64url').toString());
        check('tokens are signed EdDSA', header.alg === 'EdDSA' && auth.verifyToken(signed, pair)?.sub === anm.id);
        const hs = auth.signToken(claims, SECRET).token;
        check('a key-pair relay refuses an HS256 token', auth.verifyToken(hs, pair) === null);
        // The classic confusion: an HS256 token keyed with the PUBLIC key, which is not secret.
        const confused = auth.signToken({ ...claims, role: 'SUPER_ADMIN' }, publicPem).token;
        check('…including one "signed" with the public key as an HMAC secret', auth.verifyToken(confused, pair) === null);
        const [h, p, sig] = signed.split('.');
        const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), role: 'SUPER_ADMIN' })).toString('base64url');
        check('an edited EdDSA token is refused', auth.verifyToken(`${h}.${forgedPayload}.${sig}`, pair) === null);
        check('a shared-secret relay refuses an EdDSA token', auth.verifyToken(signed, SECRET) === null);

        check('session length is a setting, 15 minutes to 24 hours', auth.tokenTtlFromEnv({ NALAMMESH_TOKEN_TTL_MINUTES: '60' }) === 3600 && auth.tokenTtlFromEnv({ NALAMMESH_TOKEN_TTL_MINUTES: '1' }) === 900 && auth.tokenTtlFromEnv({ NALAMMESH_TOKEN_TTL_MINUTES: '99999' }) === 86400 && auth.tokenTtlFromEnv({}) === 12 * 3600);
        const s = await serve({ secret: pair, tokenTtlSeconds: 900 });
        const session = await s.call('/api/auth/login', { body: { userId: anm.id, pin: DEMO_PIN } });
        check('a relay with a key pair signs staff in, for the configured 15 minutes', session.status === 200 && Math.abs(session.body.expiresAt - (Date.now() + 900_000)) < 5000, JSON.stringify(session.body?.expiresAt));
        check('…and its own token is accepted back', (await s.call('/api/auth/me', { token: session.body.token })).status === 200);
        check('…while a shared-secret token is not', (await s.call('/api/auth/me', { token: hs })).status === 401);
        await s.close();

        // The district service, given only the public key.
        const expired = auth.signToken(claims, pair, Date.now() - 13 * 3600_000).token;
        const script = `
import json, os, sys
from app import access
key = access.auth_secret()
tokens = json.loads(sys.argv[1])
out = {name: (lambda who: None if who is None else [who.user_id, who.role, who.facility_id])(access.verify_token(token, key)) for name, token in tokens.items()}
out["key_is_text"] = isinstance(key, str)
print(json.dumps(out))
`;
        const run = (env: Record<string, string>) => JSON.parse(execFileSync('python3', ['-c', script, JSON.stringify({ signed, hs, confused, expired, edited: `${h}.${forgedPayload}.${sig}` })], { cwd: 'backend', env: { ...process.env, NALAMMESH_AUTH_SECRET: SECRET, NALAMMESH_AUTH_PUBLIC_KEY: '', NALAMMESH_AUTH_PUBLIC_KEY_FILE: '', ...env }, encoding: 'utf8' }).trim().split('\n').pop()!);
        const withKey = run({ NALAMMESH_AUTH_PUBLIC_KEY: publicPem.replace(/\n/g, '\\n') });
        check('the district service, holding only the public key, accepts the relay\'s EdDSA token', JSON.stringify(withKey.signed) === JSON.stringify([anm.id, anm.role, anm.facilityId]) && withKey.key_is_text === false, JSON.stringify(withKey));
        check('…refuses HS256 tokens, although the shared secret is also in its environment', withKey.hs === null && withKey.confused === null);
        check('…refuses an edited or expired one', withKey.edited === null && withKey.expired === null);
        const pubFile = join(dir, 'relay.pub');
        writeFileSync(pubFile, publicPem);
        check('…reads the key from a file as well', run({ NALAMMESH_AUTH_PUBLIC_KEY_FILE: pubFile }).signed !== null);
        const broken = run({ NALAMMESH_AUTH_PUBLIC_KEY: 'not a key' });
        check('a public key that cannot be read refuses everything — no quiet fall-back to the secret', broken.signed === null && broken.hs === null);
        const shared = run({});
        check('with no public key it verifies HS256 as before, and not EdDSA', shared.hs !== null && shared.signed === null && shared.key_is_text === true);

        const keyFile = join(dir, 'made.pem');
        const keygen = spawnSync('node', ['scripts/generate-auth-keys.mjs', keyFile], { encoding: 'utf8' });
        const again = spawnSync('node', ['scripts/generate-auth-keys.mjs', keyFile], { encoding: 'utf8' });
        check('npm run auth:keygen writes a usable key and never overwrites one', keygen.status === 0 && auth.resolveKeyPair({ NALAMMESH_AUTH_PRIVATE_KEY_FILE: keyFile } as unknown as NodeJS.ProcessEnv)?.algorithm === 'EdDSA' && again.status === 1, keygen.stderr + again.stderr);
    }

    // ── 9. STAYS UP ──────────────────────────────────────────────────────────
    console.log('\n9. STAYS UP');
    {
        // Every change a device sends over its live connection, each one the Super Admin may make.
        const edit = { user: { ...anm, name: 'Edited Name' } };
        const publishes: Record<string, unknown> = {
            'referral:publish': { referral: { id: 'REF-STAYS-UP', timeline: [] } },
            'resources:publish': { resources: SEED_RESOURCES[0] },
            'ticket:publish': { ticket: { id: 'T-STAYS-UP', facilityId: SEED_RESOURCES[0].facilityId, title: 'Oxygen concentrator', status: 'OPEN', createdAt: now() } },
            'user:publish': edit,
            'facility:publish': { facility: { id: SEED_RESOURCES[0].facilityId }, create: false },
        };
        const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

        // The real process: Node ends it on the first rejection nobody handles.
        const r = startRelay({});
        children.push(r);
        const base = `http://127.0.0.1:${r.port}`;
        await waitFor(async () => (await fetch(`${base}/health`)).ok);
        const stranger = await new Promise<Socket>(resolve => {
            const socket = connect(base, { transports: ['websocket'], forceNew: true });
            sockets.push(socket);
            socket.on('connect', () => resolve(socket));
        });
        for (const event of Object.keys(publishes)) stranger.emit(event, {}, 1); // a number where the reply function belongs
        await pause(1000);
        check('malformed messages from a signed-out device do not end the relay', r.child.exitCode === null && (await fetch(`${base}/health`).then(res => res.ok, () => false)), `exit ${r.child.exitCode}: ${r.output().trim().split('\n').slice(-3).join(' | ')}`);

        // The same relay in this process, on a store that can go away: a full disk, or Redis out of reach.
        const unhandled: string[] = [];
        const note = (error: unknown) => { unhandled.push(String(error)); };
        process.on('unhandledRejection', note);
        let down = false;
        const store = new Proxy(new MemoryStore(), {
            get(target, name) {
                const value = Reflect.get(target, name);
                return typeof value !== 'function' ? value : (...args: unknown[]) => (down ? Promise.reject(new Error('the store is out of reach')) : value.apply(target, args));
            },
        });
        const io = new SocketServer();
        const relay = createRelay({ store, secret: SECRET, io });
        const server = createServer(relay.app);
        io.attach(server);
        relay.attachSockets(io);
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const here = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const token = auth.signToken({ sub: admin.id, role: admin.role, fac: null, name: admin.name }, SECRET).token;
        const device = () => new Promise<Socket>(resolve => {
            const socket = connect(here, { auth: { token }, transports: ['websocket'], forceNew: true });
            sockets.push(socket);
            socket.on('connect', () => resolve(socket));
        });
        const ask = (socket: Socket, event: string, body: unknown) => new Promise<{ ok: boolean; retry?: boolean; reason?: string } | null>(resolve => {
            socket.timeout(1500).emit(event, body, (error: Error | null, reply: { ok: boolean }) => resolve(error ? null : reply));
        });

        const early = await device();
        await pause(200);
        down = true;
        for (const [event, body] of Object.entries(publishes)) {
            const reply = await ask(early, event, body);
            check(`${event} while the store is out of reach is answered "try again"`, reply?.ok === false && reply.retry === true, JSON.stringify(reply));
        }
        const late = await device(); // its session cannot be looked up now
        await pause(300);
        check('a device that connects meanwhile does not end the relay', unhandled.length === 0, unhandled.join(' | '));
        down = false;
        const reply = await ask(late, 'user:publish', edit);
        check('…and is answered once the store is back, without connecting again', reply?.ok === true && (await store.getUser(anm.id))?.name === 'Edited Name', JSON.stringify(reply));
        process.off('unhandledRejection', note);
        io.close();
    }
} finally {
    sockets.forEach(s => s.close());
    children.forEach(c => c.child.kill());
}

if (failures > 0) {
    console.log(`\n${failures} relay hardening check(s) FAILED.`);
    process.exit(1);
}
console.log('\nAll relay hardening checks passed.');
process.exit(0);
