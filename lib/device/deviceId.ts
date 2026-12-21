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
