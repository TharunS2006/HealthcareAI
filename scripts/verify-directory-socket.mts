/**
 * Staff directory edits over the websocket — `npx tsx scripts/verify-directory-socket.mts`
 *
 * The app sends a Super Admin's edit over the tab's websocket when it is up,
 * which is the default transport. scripts/verify-directory-publish.mts checks
 * the HTTP path; this one runs the real relay (server/relay/app.ts) in-process
 * with socket.io and the real client transport (lib/referrals/transport.ts):
 *
 *   1. SESSION    a socket whose session the relay does not accept is told to
 *                 sign in (the ack carries signIn, as HTTP 401), so the admin
 *                 reads "sign in to the network", not a role refusal, and the
 *                 token is dropped
 *   2. ACKED      a good session's edit is saved
 *   3. NO ANSWER  a relay that takes the edit but does not answer in time:
 *                 "not confirmed", never "cannot be reached"
 */

import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import type { StaffUser } from '../lib/auth/users';

const print = console.log.bind(console);
let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) print(` PASS ${label}`);
    else {
        failures += 1;
        print(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
for (const level of ['info', 'warn', 'error', 'log'] as const) console[level] = () => {};

class MemoryStorage {
    private data = new Map<string, string>();
    getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null; }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
    removeItem(key: string) { this.data.delete(key); }
    clear() { this.data.clear(); }
    key(i: number) { return Array.from(this.data.keys())[i] ?? null; }
    get length() { return this.data.size; }
}
Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });

const SECRET = 'verify-directory-socket-' + 's'.repeat(24);
const { createRelay } = await import('../server/relay/app');
const { MemoryStore } = await import('../server/relay/store');
const { signToken } = await import('../server/relay/auth');
const { Server: SocketServer } = await import('socket.io');

// A store that can be told to stall, as a relay whose disk is busy does: the
// edit is taken, the answer does not come back in time.
class StallingStore extends MemoryStore {
    stall = false;
    override async putUser(user: StaffUser) {
        if (this.stall) await new Promise(resolve => setTimeout(resolve, 8000));
        return super.putUser(user);
    }
}
const store = new StallingStore();
const io = new SocketServer();
const relay = createRelay({ store, secret: SECRET, io });
const server = createServer(relay.app);
io.attach(server);
relay.attachSockets(io);
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
process.env.NEXT_PUBLIC_MESH_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
delete process.env.NEXT_PUBLIC_MESH_TRANSPORT; // websockets, the default

const { useDirectoryStore } = await import('../stores/directoryStore');
const { useAuthStore } = await import('../stores/authStore');
const { wireOf } = await import('../lib/referrals/transport');
const { getSocket } = await import('../lib/socket');
const { saveUser } = await import('../lib/db');
const { SEED_USERS } = await import('../lib/auth/users');

const admin = SEED_USERS.find(u => u.role === 'SUPER_ADMIN')!;
const anm = SEED_USERS.find(u => u.id === 'u-anm-kothi')!;
for (const u of SEED_USERS) await saveUser(u);
await useDirectoryStore.getState().load();

const signInAdmin = (token: string) => useAuthStore.getState().login({
    userId: admin.id, name: admin.name, role: admin.role, staffId: admin.staffId,
    facilityId: null, facilityName: 'District', facilityType: null,
    token, tokenExpiresAt: Date.now() + 3_600_000,
});
const goodToken = signToken({ sub: admin.id, role: admin.role, fac: null, name: admin.name }, SECRET).token;
const foreignToken = signToken({ sub: admin.id, role: admin.role, fac: null, name: admin.name }, 'another-relay-secret-' + 'x'.repeat(24)).token;
const socket = getSocket();
/** (Re)connect the tab's socket, so the relay identifies it by the session's token now. */
async function reconnect() {
    if (socket.connected) socket.disconnect();
    await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('the socket did not connect')), 5000);
        socket.once('connect', () => { clearTimeout(timer); resolve(); });
        socket.connect();
    });
    await new Promise(resolve => setTimeout(resolve, 150)); // identity is settled after connect
}
const actor = () => wireOf(useAuthStore.getState().session)!;

print('\n1. SESSION');
signInAdmin(foreignToken);
await reconnect();
let result = await useDirectoryStore.getState().upsert({ ...anm, active: false }, actor());
check('a socket whose session the relay does not accept → "sign in to the network", not a role refusal',
    !result.ok && result.kind === 'NEEDS_SIGN_IN', JSON.stringify(result));
check('…the token is dropped, so the app asks for the PIN', !useAuthStore.getState().session?.token);
check('…and nothing was stored on the relay', (await store.getUser(anm.id)) === undefined);

print('\n2. ACKED');
signInAdmin(goodToken);
await reconnect();
result = await useDirectoryStore.getState().upsert({ ...anm, active: false }, actor());
check('a good session\'s edit over the socket is saved', result.ok, JSON.stringify(result));
check('…on the relay', (await store.getUser(anm.id))?.active === false);

print('\n3. NO ANSWER');
store.stall = true;
const started = Date.now();
result = await useDirectoryStore.getState().upsert({ ...anm, active: true }, actor());
check('the relay takes the edit but answers too late → "not confirmed" (NO_ANSWER), not "cannot be reached"',
    !result.ok && result.kind === 'NO_ANSWER' && Date.now() - started >= 4500, JSON.stringify(result));
check('…the session is kept: the relay was reached', useAuthStore.getState().session?.token === goodToken);
await new Promise(resolve => setTimeout(resolve, 3500));
check('…and the relay did take it in the end, which is why the message may not say "not saved"', (await store.getUser(anm.id))?.active === true);

socket.disconnect();
io.close();
server.close();
print('');
if (failures) print(`${failures} check(s) FAILED`);
else print('All checks passed — over the websocket, a directory edit is never reported as refused or unreachable when it was not.\n');
process.exit(failures ? 1 : 0);
