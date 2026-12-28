/**
 * Where the mesh relay keeps its courier's copy.
 *
 * On a laptop the relay is one long-lived process and memory is enough. On a
 * facility or State Data Centre server it is the same process, but a restart
 * must not lose the staff directory or a referral still waiting for an offline
 * facility, so its state is written through to a file (FileStore). Hosted on
 * Vercel it runs as short-lived functions — several at once, none guaranteed
 * to live — so its state goes to Upstash Redis instead, or a referral sent
 * through one instance would never reach a device polling another.
 *
 * Either way the relay is a courier, not a database: every device keeps its own
 * IndexedDB, entries are bounded, and the hosted referral and patient caches lapse after the retention period (relayLimitsFromEnv).
 *
 * @module server/relay/store
 */

import { mkdirSync, readFileSync } from 'node:fs';
import { open, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Redis } from '@upstash/redis';
import type { ReferralRecord } from '../../types/patient';
import type { NotificationRecord } from '../../types/referral';
import type { FacilityResources, MaintenanceTicket } from '../../types/resources';
import type { StaffUser } from '../../lib/auth/users';
import type { Facility } from '../../types/facility';
import type { HeldReply } from './slipReply';

export interface CachedReferral {
    referral: ReferralRecord;
    notifications: NotificationRecord[];
    ts: number;
    /** Texts to the District Health Officer about it (./clock.ts). Stays on the relay. */
    alert?: ReferralAlert;
}

/** Where the relay is with texting the District Health Officer about one sending of a referral. */
export interface ReferralAlert {
    sendEventId: string;
    /** SENDING is a claim, so two servers on one store do not both send it. */
    state: 'SENDING' | 'SENT' | 'FAILED';
    /** When this text was claimed (Unix ms). */
    at: number;
    /** Texts sent so far, and attempts at the present one. */
    texts: number;
    tries: number;
}

export interface CachedPatient {
    patient: { id: string; [key: string]: unknown };
    ts: number;
    /**
     * When (relay clock) the patient first became one the district acts on —
     * RED, flagged high-risk, or referred. Sticky: set once, never cleared. A
     * district officer's device holds only these records unless the relay is
     * run with NALAMMESH_DISTRICT_DEVICE_RECORDS=all (./app.ts).
     */
    districtScopeAt?: number;
}

/** Replies from a slip for a referral that has not reached the relay yet (./slipReply.ts). */
export interface HeldReplies {
    id: string;
    replies: HeldReply[];
    ts: number;
}
/** Anyone may send one, so only so many wait. */
const HELD_REPLIES_LIMIT = 1000;

export interface RelayStore {
    readonly kind: 'memory' | 'file' | 'upstash';
    /** How much this store keeps (relayLimitsFromEnv). */
    readonly limits?: RelayLimits;
    getReferral(id: string): Promise<CachedReferral | undefined>;
    putReferral(entry: CachedReferral): Promise<void>;
    listReferrals(): Promise<CachedReferral[]>;
    putPatient(entry: CachedPatient): Promise<void>;
    listPatients(): Promise<CachedPatient[]>;
    putResources(resources: FacilityResources): Promise<void>;
    listResources(): Promise<FacilityResources[]>;
    putTicket(ticket: MaintenanceTicket): Promise<void>;
    listTickets(): Promise<MaintenanceTicket[]>;
    putUser(user: StaffUser): Promise<void>;
    getUser(id: string): Promise<StaffUser | undefined>;
    listUsers(): Promise<StaffUser[]>;
    /**
     * The facility directory as the Super Admin has changed it: only entries
     * changed on the network. The relay serves these over its build's list.
     */
    putFacility(facility: Facility): Promise<void>;
    listFacilities(): Promise<Facility[]>;
    getHeldReplies(id: string): Promise<HeldReplies | undefined>;
    putHeldReplies(entry: HeldReplies): Promise<void>;
    dropHeldReplies(id: string): Promise<void>;
    /** Count one failed PIN; returns failures in the current window. */
    recordPinFailure(userId: string, windowSeconds: number): Promise<number>;
    pinFailures(userId: string): Promise<number>;
    clearPinFailures(userId: string): Promise<void>;
    /** Run `fn` while no other instance works on the same key. */
    withLock<T>(key: string, fn: () => Promise<T>): Promise<T>;
    /** Remove these referrals (evaluation clean-up); returns how many were held. */
    deleteReferrals(ids: string[]): Promise<number>;
    reset(): Promise<void>;
}

/**
 * How much the relay keeps. It is a courier's cache, not the record: the
 * district service holds every record for good. But a device catches up from
 * here, so what is dropped here is what a phone back from a fortnight without
 * signal never receives over the relay.
 *
 *   NALAMMESH_RELAY_PATIENT_LIMIT    patient records kept (default 5,000)
 *   NALAMMESH_RELAY_REFERRAL_LIMIT   referrals kept (default 5,000)
 *   NALAMMESH_RELAY_RETENTION_DAYS   hosted store: days a referral or patient
 *                                    cache outlives its last change (default 30)
 *
 * The staff and facility directories, bed counts and maintenance tickets are never expired.
 */
export interface RelayLimits { patients: number; referrals: number; retentionSeconds: number }
export const DEFAULT_LIMITS: RelayLimits = { patients: 5000, referrals: 5000, retentionSeconds: 30 * 24 * 60 * 60 };

export function relayLimitsFromEnv(env: Record<string, string | undefined> = process.env): RelayLimits {
    const whole = (raw: string | undefined, fallback: number, min: number, max: number) => {
        const n = Math.floor(Number(raw));
        return raw?.trim() && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    return {
        patients: whole(env.NALAMMESH_RELAY_PATIENT_LIMIT, DEFAULT_LIMITS.patients, 100, 200_000),
        referrals: whole(env.NALAMMESH_RELAY_REFERRAL_LIMIT, DEFAULT_LIMITS.referrals, 100, 200_000),
        retentionSeconds: whole(env.NALAMMESH_RELAY_RETENTION_DAYS, DEFAULT_LIMITS.retentionSeconds / 86400, 1, 3650) * 86400,
    };
}

/** Drop the oldest entries beyond `limit`. */
function trim<T extends { ts: number }>(map: Map<string, T>, limit: number): void {
    if (map.size <= limit) return;
    const oldest = [...map.entries()].sort((a, b) => a[1].ts - b[1].ts).slice(0, map.size - limit);
    for (const [key] of oldest) map.delete(key);
}

export class MemoryStore implements RelayStore {
    readonly kind: 'memory' | 'file' = 'memory';
    protected referrals = new Map<string, CachedReferral>();
    protected patients = new Map<string, CachedPatient>();
    protected resources = new Map<string, FacilityResources>();
    protected tickets = new Map<string, MaintenanceTicket>();
    protected users = new Map<string, StaffUser>();
    protected facilities = new Map<string, Facility>();
    protected replies = new Map<string, HeldReplies>();
    private failures = new Map<string, { count: number; until: number }>();
    private locks = new Map<string, Promise<unknown>>();

    constructor(readonly limits: RelayLimits = DEFAULT_LIMITS) {}

    async getReferral(id: string) { return this.referrals.get(id); }
    async putReferral(entry: CachedReferral) { this.referrals.set(entry.referral.id, entry); trim(this.referrals, this.limits.referrals); }
    async listReferrals() { return [...this.referrals.values()]; }
    async deleteReferrals(ids: string[]) { let n = 0; for (const id of ids) if (this.referrals.delete(id)) n += 1; return n; }
    async putPatient(entry: CachedPatient) { this.patients.set(entry.patient.id, entry); trim(this.patients, this.limits.patients); }
    async listPatients() { return [...this.patients.values()]; }
    async putResources(r: FacilityResources) { this.resources.set(r.facilityId, r); }
    async listResources() { return [...this.resources.values()]; }
    async putTicket(t: MaintenanceTicket) { this.tickets.set(t.id, t); }
    async listTickets() { return [...this.tickets.values()]; }
    async putUser(u: StaffUser) { this.users.set(u.id, u); }
    async getUser(id: string) { return this.users.get(id); }
    async listUsers() { return [...this.users.values()]; }
    async putFacility(f: Facility) { this.facilities.set(f.id, f); }
    async listFacilities() { return [...this.facilities.values()]; }
    async getHeldReplies(id: string) { return this.replies.get(id); }
    async putHeldReplies(entry: HeldReplies) { this.replies.set(entry.id, entry); trim(this.replies, HELD_REPLIES_LIMIT); }
    async dropHeldReplies(id: string) { this.replies.delete(id); }

    async recordPinFailure(userId: string, windowSeconds: number) {
        const now = Date.now();
        const f = this.failures.get(userId);
        const next = f && f.until > now ? { count: f.count + 1, until: f.until } : { count: 1, until: now + windowSeconds * 1000 };
        this.failures.set(userId, next);
        return next.count;
    }
    async pinFailures(userId: string) {
        const f = this.failures.get(userId);
        return f && f.until > Date.now() ? f.count : 0;
    }
    async clearPinFailures(userId: string) { this.failures.delete(userId); }

    async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
        // One process: chain work on the same key so a read-merge-write cannot interleave.
        const previous = this.locks.get(key) ?? Promise.resolve();
        const run = previous.catch(() => undefined).then(fn);
        this.locks.set(key, run);
        try {
            return await run;
        } finally {
            if (this.locks.get(key) === run) this.locks.delete(key);
        }
    }

    async reset() {
        this.referrals.clear(); this.patients.clear(); this.resources.clear(); this.tickets.clear(); this.users.clear(); this.facilities.clear(); this.replies.clear(); this.failures.clear();
    }
}

interface Snapshot {
    version: 1;
    savedAt: string;
    referrals: CachedReferral[];
    patients: CachedPatient[];
    resources: FacilityResources[];
    tickets: MaintenanceTicket[];
    users: StaffUser[];
    /** Absent in files written before the relay kept a facility directory: those load as having none. */
    facilities?: Facility[];
    replies?: HeldReplies[];
}

/**
 * Memory, written through to one JSON file — the relay on a facility or State
 * Data Centre server, where a restart must lose neither the staff directory
 * nor a referral still waiting for an offline facility.
 *
 * A change is on disk before the call that made it returns. Each write goes to
 * a temporary file that is then renamed over the old one, so a crash mid-write
 * leaves the previous copy, never half a file; changes made while a write runs
 * share the next one. The file holds staff PIN hashes and courier copies of
 * patient records, so it is created readable by its owner only, and belongs on
 * an encrypted volume that is backed up. A file that cannot be read stops the
 * relay rather than letting it start empty, which would quietly drop every
 * account and re-create the bootstrap Super Admin.
 *
 * PIN-failure counts stay in memory, as in MemoryStore: a restart ends a
 * lockout early, nothing more.
 */
export class FileStore extends MemoryStore {
    override readonly kind = 'file' as const;
    private saving: Promise<void> = Promise.resolve();
    private queued: Promise<void> | null = null;

    constructor(readonly path: string, limits: RelayLimits = DEFAULT_LIMITS) {
        super(limits);
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
        let text: string | null = null;
        try {
            text = readFileSync(path, 'utf8');
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
        if (text === null) return;
        let saved: Snapshot;
        try {
            saved = JSON.parse(text) as Snapshot;
        } catch {
            throw new Error(`relay store ${path} is not valid JSON — restore it from a backup, or move it aside to start empty`);
        }
        if (saved?.version !== 1) throw new Error(`relay store ${path} is in an unknown format (version ${String(saved?.version)})`);
        for (const e of saved.referrals ?? []) this.referrals.set(e.referral.id, e);
        for (const e of saved.patients ?? []) this.patients.set(e.patient.id, e);
        for (const r of saved.resources ?? []) this.resources.set(r.facilityId, r);
        for (const t of saved.tickets ?? []) this.tickets.set(t.id, t);
        for (const u of saved.users ?? []) this.users.set(u.id, u);
        for (const f of saved.facilities ?? []) this.facilities.set(f.id, f);
        for (const r of saved.replies ?? []) this.replies.set(r.id, r);
    }

    override async putReferral(entry: CachedReferral) { await super.putReferral(entry); await this.save(); }
    override async putPatient(entry: CachedPatient) { await super.putPatient(entry); await this.save(); }
    override async putResources(r: FacilityResources) { await super.putResources(r); await this.save(); }
    override async putTicket(t: MaintenanceTicket) { await super.putTicket(t); await this.save(); }
    override async putUser(u: StaffUser) { await super.putUser(u); await this.save(); }
    override async putFacility(f: Facility) { await super.putFacility(f); await this.save(); }
    override async putHeldReplies(entry: HeldReplies) { await super.putHeldReplies(entry); await this.save(); }
    override async dropHeldReplies(id: string) { await super.dropHeldReplies(id); await this.save(); }
    override async deleteReferrals(ids: string[]) { const n = await super.deleteReferrals(ids); if (n) await this.save(); return n; }
    override async reset() { await super.reset(); await this.save(); }

    /** Resolves once a write holding every change made so far is on disk. */
    private save(): Promise<void> {
        if (this.queued) return this.queued;
        const queued = this.saving.catch(() => undefined).then(async () => {
            // Changes from here on need the write after this one.
            this.queued = null;
            const snapshot: Snapshot = {
                version: 1,
                savedAt: new Date().toISOString(),
                referrals: [...this.referrals.values()],
                patients: [...this.patients.values()],
                resources: [...this.resources.values()],
                tickets: [...this.tickets.values()],
                users: [...this.users.values()],
                facilities: [...this.facilities.values()],
                replies: [...this.replies.values()],
            };
            await this.write(JSON.stringify(snapshot));
        });
        this.queued = queued;
        this.saving = queued;
        return queued;
    }

    private async write(data: string): Promise<void> {
        const temporary = `${this.path}.tmp-${process.pid}`;
        const handle = await open(temporary, 'w', 0o600);
        try {
            await handle.chmod(0o600);
            await handle.writeFile(data, 'utf8');
            await handle.sync();
        } finally {
            await handle.close();
        }
        await rename(temporary, this.path);
    }
}

const K = {
    referrals: 'nm:referrals',
    patients: 'nm:patients',
    resources: 'nm:resources',
    tickets: 'nm:tickets',
    users: 'nm:users',
    facilities: 'nm:facilities',
    replies: 'nm:slip-replies',
    failures: (userId: string) => `nm:pinfail:${userId}`,
    lock: (key: string) => `nm:lock:${key}`,
};

/** Upstash Redis over its REST API. Values are stored as JSON strings in hashes. */
export class UpstashStore implements RelayStore {
    readonly kind = 'upstash' as const;
    constructor(private redis: Redis, readonly limits: RelayLimits = DEFAULT_LIMITS) {}

    /**
     * `expires`: the referral and patient caches lapse when nothing has touched
     * them for the retention period. The staff and facility directories, bed counts and tickets
     * must not: they used to share that expiry, so a relay left quiet for a week
     * lost every account. PERSIST also lifts the expiry such a key already has.
     */
    private async hput(key: string, field: string, value: unknown, expires = false) {
        await this.redis.hset(key, { [field]: JSON.stringify(value) });
        if (expires) await this.redis.expire(key, this.limits.retentionSeconds);
        else await this.redis.persist(key);
    }
    private async hget<T>(key: string, field: string): Promise<T | undefined> {
        const raw = await this.redis.hget<string>(key, field);
        return typeof raw === 'string' ? (JSON.parse(raw) as T) : undefined;
    }
    private async hall<T>(key: string): Promise<T[]> {
        // With automatic deserialization off, HGETALL comes back as Redis sends
        // it — a flat [field, value, field, value, …] array — not an object.
        const all = (await this.redis.hgetall(key)) as unknown;
        if (!all) return [];
        const values = Array.isArray(all) ? all.filter((_, i) => i % 2 === 1) : Object.values(all as Record<string, unknown>);
        return values.map(v => JSON.parse(String(v)) as T);
    }
    private async bound<T extends { ts: number }>(key: string, limit: number, idOf: (v: T) => string) {
        const n = await this.redis.hlen(key);
        if (n <= limit) return;
        const oldest = (await this.hall<T>(key)).sort((a, b) => a.ts - b.ts).slice(0, n - limit).map(idOf);
        if (oldest.length) await this.redis.hdel(key, ...oldest);
    }

    getReferral(id: string) { return this.hget<CachedReferral>(K.referrals, id); }
    async putReferral(entry: CachedReferral) {
        await this.hput(K.referrals, entry.referral.id, entry, true);
        await this.bound<CachedReferral>(K.referrals, this.limits.referrals, e => e.referral.id);
    }
    listReferrals() { return this.hall<CachedReferral>(K.referrals); }
    async deleteReferrals(ids: string[]) { return ids.length ? await this.redis.hdel(K.referrals, ...ids) : 0; }
    async putPatient(entry: CachedPatient) {
        await this.hput(K.patients, entry.patient.id, entry, true);
        await this.bound<CachedPatient>(K.patients, this.limits.patients, e => e.patient.id);
    }
    listPatients() { return this.hall<CachedPatient>(K.patients); }
    putResources(r: FacilityResources) { return this.hput(K.resources, r.facilityId, r); }
    listResources() { return this.hall<FacilityResources>(K.resources); }
    putTicket(t: MaintenanceTicket) { return this.hput(K.tickets, t.id, t); }
    listTickets() { return this.hall<MaintenanceTicket>(K.tickets); }
    putUser(u: StaffUser) { return this.hput(K.users, u.id, u); }
    getUser(id: string) { return this.hget<StaffUser>(K.users, id); }
    listUsers() { return this.hall<StaffUser>(K.users); }
    putFacility(f: Facility) { return this.hput(K.facilities, f.id, f); }
    listFacilities() { return this.hall<Facility>(K.facilities); }
    getHeldReplies(id: string) { return this.hget<HeldReplies>(K.replies, id); }
    async putHeldReplies(entry: HeldReplies) {
        await this.hput(K.replies, entry.id, entry, true);
        await this.bound<HeldReplies>(K.replies, HELD_REPLIES_LIMIT, e => e.id);
    }
    async dropHeldReplies(id: string) { await this.redis.hdel(K.replies, id); }

    async recordPinFailure(userId: string, windowSeconds: number) {
        const key = K.failures(userId);
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.expire(key, windowSeconds);
        return count;
    }
    async pinFailures(userId: string) {
        const raw = await this.redis.get<string | number>(K.failures(userId));
        return Number(raw) || 0;
    }
    async clearPinFailures(userId: string) { await this.redis.del(K.failures(userId)); }

    async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
        const lockKey = K.lock(key);
        const owner = Math.random().toString(36).slice(2);
        const deadline = Date.now() + 3000;
        let held = false;
        while (!held) {
            held = (await this.redis.set(lockKey, owner, { nx: true, px: 5000 })) === 'OK';
            if (held) break;
            if (Date.now() > deadline) throw new Error(`Relay busy: could not lock ${key}`);
            await new Promise(r => setTimeout(r, 50 + Math.random() * 100));
        }
        try {
            return await fn();
        } finally {
            if ((await this.redis.get<string>(lockKey)) === owner) await this.redis.del(lockKey);
        }
    }

    async reset() {
        await this.redis.del(K.referrals, K.patients, K.resources, K.tickets, K.users, K.facilities, K.replies);
    }
}

/**
 * Upstash when its REST credentials are present (either naming the Marketplace
 * uses); a file when NALAMMESH_RELAY_STORE_FILE names one; memory otherwise —
 * which a production relay refuses (durabilityProblem in ./mode).
 */
export function storeFromEnv(env: NodeJS.ProcessEnv = process.env): RelayStore {
    const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL;
    const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN;
    const limits = relayLimitsFromEnv(env);
    if (url && token) return new UpstashStore(new Redis({ url, token, automaticDeserialization: false }), limits);
    const file = env.NALAMMESH_RELAY_STORE_FILE?.trim();
    if (file) return new FileStore(file, limits);
    return new MemoryStore(limits);
}
