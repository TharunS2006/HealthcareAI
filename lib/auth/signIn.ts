/**
 * Staff sign-in: prove the PIN, get a token where the network allows.
 *
 *   relay reachable    the relay checks the PIN, counts failures, and returns
 *                      a signed token. Its "wrong PIN" and "locked" answers are
 *                      final — this device never falls back to checking the PIN
 *                      itself to get round them.
 *   relay unreachable  this device checks the PIN against the directory's hash,
 *                      with its own lockout. The session has no token: the app
 *                      works, and nothing reaches the network until the user
 *                      re-enters the PIN while connected (NetworkSignIn).
 *
 * @module lib/auth/signIn
 */

import { relayBaseUrl } from '@/lib/socket';
import { blockedAsMixedContent } from '@/lib/cloudEndpoint';
import { PIN_PATTERN, verifyPin } from './pin';
import { pinWords, relayRefusal } from './pinWords';
import type { StaffUser } from './users';
import { PRODUCTION } from '@/lib/config/mode';

/**
 * Which build is asking. A production relay refuses an evaluation build
 * (server/relay/app.ts): that build keeps every device's records key under a
 * public demonstration secret, and must never be used with real staff.
 */
const BUILD = PRODUCTION ? 'production' : 'evaluation';

export type SignInResult =
    | { ok: true; mode: 'NETWORK'; token: string; expiresAt: number }
    | { ok: true; mode: 'OFFLINE' }
    /**
     * `cannot-check`: no relay, and this device holds no PIN hash to check
     * against — the PIN was neither accepted nor refused. Every other failure
     * is a refusal.
     */
    | { ok: false; message: string; code?: 'cannot-check' };

const LOCAL_MAX_FAILURES = 5;
const LOCAL_LOCKOUT_MS = 5 * 60 * 1000;
const LOCAL_LOCKOUT_MAX_MS = 24 * 60 * 60 * 1000;
const failureKey = (userId: string) => `nalammesh-pin-failures:${userId}`;

/**
 * Wrong PINs on this device, offline. Five in a row lock the account here for
 * five minutes; every further wrong PIN after that doubles the wait, up to a
 * day, and the count is cleared only by a correct PIN — waiting out a lock no
 * longer buys five fresh guesses. This is a brake on guessing at the sign-in
 * screen. It cannot stop someone who copies the device's storage: that is what
 * the device's own screen lock and encryption are for.
 */
interface LocalFailures { count: number; until: number }

function localFailures(userId: string): LocalFailures {
    try {
        const f = JSON.parse(localStorage.getItem(failureKey(userId)) ?? 'null') as LocalFailures | null;
        return f && Number.isFinite(f.count) && Number.isFinite(f.until) ? f : { count: 0, until: 0 };
    } catch {
        return { count: 0, until: 0 };
    }
}

function lockedForMs(userId: string): number {
    return Math.max(0, localFailures(userId).until - Date.now());
}

function recordLocalFailure(userId: string): LocalFailures {
    const f = localFailures(userId);
    const count = f.count + 1;
    const over = count - LOCAL_MAX_FAILURES;
    const until = over < 0 ? 0 : Date.now() + Math.min(LOCAL_LOCKOUT_MAX_MS, LOCAL_LOCKOUT_MS * 2 ** Math.min(over, 12));
    const next = { count, until };
    try {
        localStorage.setItem(failureKey(userId), JSON.stringify(next));
    } catch {
        /* private mode: the relay's lockout still applies online */
    }
    return next;
}

function clearLocalFailures(userId: string): void {
    try {
        localStorage.removeItem(failureKey(userId));
    } catch {
        /* private mode */
    }
}

type RelayAnswer =
    | { kind: 'token'; token: string; expiresAt: number }
    | { kind: 'refused'; message: string }
    | { kind: 'unreachable' };

/** Ask the relay. Only a network failure, a timeout or a relay without sign-in counts as unreachable. */
export async function relaySignIn(userId: string, pin: string, timeoutMs = 6000): Promise<RelayAnswer> {
    const url = `${relayBaseUrl()}/api/auth/login`;
    if (blockedAsMixedContent(url)) return { kind: 'unreachable' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, pin, build: BUILD }),
            signal: controller.signal,
        });
        const body = (await response.json().catch(() => ({}))) as { token?: string; expiresAt?: number; error?: string };
        if (response.ok && body.token && body.expiresAt) return { kind: 'token', token: body.token, expiresAt: body.expiresAt };
        if (response.status === 503 || response.status >= 500 || response.status === 404) return { kind: 'unreachable' };
        return { kind: 'refused', message: relayRefusal(response.status, body.error) };
    } catch {
        return { kind: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

export async function signInStaff(user: StaffUser, pin: string): Promise<SignInResult> {
    if (!PIN_PATTERN.test(pin)) return { ok: false, message: pinWords.shape() };
    if (!user.active) return { ok: false, message: pinWords.inactive() };

    const answer = await relaySignIn(user.id, pin);
    if (answer.kind === 'token') {
        clearLocalFailures(user.id);
        return { ok: true, mode: 'NETWORK', token: answer.token, expiresAt: answer.expiresAt };
    }
    if (answer.kind === 'refused') return { ok: false, message: answer.message };
    return checkOnThisDevice(user, pin);
}

/** No relay: check the PIN against this device's copy of the user, with its own lockout. */
async function checkOnThisDevice(user: StaffUser, pin: string): Promise<SignInResult> {
    if (!user.active) return { ok: false, message: pinWords.inactive() };
    if (!user.pinHash) {
        return {
            ok: false,
            code: 'cannot-check',
            message: user.pinHashWithheld
                ? pinWords.postedElsewhere()
                : pinWords.noPin(),
        };
    }
    const locked = lockedForMs(user.id);
    if (locked > 0) return { ok: false, message: pinWords.tooMany(locked) };
    if (!(await verifyPin(pin, user.pinHash))) {
        const after = recordLocalFailure(user.id);
        return {
            ok: false,
            message: after.until > 0 ? pinWords.tooMany(after.until - Date.now()) : pinWords.wrong(LOCAL_MAX_FAILURES - after.count),
        };
    }
    clearLocalFailures(user.id);
    return { ok: true, mode: 'OFFLINE' };
}

/**
 * Unlock a session that locked for inactivity: the same proof as signing in,
 * for the user already signed in. The relay answers first when it can (and a
 * fresh token comes back with the unlock); its refusal is final. With no
 * relay, the device checks the PIN against its own copy of the user — and a
 * user whose PIN hash this device does not hold (a district officer, the Super
 * Admin, someone posted elsewhere) cannot unlock offline, only sign out. (Their
 * own copy of the records key, if they have one here, may still open the
 * records after a reload — never an idle lock: components/auth/SessionLock.tsx.)
 */
export async function unlockWithPin(userId: string, pin: string, deviceCopy: StaffUser | undefined): Promise<SignInResult> {
    if (!PIN_PATTERN.test(pin)) return { ok: false, message: pinWords.shape() };
    if (deviceCopy && !deviceCopy.active) return { ok: false, message: pinWords.inactive() };

    const answer = await relaySignIn(userId, pin);
    if (answer.kind === 'token') {
        clearLocalFailures(userId);
        return { ok: true, mode: 'NETWORK', token: answer.token, expiresAt: answer.expiresAt };
    }
    if (answer.kind === 'refused') return { ok: false, message: answer.message };
    if (!deviceCopy) {
        return {
            ok: false,
            code: 'cannot-check',
            message: pinWords.unknownHere(),
        };
    }
    return checkOnThisDevice(deviceCopy, pin);
}

type StaffIdAnswer =
    | { kind: 'token'; token: string; expiresAt: number; user: StaffUser }
    | { kind: 'refused'; message: string }
    | { kind: 'unreachable' };

/** Ask the relay by Staff ID — how a device that knows no one yet signs its user in. */
async function relayStaffIdSignIn(staffId: string, pin: string, timeoutMs = 6000): Promise<StaffIdAnswer> {
    const url = `${relayBaseUrl()}/api/auth/login`;
    if (blockedAsMixedContent(url)) return { kind: 'unreachable' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ staffId, pin, build: BUILD }),
            signal: controller.signal,
        });
        const body = (await response.json().catch(() => ({}))) as { token?: string; expiresAt?: number; user?: StaffUser; error?: string };
        if (response.ok && body.token && body.expiresAt && body.user) return { kind: 'token', token: body.token, expiresAt: body.expiresAt, user: body.user };
        if (response.status === 503 || response.status >= 500 || response.status === 404) return { kind: 'unreachable' };
        return { kind: 'refused', message: relayRefusal(response.status, body.error) };
    } catch {
        return { kind: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

export type StaffIdSignInResult =
    | { ok: true; user: StaffUser; mode: 'NETWORK'; token: string; expiresAt: number }
    | { ok: true; user: StaffUser; mode: 'OFFLINE' }
    | { ok: false; message: string };

/**
 * Sign in with a Staff ID and PIN. Online, the relay finds the account; with
 * no relay, only someone this device already knows (with their PIN hash) can
 * sign in, exactly as by name.
 */
export async function signInWithStaffId(staffId: string, pin: string, directory: readonly StaffUser[]): Promise<StaffIdSignInResult> {
    const id = staffId.trim().toUpperCase();
    if (!id) return { ok: false, message: pinWords.noStaffId() };
    if (!PIN_PATTERN.test(pin)) return { ok: false, message: pinWords.shape() };
    const answer = await relayStaffIdSignIn(id, pin);
    if (answer.kind === 'token') {
        // As by name: a correct PIN online ends this device's count of wrong ones.
        clearLocalFailures(answer.user.id);
        return { ok: true, user: answer.user, mode: 'NETWORK', token: answer.token, expiresAt: answer.expiresAt };
    }
    if (answer.kind === 'refused') return { ok: false, message: answer.message };
    const known = directory.find(u => u.staffId.trim().toUpperCase() === id);
    if (!known) return { ok: false, message: pinWords.newStaffId() };
    const local = await checkOnThisDevice(known, pin);
    return local.ok ? { ok: true, user: known, mode: 'OFFLINE' } : local;
}

