/**
 * Staff PINs — hashed, never stored.
 *
 * A PIN is stored as `pbkdf2-sha256$<iterations>$<salt>$<hash>` (base64url),
 * computed with WebCrypto, so the browser, the mesh relay and the verify
 * scripts all check it the same way. Verification runs in two places:
 *
 *   the mesh relay  the authority: it checks the PIN, counts failures and
 *                   issues the signed session token the relay and the district
 *                   service accept (server/relay/auth.ts)
 *   this device     only when the relay cannot be reached, so a Sub Centre
 *                   with no signal can still work. That session carries no
 *                   token: nothing it does reaches the network until the user
 *                   re-enters their PIN while connected.
 *
 * Hashes travel with the staff directory (to the user's own facility's
 * devices) so offline sign-in works. A new PIN is 6 to 8 digits and may not be
 * a pattern (pinProblem); PINs set under the earlier 4–6 digit rule still sign
 * in until they are next changed. A numeric PIN behind PBKDF2 slows guessing
 * but does not stop a determined attacker who has copied a device's storage —
 * a million six-digit PINs can be tried offline. The online lockout and the
 * token are what the network relies on; a device needs its own screen lock.
 *
 * @module lib/auth/pin
 */

/** What may be typed at sign-in: every PIN ever valid. */
export const PIN_PATTERN = /^\d{4,8}$/;
/** What may be set from now on. */
export const NEW_PIN_PATTERN = /^\d{6,8}$/;
/** OWASP's 2023 figure for PBKDF2-HMAC-SHA256. Older hashes carry their own count and still verify. */
export const PIN_ITERATIONS = 600_000;
const ITERATIONS = PIN_ITERATIONS;

/**
 * Why this may not be set as a new PIN, or null when it may: the handful of
 * PINs an attacker tries first (one digit repeated, a run up or down the
 * keypad, a short block repeated) are refused. `say` picks the language
 * (sayNow on a device): the relay checks PINs with this too, in English.
 */
export function pinProblem(pin: string, say: (en: string, hi: string, mr: string) => string = en => en): string | null {
    if (!NEW_PIN_PATTERN.test(pin)) {
        return say('A new PIN must have 6 to 8 digits.', 'नया पिन 6 से 8 अंकों का होना चाहिए।', 'नवीन पिन 6 ते 8 अंकी असावा.');
    }
    if (/^(\d)\1+$/.test(pin)) {
        return say('The PIN cannot be one digit repeated.', 'पिन में एक ही अंक बार-बार नहीं हो सकता।', 'पिनमध्ये एकच अंक पुन्हा पुन्हा असू शकत नाही.');
    }
    const digits = [...pin].map(Number);
    const run = (step: number) => digits.every((d, i) => i === 0 || d === (digits[i - 1] + step + 10) % 10);
    if (run(1) || run(-1)) {
        return say('The PIN cannot be digits in order, such as 123456.', 'पिन क्रम से चलने वाले अंक नहीं हो सकते, जैसे 123456।', 'पिनमध्ये क्रमाने येणारे अंक असू शकत नाहीत, उदा. 123456.');
    }
    if (/^(\d{1,4})\1+$/.test(pin)) {
        return say('The PIN cannot be a repeated pattern, such as 121212.', 'पिन दोहराया गया क्रम नहीं हो सकता, जैसे 121212।', 'पिनमध्ये तोच क्रम पुन्हा असू शकत नाही, उदा. 121212.');
    }
    return null;
}
const PREFIX = 'pbkdf2-sha256';

function toB64url(bytes: Uint8Array): string {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Uint8Array {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    return Uint8Array.from(s, c => c.charCodeAt(0));
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
    const key = await globalThis.crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await globalThis.crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
        key,
        256
    );
    return new Uint8Array(bits);
}

/** Hash a PIN for storage. Throws if it is not digits; the caller applies pinProblem to a new PIN. */
export async function hashPin(pin: string, iterations = ITERATIONS): Promise<string> {
    if (!PIN_PATTERN.test(pin)) throw new Error('A PIN is 4 to 8 digits');
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return `${PREFIX}$${iterations}$${toB64url(salt)}$${toB64url(await derive(pin, salt, iterations))}`;
}

/** Does this PIN match the stored hash? False for a missing or malformed hash — never throws. */
export async function verifyPin(pin: string, stored: string | undefined | null): Promise<boolean> {
    if (!stored || !PIN_PATTERN.test(pin)) return false;
    const [prefix, iter, salt, hash] = stored.split('$');
    const iterations = Number(iter);
    if (prefix !== PREFIX || !Number.isInteger(iterations) || iterations < 1000 || !salt || !hash) return false;
    let expected: Uint8Array;
    let actual: Uint8Array;
    try {
        expected = fromB64url(hash);
        actual = await derive(pin, fromB64url(salt), iterations);
    } catch {
        return false;
    }
    if (expected.length !== actual.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
    return diff === 0;
}
