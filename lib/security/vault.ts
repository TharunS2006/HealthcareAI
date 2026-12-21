/**
 * On-device encryption of patient records — "the vault".
 *
 * WHAT IT PROTECTS
 * ----------------
 * A phone or a shared clinic PC that is lost, stolen, or opened by someone
 * else. Without this, anyone who can open the browser's storage (DevTools on a
 * shared PC, a backup of the phone, the profile folder copied off a disk) reads
 * every patient record in plain text. With it, the records in IndexedDB are
 * AES-GCM ciphertext, and the key that opens them is never written down: only
 * copies of it, each locked with one staff member's PIN.
 *
 * HOW
 * ---
 *   - One random 256-bit data key per device. It encrypts each record in the
 *     stores listed in lib/db.ts (patients, referrals, queue, appointments,
 *     diagnostics, notifications and the upload outbox), bound to its store and
 *     id so a record cannot be moved to another row unnoticed.
 *   - The data key lives in memory only, while someone is signed in. Signing
 *     out, closing the tab or reloading forgets it; the PIN brings it back.
 *   - For each staff member who has opened the records here and whose PIN hash
 *     this device may keep anyway (the one who set the vault up, and staff
 *     posted at the device's facility — the relay's own rule for PIN hashes,
 *     server/relay/app.ts userFor), a copy of the data key wrapped with a key
 *     derived from their PIN (PBKDF2-SHA256, 310,000 rounds, a salt of its
 *     own). A copy is as guessable as a PIN hash, so none is kept for anyone
 *     else: a district officer or a visitor from another facility opens the
 *     records online, through the relay's recovery copy. Kept in a separate
 *     database, `nalammesh-vault`, so the record database's upgrades never
 *     touch it.
 *   - One more copy, sealed to the mesh relay's escrow key (ECDH P-256 + HKDF +
 *     AES-GCM). Only the relay can open it, and only for a signed-in staff
 *     member of the device's facility or a district role (POST
 *     /api/vault/recover, logged). It is how a device whose staff have all
 *     forgotten or changed their PINs gets its records back instead of losing
 *     them: the outbox may hold records that never reached the district.
 *
 * HONEST LIMITS
 * -------------
 *   - A PIN is 4–6 digits. Someone who copies this device's storage and has a
 *     fast computer can try every PIN offline — the PIN hash the device keeps
 *     for offline sign-in (lib/auth/pin.ts) was already that weak point. What
 *     this changes is that the records are no longer readable by anyone who
 *     merely opens the storage. A hardware-backed key (the Android Keystore) is
 *     the step that closes the offline guess, and is not built here.
 *   - A staff member who has never opened the records on this device needs
 *     signal (the relay recovers the key) or a colleague who has, to open them.
 *   - The page that is open and unlocked can read everything — as it must, to
 *     show it. This is protection at rest, not against a compromised page.
 *   - Browsers without Web Crypto (an app served over plain HTTP on a LAN)
 *     cannot do this: the vault reports 'unsupported', records stay as they
 *     were, and the device's check-in says so (lib/sync/heartbeat.ts).
 *
 * STATES
 * ------
 *   pending      not yet read from storage — callers await initVault()
 *   unsupported  no Web Crypto or IndexedDB: records are stored as before
 *   none         no vault yet on this device (NEXT_PUBLIC_DEVICE_ENCRYPTION=off
 *                keeps it so); records are stored as before
 *   locked       a vault exists, the key is not in memory: reads and writes of
 *                the encrypted stores throw VaultLockedError
 *   unlocked     the key is in memory: records are sealed and opened as they go
 *
 * @module lib/security/vault
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { relayBaseUrl } from '@/lib/relayUrl';
import { blockedAsMixedContent } from '@/lib/cloudEndpoint';
import { deviceId } from '@/lib/device/deviceId';

export type VaultState = 'pending' | 'unsupported' | 'none' | 'locked' | 'unlocked';

/** Thrown by any read or write of an encrypted store while the vault is locked. */
export class VaultLockedError extends Error {
    constructor(message = "This device's records are locked — enter your PIN to open them") {
        super(message);
        this.name = 'VaultLockedError';
    }
}

/** PBKDF2 rounds for a new PIN wrap. Each wrap records its own, so this can be raised later. */
export const KDF_ITERATIONS = 310_000;
const VAULT_DB = 'nalammesh-vault';
const META_KEY = 'vault';
const ESCROW_INFO = 'nalammesh vault escrow v1';
const CHECK_TEXT = 'nalammesh vault check v1';
/** Marks a sealed row. A record never carries this field of its own. */
export const SEALED_MARK = '_nmv';

interface EscrowBlob {
    kid: string;
    /** The ephemeral ECDH public key, raw (uncompressed point), base64. */
    epk: string;
    iv: string;
    ct: string;
    /** Bound into the ciphertext: the relay opens it only for this facility's staff. */
    facilityId: string;
    deviceId: string;
    at: string;
}

interface VaultMeta {
    v: 1;
    /** Random; names this vault's data key, so a tab can tell it holds the right one. */
    keyId: string;
    createdAt: string;
    createdBy: string;
    facilityId: string | null;
    deviceId: string;
    /** The data key's check value: CHECK_TEXT sealed with it. Proves a recovered key is this vault's. */
    checkIv: string;
    check: string;
    escrow?: EscrowBlob;
}

interface UserWrap {
    userId: string;
    salt: string;
    iterations: number;
    iv: string;
    wrapped: string;
    createdAt: string;
}

interface VaultDB extends DBSchema {
    meta: { key: string; value: VaultMeta };
    wraps: { key: string; value: UserWrap };
}

export interface VaultUser {
    userId: string;
    facilityId: string | null;
}

export type VaultOpenResult =
    | { state: 'unlocked'; how: 'created' | 'unwrapped' | 'recovered' | 'already-open' }
    /** pin-changed: this user has a copy of the key, but it was made with a PIN they no longer use. */
    | { state: 'locked'; reason: 'not-enrolled' | 'pin-changed' }
    | { state: 'none' | 'unsupported' };

export type RecoverResult =
    | { ok: true }
    | { ok: false; reason: 'no-escrow' | 'offline' | 'unreachable' | 'refused' | 'rekeyed' | 'mismatch'; message: string };

// ── encoding ─────────────────────────────────────────────────────────────────

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: ArrayBuffer | Uint8Array): string {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let s = '';
    for (let i = 0; i < view.length; i += 0x8000) s += String.fromCharCode(...view.subarray(i, i + 0x8000));
    return btoa(s);
}

function unb64(text: string): Uint8Array<ArrayBuffer> {
    const s = atob(text);
    const out = new Uint8Array(new ArrayBuffer(s.length));
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
}

function random(length: number): Uint8Array<ArrayBuffer> {
    return crypto.getRandomValues(new Uint8Array(new ArrayBuffer(length)));
}

const utf8 = (text: string): Uint8Array<ArrayBuffer> => {
    const bytes = enc.encode(text);
    const out = new Uint8Array(new ArrayBuffer(bytes.length));
    out.set(bytes);
    return out;
};

/**
 * JSON that keeps Dates as Dates. IndexedDB stores a record by structured
 * clone, so a field the app wrote as a Date comes back as one; the sealed copy
 * must give back the same thing, not a string where code calls getTime().
 */
function encodeRecord(value: unknown): string {
    return JSON.stringify(value, function (this: Record<string, unknown>, key: string, v: unknown) {
        const raw = this[key];
        if (raw instanceof Date) return { $date: Number.isNaN(raw.getTime()) ? null : raw.toISOString() };
        return v;
    });
}

function decodeRecord(text: string): unknown {
    return JSON.parse(text, (_key, v: unknown) => {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
            const o = v as Record<string, unknown>;
            const keys = Object.keys(o);
            if (keys.length === 1 && keys[0] === '$date') return new Date(o.$date === null ? NaN : String(o.$date));
        }
        return v;
    });
}

const rowAad = (store: string, id: string) => utf8(`nalammesh:${store}:${id}`);
const wrapAad = (userId: string) => utf8(`nalammesh-vault-wrap:v1:${userId}`);
const escrowAad = (facilityId: string, device: string) => utf8(`${facilityId}|${device}`);

// ── configuration ────────────────────────────────────────────────────────────

/** NEXT_PUBLIC_DEVICE_ENCRYPTION=off stops new vaults being made. An existing one keeps working. */
export function encryptionEnabled(raw: string | undefined = process.env.NEXT_PUBLIC_DEVICE_ENCRYPTION): boolean {
    return (raw ?? '').trim().toLowerCase() !== 'off';
}

/**
 * The relay's escrow public key, pinned in the build (NEXT_PUBLIC_VAULT_ESCROW_KEY,
 * as the relay prints it at start). When set, only that key is ever used.
 */
function pinnedEscrowKey(raw: string | undefined = process.env.NEXT_PUBLIC_VAULT_ESCROW_KEY): string | null {
    const key = (raw ?? '').trim();
    return key || null;
}

/**
 * A recovery copy is only sent to a key fetched over a link nobody in between
 * can rewrite (HTTPS, or this machine), unless the build pins the key. On a
 * plain-HTTP LAN relay, someone on the LAN could hand out their own key.
 */
function escrowKeyTrustworthy(url: string): boolean {
    try {
        const u = new URL(url);
        return u.protocol === 'https:' || u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
    } catch {
        return false;
    }
}

function supported(): boolean {
    const secure = typeof isSecureContext === 'undefined' || isSecureContext;
    return typeof indexedDB !== 'undefined' && Boolean(globalThis.crypto?.subtle) && secure;
}

// ── state ────────────────────────────────────────────────────────────────────

let state: VaultState = 'pending';
let initPromise: Promise<void> | null = null;
let dbPromise: Promise<IDBPDatabase<VaultDB>> | null = null;
let meta: VaultMeta | null = null;
let enrolled = new Set<string>();
/** The data key. Memory only. */
let dataKey: CryptoKey | null = null;
/** Where each user who signed in on this tab is posted: decides whether a copy of the key may be kept for them. */
const postings = new Map<string, string | null>();
/** Someone whose PIN was proven while the vault stayed locked: given a copy of the key once it opens. */
let pending: { userId: string; salt: Uint8Array<ArrayBuffer>; kek: CryptoKey } | null = null;
let colleagueFailures = 0;
let colleagueLockedUntil = 0;
/** The last sign-in whose PIN was proven but could not open the vault: the lock screen offers the other ways. */
let needsHelp: { userId: string; reason: 'not-enrolled' | 'pin-changed' } | null = null;
let channel: BroadcastChannel | null = null;

type Listener = (state: VaultState) => void;
const listeners = new Set<Listener>();

function setState(next: VaultState): void {
    if (state === next) return;
    state = next;
    listeners.forEach(l => {
        try {
            l(next);
        } catch {
            /* a listener's failure is its own */
        }
    });
}

export function vaultState(): VaultState {
    return state;
}

/** Called on every change of state. Returns an unsubscribe function. */
export function onVaultChange(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** True when records written now are stored in plain text (no vault on this device, or none possible). */
export function storesPlaintext(): boolean {
    return state === 'none' || state === 'unsupported';
}

function vaultDb(): Promise<IDBPDatabase<VaultDB>> {
    dbPromise ??= openDB<VaultDB>(VAULT_DB, 1, {
        upgrade(db) {
            db.createObjectStore('meta');
            db.createObjectStore('wraps', { keyPath: 'userId' });
        },
        blocking(_current, _blocked, event) {
            (event.target as IDBDatabase).close();
            dbPromise = null;
        },
        terminated() {
            dbPromise = null;
        },
    }).catch(error => {
        dbPromise = null;
        throw error;
    });
    return dbPromise;
}

async function readStoredVault(): Promise<void> {
    const db = await vaultDb();
    const stored = (await db.get('meta', META_KEY)) ?? null;
    // A key held in memory that is not this vault's (another tab replaced it — it
    // should never happen) must not seal anything more.
    if (dataKey && stored && meta && stored.keyId !== meta.keyId) dataKey = null;
    meta = stored;
    enrolled = new Set((await db.getAllKeys('wraps')) as string[]);
}

function settle(): void {
    if (!supported()) setState('unsupported');
    else if (!meta) setState('none');
    else setState(dataKey ? 'unlocked' : 'locked');
}

function listenAcrossTabs(): void {
    if (channel || typeof BroadcastChannel === 'undefined') return;
    channel = new BroadcastChannel('nalammesh-vault');
    // Another tab made the vault, enrolled someone, or re-escrowed: read it again,
    // so this tab stops writing plain text the moment a vault exists.
    channel.onmessage = () => {
        void readStoredVault().then(settle).catch(() => undefined);
    };
}

function announce(): void {
    try {
        channel?.postMessage({ changed: Date.now() });
    } catch {
        /* the other tabs will read it on their next start */
    }
}

/**
 * Read this device's vault, once, and resolve to its state now (not the state
 * it had when first read: the vault may have been made or opened since).
 * Every record read and write awaits it, so nothing is written in plain text
 * by a page that has not yet looked. Throws (and tries again next time) if
 * the vault's storage cannot be read: writing in plain text over an encrypted
 * store would be worse than failing.
 */
export async function initVault(): Promise<VaultState> {
    initPromise ??= (async () => {
        if (!supported()) {
            setState('unsupported');
            return;
        }
        await readStoredVault();
        listenAcrossTabs();
        settle();
    })().catch(error => {
        initPromise = null;
        throw error;
    });
    await initPromise;
    return state;
}

// ── keys ─────────────────────────────────────────────────────────────────────

async function deriveKek(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
    const base = await crypto.subtle.importKey('raw', utf8(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
        base,
        { name: 'AES-GCM', length: 256 },
        false,
        ['wrapKey', 'unwrapKey'],
    );
}

async function wrapWith(userId: string, kek: CryptoKey, salt: Uint8Array<ArrayBuffer>, iterations: number, key: CryptoKey): Promise<UserWrap> {
    const iv = random(12);
    const wrapped = await crypto.subtle.wrapKey('raw', key, kek, { name: 'AES-GCM', iv, additionalData: wrapAad(userId) });
    return { userId, salt: b64(salt), iterations, iv: b64(iv), wrapped: b64(wrapped), createdAt: new Date().toISOString() };
}

async function unwrap(wrap: UserWrap, pin: string): Promise<CryptoKey | null> {
    try {
        const kek = await deriveKek(pin, unb64(wrap.salt), wrap.iterations);
        return await crypto.subtle.unwrapKey(
            'raw',
            unb64(wrap.wrapped),
            kek,
            { name: 'AES-GCM', iv: unb64(wrap.iv), additionalData: wrapAad(wrap.userId) },
            { name: 'AES-GCM', length: 256 },
            true,
            ['encrypt', 'decrypt'],
        );
    } catch {
        return null; // wrong PIN, or a copy made with an older one
    }
}

/** Is this the key that sealed this vault's records? */
async function isVaultKey(key: CryptoKey): Promise<boolean> {
    if (!meta) return false;
    try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(meta.checkIv) }, key, unb64(meta.check));
        return dec.decode(plain) === CHECK_TEXT;
    } catch {
        return false;
    }
}

async function saveWrap(wrap: UserWrap): Promise<void> {
    const db = await vaultDb();
    await db.put('wraps', wrap);
    enrolled.add(wrap.userId);
    announce();
}

async function getWrap(userId: string): Promise<UserWrap | undefined> {
    return (await vaultDb()).get('wraps', userId);
}

function adoptKey(key: CryptoKey): void {
    dataKey = key;
    colleagueFailures = 0;
    needsHelp = null;
    settle();
    void enrolPending();
}

/**
 * May this device keep a copy of the key for `user`? Only where it may keep
 * their PIN hash anyway: the one setting the vault up, and staff posted at the
 * facility the vault was set up for. A copy is an offline-guessable proof of a
 * PIN, like the hash — and a district officer's or another facility's
 * staff member's hash is deliberately never left on a device.
 */
export function mayKeepCopyFor(user: VaultUser): boolean {
    if (!meta) return true;
    if (user.userId === meta.createdBy) return true;
    return user.facilityId !== null && user.facilityId === meta.facilityId;
}

async function enrolPending(): Promise<void> {
    const who = pending;
    if (!who || !dataKey) return;
    pending = null;
    try {
        await saveWrap(await wrapWith(who.userId, who.kek, who.salt, KDF_ITERATIONS, dataKey));
    } catch (error) {
        console.warn('[vault] could not keep a copy of the key for the signed-in user:', error);
    }
}

/** Remember a proven PIN's key so this user gets a copy once the vault opens. */
async function holdForEnrolment(userId: string, pin: string): Promise<void> {
    const salt = random(16);
    pending = { userId, salt, kek: await deriveKek(pin, salt, KDF_ITERATIONS) };
}

/** Make sure `userId` can open the vault with `pin` from now on (a new user, or a changed PIN). */
async function ensureEnrolled(userId: string, pin: string): Promise<void> {
    if (!dataKey) return;
    if (!mayKeepCopyFor({ userId, facilityId: postings.get(userId) ?? null })) return;
    const wrap = await getWrap(userId);
    if (wrap && (await unwrap(wrap, pin))) return;
    const salt = random(16);
    await saveWrap(await wrapWith(userId, await deriveKek(pin, salt, KDF_ITERATIONS), salt, KDF_ITERATIONS, dataKey));
}

/**
 * Make this device's vault, if no tab has yet. The new key and its first copy
 * are made first; the vault is then written only if none exists, in one
 * transaction — two tabs signing in at once must not each make a key, or the
 * records one sealed could never be opened by the other's.
 */
async function createVault(user: VaultUser, pin: string): Promise<boolean> {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
    const salt = random(16);
    const wrap = await wrapWith(user.userId, await deriveKek(pin, salt, KDF_ITERATIONS), salt, KDF_ITERATIONS, key);
    const checkIv = random(12);
    const check = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: checkIv }, key, utf8(CHECK_TEXT));
    const made: VaultMeta = {
        v: 1,
        keyId: b64(random(12)),
        createdAt: new Date().toISOString(),
        createdBy: user.userId,
        facilityId: user.facilityId,
        deviceId: deviceId(),
        checkIv: b64(checkIv),
        check: b64(check),
    };
    const db = await vaultDb();
    const tx = db.transaction(['meta', 'wraps'], 'readwrite');
    if (await tx.objectStore('meta').get(META_KEY)) {
        await tx.done;
        return false;
    }
    // Copies left from a vault that was removed would open nothing; start clean.
    await tx.objectStore('wraps').clear();
    await tx.objectStore('meta').put(made, META_KEY);
    await tx.objectStore('wraps').put(wrap);
    await tx.done;
    meta = made;
    enrolled = new Set([user.userId]);
    dataKey = key;
    settle();
    announce();
    return true;
}

// ── signing in ───────────────────────────────────────────────────────────────

/**
 * After a staff member's PIN has been proven (lib/auth/signIn.ts), open this
 * device's records with it:
 *
 *   no vault yet        make one, with a copy of the key for this user
 *   already open        give this user a copy if they have none, or theirs
 *                       was made with an older PIN
 *   their copy opens it open it
 *   otherwise           ask the relay for the recovery copy (online, with a
 *                       token); failing that it stays locked, and this user
 *                       gets a copy as soon as a colleague opens it here
 */
export async function openVaultForUser(user: VaultUser, pin: string, token?: string | null): Promise<VaultOpenResult> {
    postings.set(user.userId, user.facilityId);
    const current = await initVault();
    if (current === 'unsupported') return { state: 'unsupported' };
    if (current === 'none') {
        if (!encryptionEnabled()) return { state: 'none' };
        if (await createVault(user, pin)) {
            void escrowIfDue();
            return { state: 'unlocked', how: 'created' };
        }
        await readStoredVault(); // another tab made it a moment ago
        settle();
    }
    if (dataKey) {
        await ensureEnrolled(user.userId, pin);
        void escrowIfDue();
        return { state: 'unlocked', how: 'already-open' };
    }
    const wrap = await getWrap(user.userId);
    if (wrap) {
        const key = await unwrap(wrap, pin);
        if (key && (await isVaultKey(key))) {
            adoptKey(key);
            void escrowIfDue();
            return { state: 'unlocked', how: 'unwrapped' };
        }
    }
    if (mayKeepCopyFor(user)) await holdForEnrolment(user.userId, pin);
    else pending = null;
    if (token) {
        const recovered = await recoverWithRelay(token);
        if (recovered.ok) return { state: 'unlocked', how: 'recovered' };
    }
    const reason = wrap ? 'pin-changed' : 'not-enrolled';
    needsHelp = { userId: user.userId, reason };
    return { state: 'locked', reason };
}

/**
 * Open the vault with this user's own copy of the key and nothing else: no
 * copy is made, nothing is remembered. A copy that opens is itself proof of
 * the PIN — how a user whose PIN this device cannot otherwise check (offline,
 * its hash not kept here) gets back in after a reload.
 */
export async function openVaultWithOwnCopy(userId: string, pin: string): Promise<boolean> {
    await initVault();
    if (dataKey) return true;
    const wrap = await getWrap(userId);
    if (!wrap) return false;
    const key = await unwrap(wrap, pin);
    if (!key || !(await isVaultKey(key))) return false;
    adoptKey(key);
    void escrowIfDue();
    return true;
}

/** Why `userId`'s proven PIN did not open the vault at their last sign-in, if it did not. */
export function vaultNeedsHelp(userId: string): 'not-enrolled' | 'pin-changed' | null {
    return needsHelp?.userId === userId && !dataKey ? needsHelp.reason : null;
}

/**
 * A colleague who has opened the records on this device opens them for the
 * signed-in user, with their own PIN. Five wrong PINs wait five minutes.
 */
export async function openVaultWithColleague(colleagueUserId: string, pin: string): Promise<{ ok: true } | { ok: false; message: string }> {
    await initVault();
    if (dataKey) return { ok: true };
    if (Date.now() < colleagueLockedUntil) return { ok: false, message: 'Too many wrong PINs — try again in a few minutes' };
    const wrap = await getWrap(colleagueUserId);
    if (!wrap) return { ok: false, message: 'That colleague has not opened the records on this device' };
    const key = await unwrap(wrap, pin);
    if (!key || !(await isVaultKey(key))) {
        colleagueFailures += 1;
        if (colleagueFailures >= 5) {
            colleagueLockedUntil = Date.now() + 5 * 60_000;
            colleagueFailures = 0;
            return { ok: false, message: 'Too many wrong PINs — try again in a few minutes' };
        }
        return { ok: false, message: `Wrong PIN — ${5 - colleagueFailures} attempt(s) left` };
    }
    adoptKey(key);
    void escrowIfDue();
    return { ok: true };
}

/** Forget the key: on sign-out. The records stay sealed until the next PIN. */
export function lockVault(): void {
    dataKey = null;
    pending = null;
    needsHelp = null;
    if (state === 'unlocked') settle();
}

/** Who has a copy of the key here (user ids), and whether the relay holds a recovery copy. */
export function vaultSummary(): { state: VaultState; enrolled: string[]; escrowed: boolean; createdAt: string | null } {
    return { state, enrolled: [...enrolled], escrowed: Boolean(meta?.escrow), createdAt: meta?.createdAt ?? null };
}

/** Is `userId` able to open this device's records with their own PIN? */
export function isEnrolled(userId: string): boolean {
    return enrolled.has(userId);
}

/**
 * Remove an account's copy of the key: when the account is deactivated, or
 * re-posted so this device may no longer keep its PIN hash. Its PIN then no
 * longer opens this device's records, even outside the app — unless it is the
 * only way left in (no other copy, no recovery copy), when removing it would
 * lock everyone out of records that may never have reached the district.
 */
export async function forgetVaultUser(userId: string): Promise<boolean> {
    try {
        await initVault();
        if (!meta || !enrolled.has(userId)) return false;
        const others = [...enrolled].filter(id => id !== userId).length;
        if (others === 0 && !meta.escrow) return false;
        await (await vaultDb()).delete('wraps', userId);
        enrolled.delete(userId);
        announce();
        return true;
    } catch {
        return false;
    }
}

// ── the relay's recovery copy ────────────────────────────────────────────────

interface EscrowKey {
    kid: string;
    publicKey: string;
}

async function fetchEscrowKey(): Promise<EscrowKey | null> {
    const url = `${relayBaseUrl()}/api/vault/escrow-key`;
    const pinned = pinnedEscrowKey();
    if (blockedAsMixedContent(url)) return null;
    if (!pinned && !escrowKeyTrustworthy(url)) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) return null;
        const body = (await response.json()) as Partial<EscrowKey>;
        if (typeof body.kid !== 'string' || typeof body.publicKey !== 'string') return null;
        if (pinned && body.publicKey !== pinned) {
            console.error('[vault] the relay offered an escrow key other than the one this build pins — no recovery copy made');
            return null;
        }
        return { kid: body.kid, publicKey: body.publicKey };
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

async function sealToEscrow(raw: Uint8Array<ArrayBuffer>, key: EscrowKey, facilityId: string, device: string): Promise<EscrowBlob> {
    const relayKey = await crypto.subtle.importKey('raw', unb64(key.publicKey), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const ephemeral = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: relayKey }, ephemeral.privateKey, 256);
    const epk = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
    const hkdf = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
    const aes = await crypto.subtle.deriveKey(
        { name: 'HKDF', hash: 'SHA-256', salt: epk, info: utf8(ESCROW_INFO) },
        hkdf,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt'],
    );
    const iv = random(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: escrowAad(facilityId, device) }, aes, raw);
    return { kid: key.kid, epk: b64(epk), iv: b64(iv), ct: b64(ct), facilityId, deviceId: device, at: new Date().toISOString() };
}

let escrowing: Promise<void> | null = null;

/**
 * Give the relay a recovery copy of the key, or a new one if the relay's key
 * changed. Online and unlocked only; quietly does nothing otherwise, and is
 * tried again on the next unlock and the next device check-in.
 */
export function escrowIfDue(): Promise<void> {
    escrowing ??= (async () => {
        if (!dataKey || !meta) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        const key = await fetchEscrowKey();
        if (!key || meta.escrow?.kid === key.kid) return;
        const raw = new Uint8Array(await crypto.subtle.exportKey('raw', dataKey));
        const blob = await sealToEscrow(raw, key, meta.facilityId ?? 'district', meta.deviceId);
        raw.fill(0);
        const db = await vaultDb();
        const tx = db.transaction('meta', 'readwrite');
        const stored = await tx.store.get(META_KEY);
        if (stored && stored.keyId === meta.keyId) {
            const next = { ...stored, escrow: blob };
            await tx.store.put(next, META_KEY);
            meta = next;
        }
        await tx.done;
        announce();
    })()
        .catch(error => console.warn('[vault] recovery copy not made:', error))
        .finally(() => {
            escrowing = null;
        });
    return escrowing;
}

/**
 * Ask the relay to open the recovery copy, as the signed-in user. The relay
 * answers only a facility's own staff or a district role, and logs it.
 */
export async function recoverWithRelay(token: string): Promise<RecoverResult> {
    await initVault();
    if (dataKey) return { ok: true };
    if (!meta?.escrow) return { ok: false, reason: 'no-escrow', message: 'This device has no recovery copy of its key at the relay' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return { ok: false, reason: 'offline', message: 'No network — connect to recover this device\u2019s records' };
    }
    const url = `${relayBaseUrl()}/api/vault/recover`;
    if (blockedAsMixedContent(url)) return { ok: false, reason: 'unreachable', message: 'The relay cannot be reached from this page' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ escrow: meta.escrow }),
            signal: controller.signal,
        });
        const body = (await response.json().catch(() => ({}))) as { key?: string; error?: string };
        if (response.status === 409) return { ok: false, reason: 'rekeyed', message: body.error ?? 'The relay\u2019s recovery key has changed since this device last checked in' };
        if (!response.ok || typeof body.key !== 'string') {
            return response.status >= 500
                ? { ok: false, reason: 'unreachable', message: 'The relay could not answer — try again shortly' }
                : { ok: false, reason: 'refused', message: body.error ?? `Recovery refused (HTTP ${response.status})` };
        }
        const bytes = unb64(body.key);
        const key = await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
        bytes.fill(0);
        if (!(await isVaultKey(key))) return { ok: false, reason: 'mismatch', message: 'The relay returned a key that does not open this device\u2019s records' };
        adoptKey(key);
        return { ok: true };
    } catch {
        return { ok: false, reason: 'unreachable', message: 'The relay could not be reached' };
    } finally {
        clearTimeout(timer);
    }
}

// ── rows ─────────────────────────────────────────────────────────────────────

/** A record as stored sealed: its key, the clear fields its store needs, and the ciphertext. */
export interface SealedRow {
    id: string;
    [SEALED_MARK]: 1;
    _iv: string;
    _ct: string;
    [clear: string]: unknown;
}

export function isSealedRow(raw: unknown): raw is SealedRow {
    return Boolean(raw) && typeof raw === 'object' && (raw as Record<string, unknown>)[SEALED_MARK] === 1;
}

/**
 * The record as it is to be stored: sealed when the vault is open, unchanged
 * when this device has no vault. Throws VaultLockedError when it is locked —
 * never a plain-text write into an encrypted store.
 *
 * `clear` names fields kept readable beside the ciphertext, for a store that
 * must compare rows inside one transaction (the outbox's change time).
 */
export async function sealRow<T extends { id: string }>(store: string, value: T, clear: readonly string[] = []): Promise<T | SealedRow> {
    const current = await initVault();
    if (current === 'none' || current === 'unsupported') return value;
    if (!dataKey) throw new VaultLockedError();
    if (typeof value.id !== 'string' || !value.id) throw new Error(`Cannot seal a ${store} record without an id`);
    const iv = random(12);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: rowAad(store, value.id) }, dataKey, utf8(encodeRecord(value)));
    const row: SealedRow = { id: value.id, [SEALED_MARK]: 1, _iv: b64(iv), _ct: b64(ct) };
    for (const field of clear) {
        const v = (value as Record<string, unknown>)[field];
        if (v !== undefined) row[field] = v;
    }
    return row;
}

/**
 * The record a stored row holds. A plain row (from before the vault, or on a
 * device without one) comes back as it is — except while the vault is locked,
 * when nothing from an encrypted store is read at all.
 */
export async function openRow<T>(store: string, raw: unknown): Promise<T> {
    const current = await initVault();
    if (current === 'locked' && !dataKey) throw new VaultLockedError();
    if (!isSealedRow(raw)) return raw as T;
    if (!dataKey) throw new VaultLockedError();
    try {
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(raw._iv), additionalData: rowAad(store, raw.id) }, dataKey, unb64(raw._ct));
        return decodeRecord(dec.decode(plain)) as T;
    } catch {
        throw new Error(`A ${store} record (${raw.id}) could not be decrypted — it was altered, or sealed with another key`);
    }
}

// ── tests ────────────────────────────────────────────────────────────────────

/** For the verify scripts: forget everything this module holds in memory, as a reload would. */
export async function resetVaultMemoryForTests(): Promise<void> {
    // A reload ends whatever the page was doing; here, let it finish first, so
    // nothing from "before the reload" writes after it.
    await escrowing;
    dataKey = null;
    pending = null;
    meta = null;
    enrolled = new Set();
    initPromise = null;
    colleagueFailures = 0;
    colleagueLockedUntil = 0;
    needsHelp = null;
    postings.clear();
    const open = dbPromise;
    dbPromise = null;
    if (open) (await open.catch(() => null))?.close();
    channel?.close();
    channel = null;
    state = 'pending';
}
