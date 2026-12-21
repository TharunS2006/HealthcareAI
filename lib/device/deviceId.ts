/**
 * This device's id: a random UUID made the first time it is asked for and kept
 * in localStorage, so it survives sign-outs and reloads but not "clear site
 * data" (which also clears the records it would vouch for).
 *
 * It names the device, never a person: the district service files a device's
 * check-ins under it (lib/sync/heartbeat.ts), and the encryption vault binds
 * its recovery copy of the key to it (lib/security/vault.ts).
 *
 * @module lib/device/deviceId
 */

const KEY = 'nalammesh-device-id';
const VALID = /^[A-Za-z0-9-]{8,64}$/;

let cached: string | null = null;

function randomId(): string {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    const bytes = new Uint8Array(16);
    c?.getRandomValues?.(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const SECRET_KEY = 'nalammesh-device-secret';
let cachedSecret: string | null = null;

/**
 * A random secret only this device holds, kept beside its id. The district
 * service files a device's check-ins under its id, and anyone signed in could
 * name another device's id (the devices panel shows them): the first check-in
 * registers this secret's hash, and a check-in without it is refused, so a
 * quiet phone cannot be made to look fine by someone else. A secret that
 * cannot be kept would come back as another one next time, under the same
 * stored id, and be refused: so the page then uses an id of its own as well.
 */
export function deviceSecret(): string {
    if (cachedSecret) return cachedSecret;
    const make = () => {
        const bytes = new Uint8Array(32);
        globalThis.crypto?.getRandomValues?.(bytes);
        return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    };
    try {
        const stored = localStorage.getItem(SECRET_KEY);
        if (stored && /^[0-9a-f]{64}$/.test(stored)) return (cachedSecret = stored);
        const made = make();
        localStorage.setItem(SECRET_KEY, made);
        return (cachedSecret = made);
    } catch {
        cached = randomId();
        return (cachedSecret = make());
    }
}

/**
 * The district service refused this device's id as another device's (it
 * named the id first, or this device lost its secret): forget both, so the
 * next check-in registers afresh rather than being shut out. The vault keeps
 * its own record of the id it was made under (lib/security/vault.ts).
 */
export function renewDeviceIdentity(): void {
    cached = null;
    cachedSecret = null;
    try {
        localStorage.removeItem(KEY);
        localStorage.removeItem(SECRET_KEY);
    } catch {
        /* the new ones live in memory, for this page */
    }
}

/** This device's id. Stable across calls; a new one only if storage is refused (private mode). */
export function deviceId(): string {
    if (cached) return cached;
    try {
        const stored = localStorage.getItem(KEY);
        if (stored && VALID.test(stored)) return (cached = stored);
        const made = randomId();
        localStorage.setItem(KEY, made);
        return (cached = made);
    } catch {
        return (cached = randomId());
    }
}
