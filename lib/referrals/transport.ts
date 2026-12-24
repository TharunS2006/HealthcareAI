/**
 * How referral changes travel between the places a user can be.
 *
 *   another tab on this device   BroadcastChannel ('nalammesh-sync')
 *   another device on the mesh   Socket.IO through the relay — the primary path
 *   the relay over plain HTTP    polled every 10 s while the websocket is down
 *
 * Everything that arrives is handed to the stores, which merge it with what
 * the device already holds (lib/referrals/workflow mergeReferral). The
 * transport carries; it never decides which copy wins, and it never pretends
 * something was delivered: every publish reports ACKED, REFUSED (the relay's
 * role check said no) or UNAVAILABLE, and the caller shows the difference.
 *
 * Identity is the signed session token the relay issued at sign-in
 * (lib/auth/signIn.ts): `Authorization: Bearer` over HTTP, the socket's `auth`
 * on connecting. A session signed in offline has no token, so its changes stay
 * on the device (UNAVAILABLE) until the user re-enters their PIN online.
 */

import { getSocket, redialIfGaveUp, relayBaseUrl, relayUsesSockets, reportRelayReachable } from '@/lib/socket';
import { onVaultChange } from '@/lib/security/vault';
import { REFERRAL_SYNC_KEY } from '@/lib/sync/syncPoints';
import { useAuthStore, type StaffSession } from '@/stores/authStore';
import { blockedAsMixedContent } from '@/lib/cloudEndpoint';
import { REFERRAL_TIMING } from './config';
import type { ReferralRecord } from '@/types/patient';
import type { NotificationRecord } from '@/types/referral';
import type { FacilityResources, MaintenanceTicket } from '@/types/resources';
import type { StaffUser } from '@/lib/auth/users';
import type { Facility } from '@/types/facility';

export type SyncMessage =
    | { kind: 'referral'; referral: ReferralRecord; notifications: NotificationRecord[] }
    | { kind: 'resources'; resources: FacilityResources }
    | { kind: 'ticket'; ticket: MaintenanceTicket }
    | { kind: 'user'; user: StaffUser }
    | { kind: 'facility'; facility: Facility }
    | { kind: 'reset' };

export type RelayOutcome =
    /** `reply`: what the relay answered with, e.g. the facility entry as it stored it. */
    | { status: 'ACKED'; reply?: Record<string, unknown> }
    | { status: 'REFUSED'; reason: string }
    /** The change includes another user's that has not reached the relay yet — retry shortly. */
    | { status: 'DEFERRED'; reason: string }
    /**
     * Not taken. `noAnswer`: the change went out but no answer came in time,
     * so the relay may have taken it after all.
     */
    | { status: 'UNAVAILABLE'; noAnswer?: true };

/**
 * The answers with which the relay says no (server/relay/app.ts): a bad
 * request, or a role that may not do this. 401 is different — the session's
 * token is missing or no longer accepted — and is handled as "not sent yet"
 * while the user signs in again. Any other failure — a 404 from whatever else
 * is listening on the relay's port, a 5xx — means the relay never took the
 * change, which is UNAVAILABLE, not a refusal.
 */
export const RELAY_REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 403]);

/** Who is acting, and the token that proves it. */
export interface WireActor {
    userId: string;
    name: string;
    role: string;
    facilityId: string | null;
    token?: string | null;
}

/** The actor for a session — the tab's own, or a simulation pane's. */
export function wireOf(s: StaffSession | null): WireActor | null {
    return s ? { userId: s.userId, name: s.name, role: s.role, facilityId: s.facilityId, token: s.token ?? null } : null;
}

const CHANNEL_NAME = 'nalammesh-sync';
/** How often a signed-out device asks for the facility list (signed in, every catch-up carries it). */
const FACILITY_REFRESH_MS = 5 * 60_000;
const LAST_SEEN_KEY = REFERRAL_SYNC_KEY;

/**
 * A subscriber may return whether the message is now stored on this device:
 * `false`, or a throw, means it is not. Returning nothing counts as stored.
 */
export type SyncHandler = (message: SyncMessage) => void | boolean | Promise<void | boolean>;

let channel: BroadcastChannel | null = null;
const handlers = new Set<SyncHandler>();


/**
 * Hand a message to every subscriber. Each is called at once, as before; the
 * promise resolves true once every one has stored it, and false if any could
 * not — or if nobody is listening, since then nothing stored it either.
 */
async function dispatch(message: SyncMessage): Promise<boolean> {
    if (handlers.size === 0) return false;
    const stored = await Promise.all([...handlers].map(async handler => {
        try {
            return (await handler(message)) !== false;
        } catch (error) {
            console.error('Sync handler failed:', error);
            return false;
        }
    }));
    return stored.every(Boolean);
}

function getChannel(): BroadcastChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    if (!channel) {
        channel = new BroadcastChannel(CHANNEL_NAME);
        channel.onmessage = (event: MessageEvent<SyncMessage>) => void dispatch(event.data);
    }
    return channel;
}

/** Subscribe to changes arriving from other tabs, other devices or the relay. */
export function onSyncMessage(handler: SyncHandler): () => void {
    handlers.add(handler);
    getChannel();
    return () => {
        handlers.delete(handler);
    };
}

function tabToken(): string | null {
    const s = useAuthStore.getState().session;
    return s?.token && (s.tokenExpiresAt ?? 0) > Date.now() ? s.token : null;
}

/** Headers proving who is asking — empty when the session has no token. */
export function identityHeaders(token: string | null = tabToken()): Record<string, string> {
    return token ? { Authorization: `Bearer ${token}` } : {};
}

/** The relay stopped accepting this tab's token: drop it so the user is asked for their PIN. */
function tokenRejected(token: string | null): void {
    const s = useAuthStore.getState().session;
    if (token && s?.token === token) useAuthStore.getState().dropToken();
}

/**
 * How far this device has caught up with the relay — per user. What one user
 * may see is not what another may (a DHO sees every facility's referrals, an
 * MO their own), so on a shared device one user's progress must not stand for
 * another's, and nobody's moves while signed out. Null when nobody is signed in.
 */
function lastSeenKey(): string | null {
    const userId = useAuthStore.getState().session?.userId;
    return userId ? `${LAST_SEEN_KEY}:${userId}` : null;
}

function readLastSeen(key: string | null = lastSeenKey()): number {
    if (!key) return 0;
    try {
        return Number(localStorage.getItem(key)) || 0;
    } catch {
        return 0;
    }
}

function writeLastSeen(key: string | null, value: number): void {
    if (!key) return;
    try {
        localStorage.setItem(key, String(value));
    } catch {
        /* private mode — the next catch-up simply asks for more */
    }
}

function socketOrNull() {
    try {
        return getSocket();
    } catch {
        return null;
    }
}

export function relayConnected(): boolean {
    return Boolean(socketOrNull()?.connected);
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
    // Fails the way fetch would, without the browser's console error each retry.
    if (blockedAsMixedContent(url)) throw new TypeError(`Blocked by the browser: ${url} is plain HTTP from an HTTPS page`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Send to the relay as `actor`: over the tab's websocket when the actor is the
 * tab's own user, otherwise (and when the socket is down) over HTTP with the
 * actor's own token. No token, nothing sent — the change waits on this device.
 */
async function toRelay(event: string, path: string, payload: object, actor: WireActor | null): Promise<RelayOutcome> {
    const own = tabToken();
    const token = actor ? (actor.token ?? null) : own;
    if (!token) return { status: 'UNAVAILABLE' };
    const socket = socketOrNull();
    if (socket?.connected && token === own) {
        return new Promise(resolve => {
            socket.timeout(5000).emit(event, payload, (err: Error | null, ack?: { ok: boolean; reason?: string; retry?: boolean; signIn?: boolean }) => {
                if (err) resolve({ status: 'UNAVAILABLE', noAnswer: true });
                else if (ack?.ok) resolve({ status: 'ACKED', reply: ack as Record<string, unknown> });
                // The socket's session is no longer accepted: as HTTP 401.
                else if (ack?.signIn) {
                    tokenRejected(token);
                    resolve({ status: 'UNAVAILABLE' });
                }
                else if (ack?.retry) resolve({ status: 'DEFERRED', reason: ack.reason ?? 'Waiting for another change to arrive' });
                else resolve({ status: 'REFUSED', reason: ack?.reason ?? 'Refused by the relay' });
            });
        });
    }
    try {
        const response = await fetchWithTimeout(
            `${relayBaseUrl()}${path}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...identityHeaders(token) },
                body: JSON.stringify(payload),
            },
            6000
        );
        const body = (await response.json().catch(() => ({}))) as { error?: string; retry?: boolean };
        if (response.ok) return { status: 'ACKED', reply: body as Record<string, unknown> };
        if (response.status === 401) {
            tokenRejected(token);
            return { status: 'UNAVAILABLE' };
        }
        if (response.status === 409 && body.retry) return { status: 'DEFERRED', reason: body.error ?? 'Waiting for another change to arrive' };
        if (RELAY_REFUSAL_STATUSES.has(response.status)) return { status: 'REFUSED', reason: body.error ?? `HTTP ${response.status}` };
        return { status: 'UNAVAILABLE' };
    } catch (error) {
        // Timed out waiting: the request went, the answer did not come.
        return (error as Error | null)?.name === 'AbortError' ? { status: 'UNAVAILABLE', noAnswer: true } : { status: 'UNAVAILABLE' };
    }
}

/**
 * Publish a referral and the notifications its latest change produced.
 * Other tabs always get it; the relay's answer is returned.
 */
export function publishReferral(
    referral: ReferralRecord,
    notifications: NotificationRecord[],
    actor: WireActor | null
): Promise<RelayOutcome> {
    getChannel()?.postMessage({ kind: 'referral', referral, notifications } satisfies SyncMessage);
    return toRelay('referral:publish', '/api/referrals/publish', { referral, notifications }, actor);
}

export function publishResources(resources: FacilityResources, actor: WireActor | null, reason: 'MANAGE' | 'OCCUPANCY'): Promise<RelayOutcome> {
    getChannel()?.postMessage({ kind: 'resources', resources } satisfies SyncMessage);
    return toRelay('resources:publish', '/api/resources/publish', { resources, reason }, actor);
}

export function publishTicket(ticket: MaintenanceTicket, actor: WireActor | null): Promise<RelayOutcome> {
    getChannel()?.postMessage({ kind: 'ticket', ticket } satisfies SyncMessage);
    return toRelay('ticket:publish', '/api/tickets/publish', { ticket }, actor);
}

/**
 * The relay owns the directory: other tabs hear of a change only once the
 * relay has accepted it, so a refused or unsent edit changes nothing on this
 * device (stores/directoryStore.ts).
 */
export async function publishUser(user: StaffUser, actor: WireActor | null): Promise<RelayOutcome> {
    const outcome = await toRelay('user:publish', '/api/users/publish', { user }, actor);
    if (outcome.status === 'ACKED') getChannel()?.postMessage({ kind: 'user', user } satisfies SyncMessage);
    return outcome;
}

/** What became of a Super Admin's change to a directory the relay owns (staff or facilities). */
export type DirectoryWrite =
    /** The relay accepted it. `storedHere` is false when this device's own copy could not be written — the next sync brings it. */
    | { ok: true; storedHere: boolean }
    /** Nothing changed anywhere. */
    | { ok: false; kind: 'UNREACHABLE' | 'NEEDS_SIGN_IN' }
    /**
     * Sent, but the relay did not answer in time: it may have taken the change.
     * Nothing changed on this device; the next catch-up shows which it was.
     */
    | { ok: false; kind: 'NO_ANSWER' }
    | { ok: false; kind: 'REFUSED'; reason: string };

/**
 * Why a directory change was not taken, from the relay's answer — null when it
 * was. One reading for the staff and the facility directory, so the Super
 * Admin's screen says the same thing for both.
 */
export function directoryNotTaken(outcome: RelayOutcome, actor: WireActor): Exclude<DirectoryWrite, { ok: true }> | null {
    if (outcome.status === 'ACKED') return null;
    if (outcome.status === 'REFUSED' || outcome.status === 'DEFERRED') return { ok: false, kind: 'REFUSED', reason: outcome.reason };
    // The relay answered 401 and the token was dropped: it was reached, the session was not accepted.
    const s = useAuthStore.getState().session;
    const tokenKept = s?.userId === actor.userId && Boolean(s.token) && (s.tokenExpiresAt ?? 0) > Date.now();
    if (!tokenKept) return { ok: false, kind: 'NEEDS_SIGN_IN' };
    return { ok: false, kind: outcome.noAnswer ? 'NO_ANSWER' : 'UNREACHABLE' };
}

/**
 * Add (`create`) or change a facility in the network's directory, which the
 * relay owns like the staff directory: other tabs hear of it only once the
 * relay has accepted it. `facility` is the entry as the relay stored it, with
 * its clock and the signed-in user as the stamp, once ACKED; the one sent before.
 */
export async function publishFacility(facility: Facility, create: boolean, actor: WireActor | null): Promise<{ outcome: RelayOutcome; facility: Facility }> {
    const outcome = await toRelay('facility:publish', '/api/facilities/publish', { facility, create }, actor);
    if (outcome.status !== 'ACKED') return { outcome, facility };
    const kept = outcome.reply?.facility as Facility | undefined;
    const stored = kept && kept.id === facility.id ? kept : facility;
    getChannel()?.postMessage({ kind: 'facility', facility: stored } satisfies SyncMessage);
    return { outcome, facility: stored };
}

/**
 * The demo data was reset on this device. Every store in this tab reloads, and
 * so does every other tab (they share this device's IndexedDB). Other devices
 * hear about it through the relay's existing data:reset broadcast.
 */
export function announceReset(): void {
    void dispatch({ kind: 'reset' });
    getChannel()?.postMessage({ kind: 'reset' } satisfies SyncMessage);
}

interface CatchUpBatch {
    referrals?: Array<{ referral: ReferralRecord; notifications: NotificationRecord[] }>;
    resources?: FacilityResources[];
    tickets?: MaintenanceTicket[];
    users?: StaffUser[];
    /** The whole facility directory, every time — also to a signed-out socket (it is public). */
    facilities?: Facility[];
    serverTime?: number;
}

/** Only things shaped like a facility entry are handed to the store. */
const facilityShaped = (f: unknown): f is Facility =>
    Boolean(f) && typeof (f as Facility).id === 'string' && typeof (f as Facility).type === 'string' && typeof (f as Facility).name === 'string';

/**
 * Apply what the relay sent; `cursor` is the key of the user who asked, read
 * when they asked. Resolves whether everything the point stands for is stored.
 *
 * The catch-up point moves only once every referral in the batch is stored on
 * this device. Moving it first lost referrals: a page closed or reloaded in the
 * moment between (a new phone's first sign-in, then straight to another screen)
 * left the point past a referral that was never saved, so the relay was never
 * asked for it again. Capacity, tickets and the staff and facility directories
 * come whole with every batch, so they do not hold the point back: the next one
 * mends a failed save. Exported for verify:referral-catchup and verify:sync-cursors.
 */
export async function applyBatch(batch: CatchUpBatch | undefined, cursor: string | null): Promise<boolean> {
    if (!batch) return false;
    const referrals = Promise.all((batch.referrals ?? []).map(r =>
        dispatch({ kind: 'referral', referral: r.referral, notifications: r.notifications ?? [] })));
    batch.resources?.forEach(resources => void dispatch({ kind: 'resources', resources }));
    batch.tickets?.forEach(ticket => void dispatch({ kind: 'ticket', ticket }));
    batch.users?.forEach(user => void dispatch({ kind: 'user', user }));
    if (Array.isArray(batch.facilities)) batch.facilities.filter(facilityShaped).forEach(facility => void dispatch({ kind: 'facility', facility }));
    const complete = (await referrals).every(Boolean);
    if (complete && typeof batch.serverTime === 'number') writeLastSeen(cursor, batch.serverTime);
    return complete;
}

/**
 * Start listening. Called once, by the app shell.
 *
 * `onReachable` runs whenever the relay is reached — on (re)connect, and on a
 * successful HTTP poll — so the referral store can push what it made while
 * the relay was away (referrals still CREATED, changes since last push).
 */
export function startTransport(onReachable: () => void): () => void {
    getChannel();
    const socket = socketOrNull();
    if (!socket) return () => undefined;

    const identify = () => {
        if (socket.connected) socket.emit('session:identify', { token: tabToken() });
    };
    const catchUp = () => {
        identify();
        const cursor = lastSeenKey();
        socket.timeout(8000).emit('referral:catchup', { since: readLastSeen(cursor) }, (err: Error | null, batch?: CatchUpBatch) => {
            if (!err) void applyBatch(batch, cursor);
        });
        onReachable();
    };

    const onReferral = (m: { referral: ReferralRecord; notifications?: NotificationRecord[] }) =>
        void dispatch({ kind: 'referral', referral: m.referral, notifications: m.notifications ?? [] });
    const onResources = (m: { resources: FacilityResources }) => void dispatch({ kind: 'resources', resources: m.resources });
    const onTicket = (m: { ticket: MaintenanceTicket }) => void dispatch({ kind: 'ticket', ticket: m.ticket });
    const onUser = (m: { user: StaffUser }) => void dispatch({ kind: 'user', user: m.user });
    const onFacility = (m: { facility?: unknown }) => { if (facilityShaped(m?.facility)) void dispatch({ kind: 'facility', facility: m.facility }); };

    socket.on('connect', catchUp);
    socket.on('referral:update', onReferral);
    socket.on('resources:update', onResources);
    socket.on('ticket:update', onTicket);
    socket.on('user:update', onUser);
    socket.on('facility:update', onFacility);
    if (socket.connected) catchUp();

    // What arrived while this device's records were locked could not be stored,
    // so the catch-up point did not move past it: ask again once they open.
    const unsubscribeVault = onVaultChange(state => {
        if (state !== 'unlocked' || !tabToken()) return;
        if (socket.connected) catchUp();
        else void poll();
    });

    // Re-identify whenever the tab's user changes, so the relay scopes what it
    // forwards to this socket to what this user may see.
    const unsubscribeSession = useAuthStore.subscribe((state, previous) => {
        if (state.session?.userId !== previous.session?.userId || state.session?.token !== previous.session?.token) {
            identify();
            if (state.session) catchUp();
            if (!socket.connected) void poll();
        }
    });

    // The websocket can be blocked where plain HTTP is not (some proxies, some
    // captive networks), and a hosted relay has none: poll while it is down.
    // With no token there is nothing to fetch, so the poll only checks the
    // relay is there — which is what offers the user a network sign-in.
    let polling = false;
    // Signed out, the poll fetches nothing else: the facility list is public, and
    // the sign-in screen and /facilities need the network's, not only this build's.
    let facilitiesAt = 0;
    const refreshFacilities = async () => {
        if (Date.now() - facilitiesAt < FACILITY_REFRESH_MS) return;
        facilitiesAt = Date.now();
        try {
            const response = await fetchWithTimeout(`${relayBaseUrl()}/api/facilities`, {}, 6000);
            if (!response.ok) return;
            const body = (await response.json()) as { facilities?: unknown };
            const list = Array.isArray(body.facilities) ? body.facilities.filter(facilityShaped) : [];
            await Promise.all(list.map(facility => dispatch({ kind: 'facility', facility })));
        } catch {
            facilitiesAt = 0; // not reached: the list this device holds stands, and the next poll asks again
        }
    };
    const poll = async () => {
        if (socket.connected || polling) return;
        polling = true;
        const token = tabToken();
        try {
            // socket.io gives up after a few failed attempts; when the relay is
            // back, dial again rather than stay standalone until a reload. Never
            // while socket.io is still dialling itself (lib/socket.ts).
            const redial = () => { if (relayUsesSockets()) redialIfGaveUp(); };
            if (!token) {
                const health = await fetchWithTimeout(`${relayBaseUrl()}/health`, {}, 4000);
                if (!relayUsesSockets()) reportRelayReachable(health.ok);
                if (health.ok) {
                    redial();
                    void refreshFacilities();
                }
                return;
            }
            const cursor = lastSeenKey();
            const response = await fetchWithTimeout(
                `${relayBaseUrl()}/api/referrals/since/${readLastSeen(cursor)}`,
                { headers: identityHeaders(token) },
                6000
            );
            if (!relayUsesSockets()) reportRelayReachable(response.ok || response.status === 401 || response.status === 403);
            if (response.status === 401) return tokenRejected(token);
            if (!response.ok) return;
            redial();
            // Not awaited: a store that never answers must not stop the polling.
            void applyBatch((await response.json()) as CatchUpBatch, cursor);
            onReachable();
        } catch {
            if (!relayUsesSockets()) reportRelayReachable(false);
        } finally {
            polling = false;
        }
    };
    void poll();
    const pollTimer = setInterval(() => void poll(), REFERRAL_TIMING.POLL_INTERVAL_MS);

    return () => {
        clearInterval(pollTimer);
        unsubscribeSession();
        unsubscribeVault();
        socket.off('connect', catchUp);
        socket.off('referral:update', onReferral);
        socket.off('resources:update', onResources);
        socket.off('ticket:update', onTicket);
        socket.off('user:update', onUser);
        socket.off('facility:update', onFacility);
    };
}
