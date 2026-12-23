/**
 * Session tokens for the mesh relay and the district service.
 *
 * The relay checks a staff member's PIN (lib/auth/pin.ts) and returns an HS256
 * JWT naming who they are: user id, role, posting. Every later request carries
 * it, and both the relay and the district service (backend/app/access.py)
 * verify it with the same secret — so a request's identity is proven, not
 * claimed, and nobody can act as a role they did not sign in as.
 *
 * The secret comes from NALAMMESH_AUTH_SECRET. On a developer machine with no
 * such variable, the relay and the district service share one generated into
 * `.nalammesh-dev-secret` at the repository root (git-ignored), so the local
 * demo needs no setup. A hosted relay must set the variable: an instance that
 * generated its own would issue tokens no other instance accepts.
 *
 * @module server/relay/auth
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { isStaffRole, type StaffRole } from '../../lib/auth/permissions';

export const TOKEN_TTL_SECONDS = 12 * 60 * 60;
/** Failed PINs allowed before an account is locked, and for how long. */
export const MAX_PIN_FAILURES = 5;
export const LOCKOUT_SECONDS = 5 * 60;
/**
 * Beyond the short lock: an account that keeps failing all day stays locked
 * until the day's window passes or the Super Admin sets a new PIN — five tries
 * every five minutes, forever, is 1,440 guesses a day against a 6-digit PIN.
 */
export const MAX_DAILY_PIN_FAILURES = 20;
export const DAILY_WINDOW_SECONDS = 24 * 60 * 60;
/** Wrong PINs from one network address, across every account, before it is told to wait. */
export const MAX_ADDRESS_FAILURES = 40;
export const ADDRESS_WINDOW_SECONDS = 5 * 60;

export interface SessionClaims {
    sub: string;
    role: StaffRole;
    fac: string | null;
    name: string;
    iat: number;
    exp: number;
}

const DEV_SECRET_FILE = path.resolve(__dirname, '../../.nalammesh-dev-secret');

/** The signing secret, or null when none is configured and none can be created. */
export function resolveAuthSecret(env: NodeJS.ProcessEnv = process.env, devFile = DEV_SECRET_FILE): string | null {
    const configured = env.NALAMMESH_AUTH_SECRET?.trim();
    if (configured) return configured.length >= 32 ? configured : null;
    if (env.VERCEL || env.NODE_ENV === 'production' || env.NALAMMESH_DEPLOYMENT_MODE?.trim().toLowerCase() === 'production') return null; // hosted: never invent a per-instance secret
    try {
        return fs.readFileSync(devFile, 'utf8').trim();
    } catch {
        const secret = crypto.randomBytes(32).toString('base64url');
        try {
            fs.writeFileSync(devFile, secret, { flag: 'wx', mode: 0o600 });
            return secret;
        } catch {
            // Another process created it first — read theirs.
            return fs.readFileSync(devFile, 'utf8').trim();
        }
    }
}

/**
 * A key pair instead of the shared secret: the relay signs with the private
 * key and everything else — the district service above all — verifies with
 * the public one, so a service that only reads tokens can no longer mint them.
 *
 *   NALAMMESH_AUTH_PRIVATE_KEY        an Ed25519 private key, PEM (PKCS#8);
 *                                     "\n" may stand for line breaks
 *   NALAMMESH_AUTH_PRIVATE_KEY_FILE   or a path to that PEM file
 *
 * `npm run auth:keygen` makes a pair. With neither set, tokens are HS256 under
 * NALAMMESH_AUTH_SECRET as before.
 */
export interface KeyPairAuth {
    algorithm: 'EdDSA';
    privateKey: crypto.KeyObject;
    publicKey: crypto.KeyObject;
}
/** What tokens are signed and verified with: the shared secret, or a key pair. */
export type AuthKey = string | KeyPairAuth;

/** The key pair named by the environment; null when none is configured. Throws on one that cannot be used. */
export function resolveKeyPair(env: NodeJS.ProcessEnv = process.env): KeyPairAuth | null {
    const file = env.NALAMMESH_AUTH_PRIVATE_KEY_FILE?.trim();
    const inline = env.NALAMMESH_AUTH_PRIVATE_KEY?.trim();
    if (!file && !inline) return null;
    let privateKey: crypto.KeyObject;
    try {
        privateKey = crypto.createPrivateKey(file ? fs.readFileSync(file, 'utf8') : (inline as string).replace(/\\n/g, '\n'));
    } catch (error) {
        throw new Error(`the token signing key (${file ? 'NALAMMESH_AUTH_PRIVATE_KEY_FILE' : 'NALAMMESH_AUTH_PRIVATE_KEY'}) cannot be read: ${(error as Error).message}`);
    }
    if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('the token signing key must be an Ed25519 private key (npm run auth:keygen)');
    return { algorithm: 'EdDSA', privateKey, publicKey: crypto.createPublicKey(privateKey) };
}

/** The key pair when one is configured, else the shared secret; null when neither can be had. */
export function resolveAuthKey(env: NodeJS.ProcessEnv = process.env, devFile = DEV_SECRET_FILE): AuthKey | null {
    return resolveKeyPair(env) ?? resolveAuthSecret(env, devFile);
}

/** The signing key's secret half as text: what the recovery pair is derived from when no separate secret is set (./escrow.ts). */
export function authKeyMaterial(key: AuthKey): string {
    return typeof key === 'string' ? key : key.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
}

/** The public half as PEM — what the district service is given (NALAMMESH_AUTH_PUBLIC_KEY). */
export function publicKeyPem(key: KeyPairAuth): string {
    return key.publicKey.export({ type: 'spki', format: 'pem' }).toString();
}

/**
 * How long a session lasts. NALAMMESH_TOKEN_TTL_MINUTES, 15 minutes to 24
 * hours; 12 hours when unset — a shift, since a worker with no signal cannot
 * sign in again until they are back in range.
 */
export function tokenTtlFromEnv(env: Record<string, string | undefined> = process.env): number {
    const minutes = Number(env.NALAMMESH_TOKEN_TTL_MINUTES);
    if (!Number.isFinite(minutes) || minutes <= 0) return TOKEN_TTL_SECONDS;
    return Math.round(Math.min(24 * 60, Math.max(15, minutes)) * 60);
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url');

export function signToken(claims: Omit<SessionClaims, 'iat' | 'exp'>, key: AuthKey, now = Date.now(), ttl = TOKEN_TTL_SECONDS): { token: string; expiresAt: number } {
    const iat = Math.floor(now / 1000);
    const body: SessionClaims = { ...claims, iat, exp: iat + ttl };
    const alg = typeof key === 'string' ? 'HS256' : key.algorithm;
    const unsigned = `${b64(JSON.stringify({ alg, typ: 'JWT' }))}.${b64(JSON.stringify(body))}`;
    const signature = typeof key === 'string'
        ? crypto.createHmac('sha256', key).update(unsigned).digest('base64url')
        : crypto.sign(null, Buffer.from(unsigned), key.privateKey).toString('base64url');
    return { token: `${unsigned}.${signature}`, expiresAt: body.exp * 1000 };
}

/**
 * The claims of a valid, unexpired token — null for anything else. Never throws.
 * A relay with a key pair accepts only tokens signed with it: an HS256 token is
 * refused there, so the public key can never be passed off as a shared secret.
 */
export function verifyToken(token: unknown, key: AuthKey, now = Date.now()): SessionClaims | null {
    if (typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    try {
        const head = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
        const given = Buffer.from(signature, 'base64url');
        if (typeof key === 'string') {
            if (head?.alg !== 'HS256') return null;
            const expected = crypto.createHmac('sha256', key).update(`${header}.${payload}`).digest();
            if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
        } else {
            if (head?.alg !== key.algorithm) return null;
            if (!crypto.verify(null, Buffer.from(`${header}.${payload}`), key.publicKey, given)) return null;
        }
        const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Partial<SessionClaims>;
        if (typeof c.sub !== 'string' || !isStaffRole(c.role) || typeof c.exp !== 'number' || typeof c.iat !== 'number') return null;
        if (c.exp * 1000 <= now) return null;
        return { sub: c.sub, role: c.role, fac: typeof c.fac === 'string' ? c.fac : null, name: String(c.name ?? ''), iat: c.iat, exp: c.exp };
    } catch {
        return null;
    }
}

/** The bearer token of an Authorization header value. */
export function bearer(header: string | undefined | null): string | null {
    const match = /^Bearer\s+(\S+)$/i.exec(header ?? '');
    return match ? match[1] : null;
}
