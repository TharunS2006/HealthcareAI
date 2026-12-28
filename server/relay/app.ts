/**
 * The mesh relay's rules, shared by the local relay (server/mesh-server.ts:
 * one process, websockets, memory) and the hosted one (server/relay/vercel.ts:
 * serverless, HTTP polling, Upstash Redis).
 *
 * The relay forwards referral changes between devices and refuses the ones
 * that break the role rules (lib/auth/permissions.ts, lib/referrals/workflow.ts).
 * Identity is proven, not claimed: staff sign in here with their PIN and every
 * later request carries the signed token this relay issued (./auth.ts). A
 * referral event must be authored by the user who sends it — a signed-in ANM
 * cannot publish an "acceptance" in the Medical Officer's name.
 *
 * @module server/relay/app
 */

import express from 'express';
import type { Server as SocketIO, Socket } from 'socket.io';
import {
    ACTION_RULES,
    canViewReferral,
    isRebuiltLegacyEvent,
    mergeReferral,
    completeSlipCopy,
    normalizeReferral,
    statusFromTimeline,
    verifyPublishedReferral,
} from '../../lib/referrals/workflow';
import { REFERRAL_TIMING } from '../../lib/referrals/config';
import { can, isDistrictWide, ROLE_FACILITY_TIERS, STAFF_ROLES, type StaffRole } from '../../lib/auth/permissions';
import { patientVersion } from '../../lib/sync/patientVersion';
import { mergePatients, type Mergeable } from '../../lib/sync/patientMerge';
import { SEED_USERS, type StaffUser } from '../../lib/auth/users';
import { hashPin, verifyPin } from '../../lib/auth/pin';
import { SEED_REFERRAL_IDS, seedReferrals } from '../../lib/data/referralSeed';
import { demoSeedProblem, FACILITY_NETWORK } from '../../lib/data/facilities';
import { facilityChangeProblems } from '../../lib/config/districtConfigProblems';
import type { ReferralRecord } from '../../types/patient';
import type { Facility } from '../../types/facility';
import type { NotificationRecord } from '../../types/referral';
import type { FacilityResources, MaintenanceTicket } from '../../types/resources';
import { ADDRESS_WINDOW_SECONDS, authKeyMaterial, bearer, DAILY_WINDOW_SECONDS, LOCKOUT_SECONDS, MAX_ADDRESS_FAILURES, MAX_DAILY_PIN_FAILURES, MAX_PIN_FAILURES, signToken, TOKEN_TTL_SECONDS, verifyToken, type AuthKey } from './auth';
import { describeOrigins, originAllowed, type OriginPolicy } from './origins';
import { CLOCK_TOLERANCE_MS, patientProblem } from './patientShape';
import type { CachedPatient, CachedReferral, RelayStore } from './store';
import { AbdmError, normaliseAbhaNumber, type createAbdmClient } from './abha';
import { BhashiniError, isBhashiniLanguage, type createBhashiniClient } from './bhashini';
import type { Alerts } from './alerts';
import { createClock } from './clock';
import { addReply, HELD_REPLY_MS, keyFits, MAX_HELD_REPLIES, MAX_SLIP_MISSES, MAX_SLIP_REPLIES, readReply, readSlipKey, SLIP_WINDOW_SECONDS, slipView, type SlipView } from './slipReply';
import { createEscrowKeys, isEscrowBlob, type EscrowKeys } from './escrow';

export interface Identity {
    userId: string;
    role: StaffRole;
    facilityId: string | null;
    name: string;
}

export interface RelayOptions {
    store: RelayStore;
    /**
     * What session tokens are signed with: a shared secret (HS256), or an
     * Ed25519 key pair (./auth.ts) so the district service can check tokens
     * with the public half and cannot mint them. Null disables sign-in.
     */
    secret: AuthKey | null;
    /** How long a session token lasts, in seconds (default 12 hours). */
    tokenTtlSeconds?: number;
    /** Which web origins a browser may call from (./origins.ts). Default: any. */
    origins?: OriginPolicy;
    /**
     * The relay sits behind a reverse proxy it trusts (the hosted relay, or a
     * TLS terminator on the facility server): take the caller's address from
     * the last X-Forwarded-For entry, which that proxy wrote.
     */
    trustProxy?: boolean;
    /** Present on the local relay only: forward changes to connected sockets at once. */
    io?: SocketIO;
    /** ABDM sandbox client (./abha.ts); null when ABDM credentials are not configured. */
    abdm?: ReturnType<typeof createAbdmClient> | null;
    /** Bhashini client (./bhashini.ts); null when Bhashini keys are not configured. */
    bhashini?: ReturnType<typeof createBhashiniClient> | null;
    /** Texts the District Health Officer (./alerts.ts); null when no message service is configured. */
    alerts?: Alerts | null;
    /**
     * Run the escalation clock (./clock.ts) whenever a signed-in device asks
     * for news: the hosted relay, which has no process that stays up to run it.
     */
    clockOnRequests?: boolean;
    log?: (message: string, data?: object) => void;
    /**
     * The seeded demo roster, all on the public PIN, may sign in. True for an
     * evaluation build; a production relay sets it false and knows only the
     * staff the Super Admin has created.
     */
    demoAccounts?: boolean;
    /**
     * Production only: the first Super Admin, created with this PIN (6 digits)
     * when the directory has none — so a new deployment can be set up without
     * a public PIN. Ignored once any active Super Admin exists.
     */
    bootstrapAdmin?: { pin: string; name?: string; staffId?: string } | null;
    /**
     * What the device-key escrow pair is derived from (./escrow.ts):
     * NALAMMESH_VAULT_ESCROW_SECRET, falling back to the token signing key (an
     * evaluation relay only: a production relay will not start without its own).
     */
    escrowSecret?: string | null;
    /**
     * Secrets the escrow pair was derived from before (NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS,
     * comma-separated, so a secret may not itself contain a comma): a recovery
     * copy sealed to an earlier pair still opens, and the device seals a new
     * one to the current pair once it next opens.
     */
    escrowPreviousSecrets?: string[];
    /**
     * Which patient records a district officer's or the Super Admin's device
     * holds (NALAMMESH_DISTRICT_DEVICE_RECORDS, read by districtDeviceRecordsFromEnv):
     *   'action' (default)  patients ever RED, ever flagged high-risk, or ever
     *                       referred — the ones the district acts on
     *   'all'               every patient in the district, as before
     * District totals no longer need every record on the officer's phone: the
     * district service computes them (GET /api/v1/district/overview). So a lost
     * officer's phone no longer carries every identified patient in the district.
     */
    districtDeviceRecords?: DistrictDeviceRecords;
}

export type DistrictDeviceRecords = 'action' | 'all';

/** NALAMMESH_DISTRICT_DEVICE_RECORDS: 'all' keeps the old behaviour; anything else is 'action'. */
export function districtDeviceRecordsFromEnv(raw: string | undefined): DistrictDeviceRecords {
    return raw?.trim().toLowerCase() === 'all' ? 'all' : 'action';
}

/** The account a production relay creates for its first Super Admin. */
export const BOOTSTRAP_ADMIN = { id: 'u-admin', staffId: 'ADMIN-01' } as const;

type Result<T> = { ok: true; value: T } | { ok: false; status: number; reason: string; retry?: boolean };

/**
 * The fields a facility entry may carry. Anything else in a publish is dropped:
 * GET /api/facilities hands the list to anyone who asks.
 */
const FACILITY_FIELDS = [
    'id', 'name', 'nameMarathi', 'type', 'parentFacilityId', 'district', 'tehsil', 'location', 'contact',
    'medicalOfficerInCharge', 'staff', 'beds', 'services', 'equipment', 'operatingHours', 'ambulanceAvailable',
    'meshNodeId', 'isOnline', 'retired',
] as const;
/** A facility entry is a few hundred bytes; this leaves room for long service lists, not for a payload. */
const MAX_FACILITY_BYTES = 16_000;

/** Per ABHA number: OTP requests allowed in a window, and wrong OTPs per transaction. */
const ABHA_OTP_REQUESTS = 5;
const ABHA_OTP_WINDOW_SECONDS = 15 * 60;
const ABHA_VERIFY_ATTEMPTS = 5;

/** Recovery requests one user may make in an hour: enough for a facility's phones, not for a sweep. */
const VAULT_RECOVERIES_PER_HOUR = 20;

export function createRelay({ store, secret, io, abdm = null, bhashini = null, alerts = null, clockOnRequests = false, log = () => undefined, demoAccounts = true, bootstrapAdmin = null, escrowSecret = null, escrowPreviousSecrets = [], districtDeviceRecords = 'action', tokenTtlSeconds = TOKEN_TTL_SECONDS, origins = { any: true }, trustProxy = false }: RelayOptions) {
    const bootstrapStaffId = bootstrapAdmin?.staffId?.trim().toUpperCase() || BOOTSTRAP_ADMIN.staffId;

    const signInMaterial = secret ? authKeyMaterial(secret) : null;
    const escrowFrom = escrowSecret?.trim() || signInMaterial;
    const escrow = escrowFrom ? createEscrowKeys(escrowFrom) : null;
    // Earlier pairs, by key id: those named as previous and, on an evaluation
    // relay, the sign-in key's own once a separate recovery secret is set —
    // what every device sealed to before it was. Rotating the secret must not
    // strand a device's only way back into records that may never have reached
    // the district. A production relay never used the sign-in key's pair
    // (it will not start without its own recovery secret), and a district
    // service holding the shared secret can make that pair, so it opens such a
    // copy only if the secret is named as previous on purpose.
    const earlierEscrow = new Map<string, EscrowKeys>();
    const signInPair = demoAccounts && escrowSecret?.trim() && signInMaterial ? [signInMaterial] : [];
    for (const old of [...escrowPreviousSecrets, ...signInPair]) {
        const value = old.trim();
        if (!value) continue;
        const keys = createEscrowKeys(value);
        if (keys.kid !== escrow?.kid) earlierEscrow.set(keys.kid, keys);
    }

    /**
     * The demo referrals every evaluation device starts with. Their events have
     * fixed ids (lib/data/referralSeed.ts) and ship in the app, so the relay
     * treats an event as already known when its id, action and author match —
     * only its time, relative to when each device loaded, differs. A "forged"
     * copy of one can only restate the shipped step. Built here, not at import:
     * a production relay has none, and neither does an evaluation relay whose
     * facility list lacks the demo facilities (the devices seed none there).
     */
    const SEED_EVENTS = new Map<string, string>();
    const SEED_COMMENTS = new Map<string, string>();
    const SEED_NOTES = new Map<string, string>();
    const demoProblem = demoAccounts ? demoSeedProblem() : null;
    if (demoProblem) log('Evaluation relay: no demonstration referrals', { reason: demoProblem });
    else if (demoAccounts) {
        for (const r of seedReferrals()) {
            for (const e of r.timeline) SEED_EVENTS.set(e.id, `${r.id}|${e.action}|${e.actor.userId}`);
            for (const c of r.comments) SEED_COMMENTS.set(c.id, `${r.id}|${c.actor.userId}|${c.text}`);
            for (const n of r.treatmentNotes ?? []) SEED_NOTES.set(n.id, `${r.id}|${n.actor.userId}|${n.text}`);
        }
    }

    // ── identity ─────────────────────────────────────────────────────────────

    /**
     * The directory entry: a Super Admin's change wins over the seeded roster.
     * A production relay has no seeded roster — only the staff it was given.
     */
    async function directoryUser(id: string): Promise<StaffUser | undefined> {
        return (await store.getUser(id)) ?? (demoAccounts ? SEED_USERS.find(u => u.id === id) : undefined);
    }

    /** Everyone the relay knows, for finding a user by Staff ID. */
    async function allUsers(): Promise<StaffUser[]> {
        const stored = await store.listUsers();
        if (!demoAccounts) return stored;
        return [...stored, ...SEED_USERS.filter(seed => !stored.some(u => u.id === seed.id))];
    }

    /**
     * The facility directory: entries the Super Admin changed on the network,
     * over this build's list — so a fresh relay serves the build's list, and a
     * facility added at runtime follows the build's. Never shrinks: nothing
     * here deletes an entry; a facility is retired instead.
     */
    async function allFacilities(): Promise<Facility[]> {
        const stored = new Map((await store.listFacilities()).map(f => [f.id, f] as const));
        const bundled = new Set(FACILITY_NETWORK.map(f => f.id));
        const added = [...stored.values()].filter(f => !bundled.has(f.id)).sort((a, b) => a.id.localeCompare(b.id));
        return [...FACILITY_NETWORK.map(f => stored.get(f.id) ?? f), ...added];
    }

    /** Production: create the first Super Admin from the relay's own setting, once. */
    let bootstrapped: Promise<void> | null = null;
    function ensureBootstrapAdmin(): Promise<void> {
        if (demoAccounts || !bootstrapAdmin) return Promise.resolve();
        bootstrapped ??= (async () => {
            const users = await store.listUsers();
            if (users.some(u => u.role === 'SUPER_ADMIN' && u.active)) return;
            await store.putUser({
                id: BOOTSTRAP_ADMIN.id,
                name: bootstrapAdmin.name?.trim() || 'System Administrator',
                role: 'SUPER_ADMIN',
                facilityId: null,
                staffId: bootstrapStaffId,
                active: true,
                pinHash: await hashPin(bootstrapAdmin.pin),
            });
            log('Created the first Super Admin from NALAMMESH_BOOTSTRAP_ADMIN_PIN', { staffId: bootstrapStaffId });
        })().catch(error => {
            bootstrapped = null; // try again on the next sign-in
            throw error;
        });
        return bootstrapped;
    }

    /**
     * Who a token belongs to — if it verifies AND the directory still says the
     * same thing. A user deactivated or re-posted since signing in is refused
     * rather than acting under a role they no longer hold.
     */
    async function identify(token: string | null | undefined): Promise<Identity | null> {
        if (!secret || !token) return null;
        const claims = verifyToken(token, secret);
        if (!claims) return null;
        const user = await directoryUser(claims.sub);
        if (!user || !user.active || user.role !== claims.role || (user.facilityId ?? null) !== claims.fac) return null;
        return { userId: claims.sub, role: claims.role, facilityId: claims.fac, name: user.name };
    }

    const fromRequest = (req: express.Request) => identify(bearer(req.header('authorization')));

    /**
     * Three counters stand between a guesser and a short PIN. The account's own
     * (5 wrong, locked 5 minutes) is what a member of staff meets when they
     * mistype. On its own it lets a patient attacker try 5 PINs every 5 minutes
     * for ever — 1,440 a day — so each account also has a daily allowance that
     * a correct PIN does not reset: after it, only the Super Admin setting a
     * new PIN, or the next day, opens the account. And one address may fail
     * only so often across all accounts, so walking the Staff IDs with one PIN
     * each is stopped too.
     */
    async function signIn(body: unknown, address?: string | null): Promise<Result<{ token: string; expiresAt: number; user: StaffUser }>> {
        if (!secret) return { ok: false, status: 503, reason: 'Sign-in is not configured on this relay (NALAMMESH_AUTH_SECRET is unset)' };
        await ensureBootstrapAdmin();
        const { userId: givenId, staffId, pin } = (body ?? {}) as { userId?: unknown; staffId?: unknown; pin?: unknown };
        if (typeof pin !== 'string' || (typeof givenId !== 'string' && typeof staffId !== 'string')) {
            return { ok: false, status: 400, reason: 'Send userId (or staffId) and pin' };
        }
        // A new device knows no one yet: its user signs in with their Staff ID.
        // An unknown Staff ID counts failures under its own key, so guessing
        // IDs is locked out like guessing PINs.
        const byStaffId = typeof staffId === 'string'
            ? (await allUsers()).find(u => u.staffId.trim().toUpperCase() === staffId.trim().toUpperCase())
            : undefined;
        const userId = typeof givenId === 'string' ? givenId : byStaffId?.id ?? `staff:${String(staffId).trim().toUpperCase()}`;
        const addressKey = address ? `addr:${address}` : null;
        if (addressKey && (await store.pinFailures(addressKey)) >= MAX_ADDRESS_FAILURES) {
            return { ok: false, status: 429, reason: `Too many failed sign-ins from this device or network — wait ${ADDRESS_WINDOW_SECONDS / 60} minutes` };
        }
        const dailyLocked: Result<never> = { ok: false, status: 423, reason: 'Too many wrong PINs today — this account is locked until tomorrow, or until the Super Admin sets a new PIN' };
        if ((await store.pinFailures(`day:${userId}`)) >= MAX_DAILY_PIN_FAILURES) return dailyLocked;
        if ((await store.pinFailures(userId)) >= MAX_PIN_FAILURES) {
            return { ok: false, status: 423, reason: `Too many wrong PINs. This account is locked for up to ${LOCKOUT_SECONDS / 60} minutes` };
        }
        const user = await directoryUser(userId);
        if (user && user.active && !user.pinHash) {
            return { ok: false, status: 403, reason: 'No PIN has been set for this account. Ask the Super Admin to set one' };
        }
        if (!user || !user.active || !(await verifyPin(pin, user.pinHash))) {
            const failures = await store.recordPinFailure(userId, LOCKOUT_SECONDS);
            const today = await store.recordPinFailure(`day:${userId}`, DAILY_WINDOW_SECONDS);
            if (addressKey) await store.recordPinFailure(addressKey, ADDRESS_WINDOW_SECONDS);
            log('Sign-in refused', { userId, failures, today });
            if (today >= MAX_DAILY_PIN_FAILURES) return dailyLocked;
            if (failures >= MAX_PIN_FAILURES) {
                return { ok: false, status: 423, reason: `Too many wrong PINs. This account is locked for up to ${LOCKOUT_SECONDS / 60} minutes` };
            }
            return { ok: false, status: 401, reason: `Wrong staff member or PIN. Tries left: ${MAX_PIN_FAILURES - failures}` };
        }
        await store.clearPinFailures(userId);
        const { token, expiresAt } = signToken({ sub: user.id, role: user.role, fac: user.facilityId ?? null, name: user.name }, secret, Date.now(), tokenTtlSeconds);
        log('Signed in', { userId: user.id, role: user.role });
        const { pinHash: _hidden, ...publicUser } = user;
        return { ok: true, value: { token, expiresAt, user: publicUser } };
    }

    // ── referrals ────────────────────────────────────────────────────────────

    /** May this user be sent this referral? A receiver also gets it while CREATED, to confirm delivery. */
    function mayReceive(who: Identity, referral: ReferralRecord): boolean {
        if (canViewReferral(who, referral)) return true;
        return referral.status === 'CREATED' && who.facilityId === referral.toFacilityId && can(who.role, 'referral:receive');
    }

    function notificationsFor(who: Identity, rows: NotificationRecord[]): NotificationRecord[] {
        return rows.filter(n => n.recipient_user_id === who.userId || (who.facilityId !== null && n.facility_id === who.facilityId));
    }

    /**
     * Who may publish a referral at all. One the relay holds: only someone it
     * would send that referral to. Otherwise any token could carry a clock step
     * into a referral between two facilities it has no part in, and whatever
     * that copy said would be merged in. A new one: a user at either facility
     * it names, or a district-wide role. Its CREATE must still be the
     * publisher's own (authorshipProblem).
     */
    function partyProblem(known: ReferralRecord | undefined, ref: ReferralRecord, who: Identity): string | null {
        if (known) return mayReceive(who, normalizeReferral(known)) ? null : 'This referral is not one your facility is party to';
        const party = isDistrictWide(who.role) || (who.facilityId !== null
            && (who.facilityId === ref.fromFacilityId || (who.facilityId === ref.toFacilityId && can(who.role, 'referral:receive'))));
        return party ? null : 'A referral reaches the network from a facility it names';
    }

    /**
     * Steps rebuilt from a pre-lifecycle record name no real author, so they
     * would let anyone inject a "sent" referral between two facilities. Such
     * records came only from an abandoned development build, so a production
     * relay takes none. An evaluation relay takes them on a referral's first
     * arrival only, and only from the facility that raised it. It takes them
     * only up to "sent": the receiving facility's rebuilt acceptance or
     * admission would be the sender's word for something the receiver never
     * said. The facility is the one the record names, so the publisher can
     * only rebuild a referral raised from their own facility.
     */
    function legacyProblem(known: ReferralRecord | undefined, ref: ReferralRecord, who: Identity): string | null {
        const knownEvents = new Set(known?.timeline.map(e => e.id) ?? []);
        const rebuilt = ref.timeline.filter(e => !knownEvents.has(e.id) && isRebuiltLegacyEvent(ref, e));
        if (rebuilt.length === 0) return null;
        if (!demoAccounts) return 'A production relay takes no rebuilt pre-lifecycle referral: those records came only from a development build';
        if (known) return 'A rebuilt pre-lifecycle referral is accepted only on its first arrival';
        if (who.facilityId === null || who.facilityId !== ref.fromFacilityId || !can(who.role, 'referral:create')) {
            return 'A rebuilt pre-lifecycle referral is accepted only from the facility that raised it';
        }
        if (rebuilt.some(e => e.action !== 'CREATE' && e.action !== 'SEND')) {
            return 'A rebuilt pre-lifecycle referral is accepted only up to "sent": the receiving facility\'s steps cannot be rebuilt by the sender';
        }
        return null;
    }

    // The clock's own steps have no author: every device holding the referral
    // runs the clock, so any party may carry them (partyProblem), in the
    // clock's own shape and when due (clockProblem). A SYSTEM-labelled CREATE
    // or SEND is not automatic, whoever publishes it.
    const isClock = (e: ReferralRecord['timeline'][number]) =>
        e.actor.role === 'SYSTEM' && e.actor.userId !== 'legacy' && ACTION_RULES[e.action]?.side === 'SYSTEM';
    const isSeedEvent = (ref: ReferralRecord, e: ReferralRecord['timeline'][number]) =>
        demoAccounts && SEED_EVENTS.get(e.id) === `${ref.id}|${e.action}|${e.actor.userId}`;

    /**
     * A clock step new to the relay must be one the clock would make, in the
     * shape sweepReferrals gives it, and due:
     *   - an escalation of an EMERGENCY, named for a SEND this referral has;
     *     on a production relay, only once that SEND is old enough by the
     *     relay's clock (an evaluation relay also takes the simulation page's
     *     shortened clock);
     *   - a bed hold's expiry, named for a hold this referral has, once
     *     RESERVATION_HOLD_HOURS have passed.
     * Neither may be dated ahead of the relay. A merge takes the copy with the
     * latest step, so a step dated tomorrow would win every merge until then.
     * Not yet due is "retry" (409), not "never". The clock on another device
     * may simply be ahead.
     */
    function clockProblem(known: ReferralRecord | undefined, ref: ReferralRecord, now: number): { status: 403 | 409; reason: string } | null {
        const knownById = new Map((known?.timeline ?? []).map(e => [e.id, e] as const));
        const timeline = [...knownById.values(), ...ref.timeline.filter(e => !knownById.has(e.id))];
        const never = (reason: string) => ({ status: 403 as const, reason });
        const notYet = (reason: string) => ({ status: 409 as const, reason });
        for (const e of ref.timeline) {
            if (knownById.has(e.id) || !isClock(e)) continue;
            if (!(Date.parse(e.at) <= now + CLOCK_TOLERANCE_MS)) return notYet(`The automatic ${e.action.toLowerCase()} is dated ahead of the network's clock`);
            if (e.action === 'EMERGENCY_ESCALATION') {
                const prefix = `${ref.id}:escalate:`;
                const rest = e.id.startsWith(prefix) ? e.id.slice(prefix.length) : '';
                const cut = rest.lastIndexOf(':');
                const level = Number(rest.slice(cut + 1));
                const send = cut > 0 ? timeline.find(x => x.action === 'SEND' && x.id === rest.slice(0, cut)) : undefined;
                if (!send || !Number.isInteger(level) || level < 1 || ref.priority !== 'EMERGENCY') return never('This escalation is not one the escalation clock makes');
                const dueMs = (REFERRAL_TIMING.EMERGENCY_ACK_MINUTES + (level - 1) * REFERRAL_TIMING.EMERGENCY_REALERT_MINUTES) * 60_000;
                if (!demoAccounts && now - Date.parse(send.at) + CLOCK_TOLERANCE_MS < dueMs) return notYet('This escalation is not due yet by the network\'s clock');
            } else if (e.action === 'RESERVATION_EXPIRED') {
                const prefix = `${ref.id}:reservation-expired:`;
                const reservedAt = e.id.startsWith(prefix) ? e.id.slice(prefix.length) : '';
                // A demo referral's steps are dated from when each device loaded it.
                const holds = [...timeline, ...ref.timeline.filter(x => isSeedEvent(ref, x))]
                    .filter(x => x.action === 'ACCEPT' || x.action === 'RESERVE_BED')
                    .map(x => x.at);
                if (!reservedAt || !holds.includes(reservedAt)) return never('This bed release is not one the reservation clock makes');
                if (Date.parse(reservedAt) + REFERRAL_TIMING.RESERVATION_HOLD_HOURS * 3_600_000 > now + CLOCK_TOLERANCE_MS) {
                    return notYet('This bed hold has not expired yet by the network\'s clock');
                }
            }
        }
        return null;
    }

    /**
     * Events and comments new to the relay must be the sender's own, or the
     * automatic ones any device may produce (the escalation / expiry clock).
     * Another user's change travels in their own signed request; one that has
     * not arrived yet is not refused — the sender is told to retry once it has
     * (409).
     */
    function authorshipProblem(known: ReferralRecord | undefined, ref: ReferralRecord, who: Identity): string | null {
        const isSender = (a: { userId: string; role: string; facilityId: string | null }) =>
            a.userId === who.userId && a.role === who.role && (a.facilityId ?? null) === who.facilityId;
        const knownEvents = new Set(known?.timeline.map(e => e.id) ?? []);
        for (const e of ref.timeline) {
            if (knownEvents.has(e.id) || isClock(e) || isSender(e.actor)) continue;
            // Demonstration history any evaluation device may carry — never on a production relay.
            if (demoAccounts && SEED_EVENTS.get(e.id) === `${ref.id}|${e.action}|${e.actor.userId}`) continue;
            // "Sent" is the creator's step but a fact others observe: the creator's
            // device records it when the relay acknowledges, or the receiving
            // facility's when the referral reaches them. Either may carry it.
            if (e.action === 'SEND' && who.facilityId !== null && who.facilityId === ref.toFacilityId && can(who.role, 'referral:receive')) continue;
            // Read from the patient's slip by the facility it is addressed to (settleSlip).
            if (!known && ref.fromSlip && (e.action === 'CREATE' || e.action === 'REROUTE')) continue;
            // Pre-lifecycle records rebuilt by normalizeReferral carry these; only on first arrival.
            // Party and first arrival already checked by legacyProblem.
            if (!known && isRebuiltLegacyEvent(ref, e)) continue;
            return `${e.actor.name}'s ${e.action.toLowerCase()} has not reached the network yet`;
        }
        const knownComments = new Set(known?.comments.map(c => c.id) ?? []);
        for (const c of ref.comments) if (!knownComments.has(c.id) && !isSender(c.actor) && !(demoAccounts && SEED_COMMENTS.get(c.id) === `${ref.id}|${c.actor.userId}|${c.text}`)) return `A comment by ${c.actor.name} has not reached the network yet`;
        const knownNotes = new Set((known?.treatmentNotes ?? []).map(n => n.id));
        for (const n of ref.treatmentNotes ?? []) if (!knownNotes.has(n.id) && !isSender(n.actor) && !(demoAccounts && SEED_NOTES.get(n.id) === `${ref.id}|${n.actor.userId}|${n.text}`)) return `A treatment note by ${n.actor.name} has not reached the network yet`;
        return null;
    }

    /**
     * A referral can reach the network from the patient's slip before the
     * sender's phone finds signal (lib/referrals/slip.ts). The facility it is
     * addressed to may share it, marked as a slip's copy, so its other devices
     * and the district see the patient too. It is that facility's word for what
     * the slip says, and nothing more:
     *   - only the receiving facility shares one;
     *   - beside a copy the relay holds, the slip's words change nothing: only
     *     the steps taken from it count;
     *   - the sender's own copy, from the user who raised it, replaces the
     *     slip's words when it comes. A slip whose first step is not the
     *     sender's was not theirs, and goes.
     */
    function settleSlip(known: CachedReferral | undefined, published: ReferralRecord, who: Identity):
        { ok: true; known: CachedReferral | undefined; normalized: ReferralRecord } | { ok: false; reason: string } {
        if (published.fromSlip) {
            if (!known) {
                if (who.facilityId !== published.toFacilityId || !can(who.role, 'referral:receive')) return { ok: false, reason: 'Only the facility a referral is addressed to shares one from its slip' };
                log('Referral shared from a slip', { id: published.id, by: who.userId });
            }
            return { ok: true, known, normalized: known && !known.referral.fromSlip ? completeSlipCopy(published, normalizeReferral(known.referral)) : published };
        }
        const raised = published.timeline.find(e => e.action === 'CREATE');
        if (raised?.actor.userId !== who.userId) return { ok: false, reason: 'The sending facility\'s own copy has not reached the network yet' };
        const same = known!.referral.timeline.some(e => e.id === raised.id);
        if (!same) log('Slip copy dropped: not the sender\'s referral', { id: published.id });
        return { ok: true, known: same ? { ...known!, referral: completeSlipCopy(normalizeReferral(known!.referral), published) } : undefined, normalized: published };
    }

    /**
     * The copy the relay keeps, from its own and a checked publish. mergeReferral
     * takes the top-level fields from whichever copy has the latest step, so:
     *   - a step the relay already holds counts at the relay's time for it, not
     *     at a time the publisher wrote into their copy of it;
     *   - the receiving facility stays the relay's unless this publish re-routed
     *     it (a copy from before a re-routing is only behind); if it did, the
     *     new receiver, the history and what a re-routing clears come from
     *     this publish, even when the relay holds a later step it lacks;
     *   - the status is where the steps lead (statusFromTimeline), not what the
     *     winning copy says. A late "dispatched" from the sender must not carry
     *     an arrived patient back to "accepted".
     */
    function settle(known: ReferralRecord | undefined, published: ReferralRecord): ReferralRecord {
        const held = known ? normalizeReferral(known) : undefined;
        const heldById = new Map((held?.timeline ?? []).map(e => [e.id, e] as const));
        const rerouted = published.timeline.some(e => e.action === 'REROUTE' && !heldById.has(e.id));
        let merged = mergeReferral(held, { ...published, timeline: published.timeline.map(e => heldById.get(e.id) ?? e) });
        if (held && !rerouted) {
            merged = { ...merged, toFacilityId: held.toFacilityId, toFacilityName: held.toFacilityName, toFacilityType: held.toFacilityType, routeHistory: held.routeHistory };
        } else if (held) {
            // verifyPublishedReferral checked this history extends the relay's.
            const { toFacilityId, toFacilityName, toFacilityType, routeHistory, rejection, rejectedAt, deliveredAt, acknowledgedAt, escalation, sentVia } = published;
            merged = { ...merged, toFacilityId, toFacilityName, toFacilityType, routeHistory, rejection, rejectedAt, deliveredAt, acknowledgedAt, escalation, sentVia };
        }
        const status = statusFromTimeline(merged.timeline);
        if (status && status !== merged.status) {
            log('Referral status set from its steps', { id: merged.id, copy: merged.status, steps: status });
            merged = { ...merged, status };
        }
        return merged;
    }

    /**
     * A reply from the slip is the relay's own step (slipReply below). One a
     * device carries and the relay does not hold is left out of what it keeps:
     * the device has no proof that the hospital wrote it.
     */
    function withoutUnknownReplies(known: ReferralRecord | undefined, published: ReferralRecord): ReferralRecord {
        const held = new Set(known?.timeline.map(e => e.id) ?? []);
        const timeline = published.timeline.filter(e => e.actor.role !== 'SLIP' || held.has(e.id));
        if (timeline.length === published.timeline.length) return published;
        log('Replies from a slip that this relay did not take were left out', { id: published.id, replies: published.timeline.length - timeline.length });
        return { ...published, timeline };
    }

    /** The entry with the replies that came from its slip before it did. */
    async function withHeldReplies(entry: CachedReferral): Promise<{ entry: CachedReferral; fresh: NotificationRecord[] }> {
        const { id } = entry.referral;
        const held = await store.getHeldReplies(id);
        if (!held) return { entry, fresh: [] };
        const now = Date.now();
        const fresh: NotificationRecord[] = [];
        for (const reply of held.replies) {
            if (now - Date.parse(reply.at) > HELD_REPLY_MS || !keyFits(entry.referral, reply.key)) continue;
            const added = addReply(entry, reply, await allUsers(), now);
            if (typeof added === 'string') {
                log('A waiting reply from the slip was left out', { id, reason: added });
                continue;
            }
            entry = added.entry;
            fresh.push(...added.fresh);
        }
        return { entry, fresh };
    }

    async function acceptReferral(payload: unknown, who: Identity | null): Promise<Result<{ entry: CachedReferral; fresh: NotificationRecord[]; replied: boolean }>> {
        if (!who) return { ok: false, status: 401, reason: 'Sign in to publish referrals' };
        const body = payload as { referral?: ReferralRecord; notifications?: NotificationRecord[] } | undefined;
        const incoming = body?.referral;
        if (!incoming || typeof incoming.id !== 'string' || !Array.isArray(incoming.timeline)) {
            return { ok: false, status: 400, reason: 'Body must carry a referral with an id and a timeline' };
        }
        return store.withLock(`referral:${incoming.id}`, async () => {
            let known = await store.getReferral(incoming.id);
            const first = !known;
            let normalized = normalizeReferral(incoming);
            const party = partyProblem(known?.referral, normalized, who);
            if (party) return { ok: false, status: 403, reason: party } as const;
            // A copy read from the patient's slip, or the sender's own arriving after one.
            if (normalized.fromSlip || known?.referral.fromSlip) {
                const slip = settleSlip(known, normalized, who);
                if (!slip.ok) return { ok: false, status: 409, reason: slip.reason, retry: true } as const;
                ({ known, normalized } = slip);
            }
            const verdict = verifyPublishedReferral(known?.referral, normalized);
            if (!verdict.ok) return { ok: false, status: 403, reason: verdict.message } as const;
            normalized = withoutUnknownReplies(known?.referral, normalized);
            const legacy = legacyProblem(known?.referral, normalized, who);
            if (legacy) return { ok: false, status: 403, reason: legacy } as const;
            const clock = clockProblem(known?.referral, normalized, Date.now());
            if (clock) return { ok: false, status: clock.status, reason: clock.reason, ...(clock.status === 409 ? { retry: true } : {}) } as const;
            const problem = authorshipProblem(known?.referral, normalized, who);
            if (problem) return { ok: false, status: 409, reason: problem, retry: true } as const;

            const merged = settle(known?.referral, normalized);
            const seen = new Set((known?.notifications ?? []).map(n => n.id));
            const fresh = (Array.isArray(body?.notifications) ? body!.notifications : []).filter(n => n && typeof n.id === 'string' && !seen.has(n.id));
            let entry: CachedReferral = { ...known, referral: merged, notifications: [...(known?.notifications ?? []), ...fresh].slice(-60), ts: Date.now() };
            const waiting = first ? await withHeldReplies(entry) : null;
            const replied = Boolean(waiting && waiting.entry !== entry);
            if (waiting) {
                entry = waiting.entry;
                fresh.push(...waiting.fresh);
            }
            await store.putReferral(entry);
            if (replied) await store.dropHeldReplies(incoming.id);
            return { ok: true, value: { entry, fresh, replied } } as const;
        }).then(async result => {
            // A referred patient is one the district acts on, from now on.
            if (result.ok) await markDistrictScope(result.value.entry.referral.patientId);
            return result;
        });
    }

    /** A wrong or unknown key counts against the address it came from, so that keys cannot be tried. */
    async function slipMiss(address: string | null): Promise<void> {
        if (address) await store.recordPinFailure(`slip:${address}`, SLIP_WINDOW_SECONDS);
    }
    const slipBlocked = async (address: string | null): Promise<Result<never> | null> =>
        address && (await store.pinFailures(`slip:${address}`)) >= MAX_SLIP_MISSES
            ? { ok: false, status: 429, reason: 'Too many requests from this network. Try again in an hour, or phone the sending centre' }
            : null;
    const slipUnknown: Result<never> = { ok: false, status: 404, reason: 'The network does not have this referral yet' };

    /** The referral, for whoever holds its slip or SMS (./slipReply.ts). */
    async function viewSlip(body: unknown, address: string | null): Promise<Result<SlipView | { movedTo: string }>> {
        const asked = readSlipKey(body);
        if (!asked) return { ok: false, status: 400, reason: 'Send the referral and its key' };
        const blocked = await slipBlocked(address);
        if (blocked) return blocked;
        const entry = await store.getReferral(asked.id);
        if (!entry || !keyFits(entry.referral, asked.key)) {
            await slipMiss(address);
            return slipUnknown;
        }
        const ref = normalizeReferral(entry.referral);
        if (asked.round !== undefined && asked.round !== (ref.routeHistory?.length ?? 0)) return { ok: true, value: { movedTo: ref.toFacilityName } };
        return { ok: true, value: slipView(ref, (await allFacilities()).find(f => f.id === ref.fromFacilityId)?.contact) };
    }

    /** A hospital's answer from the slip: added to the referral, or held until the referral arrives. */
    async function replyFromSlip(body: unknown, address: string | null): Promise<Result<{ held: boolean }>> {
        const asked = readSlipKey(body);
        const reply = readReply(body, Date.now());
        if (!asked || typeof reply === 'string') return { ok: false, status: 400, reason: typeof reply === 'string' ? reply : 'Send the referral and its key' };
        const blocked = await slipBlocked(address);
        if (blocked) return blocked;
        if ((await store.recordPinFailure(`slip-reply:${asked.id}`, SLIP_WINDOW_SECONDS)) > MAX_SLIP_REPLIES) {
            return { ok: false, status: 429, reason: 'Too many replies to this referral. Phone the sending centre' };
        }
        type Answer = Result<{ held: boolean; entry?: CachedReferral; fresh?: NotificationRecord[] }>;
        const result = await store.withLock(`referral:${asked.id}`, async (): Promise<Answer> => {
            const known = await store.getReferral(asked.id);
            if (!known) {
                // Counted like a wrong key: a hospital has a few such patients, not thirty in an hour.
                await slipMiss(address);
                const waiting = (await store.getHeldReplies(asked.id))?.replies ?? [];
                if (waiting.some(r => r.replyId === reply.replyId)) return { ok: true, value: { held: true } };
                if (waiting.length >= MAX_HELD_REPLIES) return { ok: false, status: 429, reason: 'Too many replies to this referral. Phone the sending centre' };
                await store.putHeldReplies({ id: asked.id, replies: [...waiting, reply], ts: Date.now() });
                log('Reply from a slip held until its referral arrives', { id: asked.id, code: reply.code });
                return { ok: true, value: { held: true } };
            }
            if (!keyFits(known.referral, reply.key)) {
                await slipMiss(address);
                return { ok: false, status: 403, reason: 'This slip does not match the referral' };
            }
            const added = addReply(known, reply, await allUsers(), Date.now());
            if (typeof added === 'string') return { ok: false, status: 409, reason: added };
            if (added.entry !== known) await store.putReferral(added.entry);
            return { ok: true, value: { held: false, ...added } };
        });
        if (!result.ok) return result;
        const { held, entry, fresh } = result.value;
        if (entry) {
            log('Referral answered from its slip', { id: asked.id, code: reply.code });
            forwardReferral(entry, fresh ?? []);
        }
        return { ok: true, value: { held } };
    }

    /** Send a referral change to every other connected socket whose user may see it. */
    function forwardReferral(entry: CachedReferral, fresh: NotificationRecord[], exceptSocketId?: string): number {
        if (!io) return 0;
        let sent = 0;
        for (const peer of io.sockets.sockets.values()) {
            if (peer.id === exceptSocketId) continue;
            const who = peer.data.identity as Identity | null | undefined;
            if (!who || !mayReceive(who, entry.referral)) continue;
            peer.emit('referral:update', { referral: entry.referral, notifications: notificationsFor(who, fresh) });
            sent += 1;
        }
        sharePatientOf(entry.referral);
        return sent;
    }

    /**
     * A directory entry as this user may see it. A device keeps PIN hashes so
     * its own staff can sign in offline — so it gets the hashes of the signed-in
     * user and of staff at the same facility, and no one else's. Anyone else's
     * hash on a phone is something to brute-force a short PIN from; a district
     * officer's or the Super Admin's never leaves the relay except to them.
     */
    function userFor(who: Identity, user: StaffUser): StaffUser {
        if (user.id === who.userId || (who.facilityId !== null && user.facilityId === who.facilityId)) return user;
        const { pinHash: _withheld, ...rest } = user;
        return { ...rest, pinHashWithheld: true };
    }

    /** Send a changed directory entry to each signed-in socket, as that user may see it. */
    function emitUser(user: StaffUser, except?: Socket) {
        if (!io) return;
        for (const peer of io.sockets.sockets.values()) {
            if (peer.id === except?.id) continue;
            const who = peer.data.identity as Identity | null | undefined;
            if (who) peer.emit('user:update', { user: userFor(who, user) });
        }
    }

    const clock = createClock({
        store,
        directory: allUsers,
        phoneOf: async id => (await allFacilities()).find(f => f.id === id)?.contact,
        changed: (entry, fresh) => { forwardReferral(entry, fresh); },
        alerts,
        neverText: id => demoAccounts && SEED_REFERRAL_IDS.includes(id),
        log,
    });

    /** Every referral held, with whatever the clock had due already done. */
    async function currentReferrals(): Promise<CachedReferral[]> {
        const held = await store.listReferrals();
        return clockOnRequests && (await clock.run(Date.now(), held)) > 0 ? store.listReferrals() : held;
    }

    async function catchUpFor(who: Identity, since: number) {
        const [referrals, resources, tickets, users, facilities] = await Promise.all([currentReferrals(), store.listResources(), store.listTickets(), store.listUsers(), allFacilities()]);
        return {
            referrals: referrals
                .filter(e => e.ts > since && mayReceive(who, e.referral))
                .map(e => ({ referral: e.referral, notifications: notificationsFor(who, e.notifications) })),
            // Capacity is shared on purpose: the referral form shows every
            // facility's live availability so nobody refers into a full hospital.
            resources,
            tickets,
            // With PIN hashes only for staff who could sign in on this device (userFor).
            users: users.map(u => userFor(who, u)),
            // The whole list, like the directory: a device that missed a change gets it here.
            facilities,
            serverTime: Date.now(),
        };
    }

    // ── capacity, maintenance, directory ─────────────────────────────────────

    /** Facility resources change beds: only their managers may publish them. */
    function mayPublishResources(who: Identity | null, facilityId: string, reason: unknown): boolean {
        if (!who) return false;
        const own = isDistrictWide(who.role) || who.facilityId === facilityId;
        if (can(who.role, 'capacity:manage') && own) return true;
        // Admission and discharge move occupancy as a consequence of a referral
        // action the workflow already authorised at that facility.
        return reason === 'OCCUPANCY' && who.facilityId === facilityId && (can(who.role, 'referral:arrival') || can(who.role, 'referral:discharge'));
    }

    const refuse = (who: Identity | null, message: string): Result<never> => ({ ok: false, status: who ? 403 : 401, reason: message });

    async function publishResources(body: unknown, who: Identity | null): Promise<Result<FacilityResources>> {
        const b = body as { resources?: FacilityResources; reason?: string } | undefined;
        if (!b?.resources?.facilityId) return { ok: false, status: 400, reason: 'resources missing' };
        if (!mayPublishResources(who, b.resources.facilityId, b.reason)) return refuse(who, 'Only that facility\'s bed manager may change its resources');
        await store.putResources(b.resources);
        return { ok: true, value: b.resources };
    }

    async function publishTicket(body: unknown, who: Identity | null): Promise<Result<MaintenanceTicket>> {
        const ticket = (body as { ticket?: MaintenanceTicket } | undefined)?.ticket;
        if (!ticket?.facilityId) return { ok: false, status: 400, reason: 'ticket missing' };
        if (!who || !can(who.role, 'maintenance:manage') || !(isDistrictWide(who.role) || who.facilityId === ticket.facilityId)) {
            return refuse(who, 'Only that facility\'s bed manager may log maintenance');
        }
        await store.putTicket(ticket);
        return { ok: true, value: ticket };
    }

    async function publishUser(body: unknown, who: Identity | null): Promise<Result<StaffUser>> {
        const user = (body as { user?: StaffUser } | undefined)?.user;
        if (!user?.id) return { ok: false, status: 400, reason: 'user missing' };
        if (!who || !can(who.role, 'admin:users')) return refuse(who, 'Only the Super Admin may change users');
        const existing = await directoryUser(user.id);
        const posting = await postingProblem(user, existing);
        if (posting) return { ok: false, status: 400, reason: posting };
        // An edit that does not set a new PIN keeps the old one. "Withheld" is
        // how a device was shown someone else's entry, not part of the entry.
        const { pinHashWithheld: _shownWithheld, ...entry } = user;
        const stored = { ...entry, pinHash: entry.pinHash ?? existing?.pinHash };
        await store.putUser(stored);
        // A new PIN from the Super Admin is how a locked account is opened again.
        if (user.pinHash && user.pinHash !== existing?.pinHash) {
            await store.clearPinFailures(user.id);
            await store.clearPinFailures(`day:${user.id}`);
        }
        return { ok: true, value: stored };
    }

    /**
     * A posting must be somewhere the network's list has, at a tier the role
     * works at (ROLE_FACILITY_TIERS): an ANM posted at a district hospital, or at
     * a facility no device knows, is addressed referrals nobody can route. A
     * new posting may not be at a retired facility; staff already there can
     * still be edited, deactivated or given a new PIN.
     */
    async function postingProblem(user: StaffUser, existing: StaffUser | undefined): Promise<string | null> {
        if (!STAFF_ROLES.includes(user.role)) return `${String(user.role)} is not a role`;
        const tiers = ROLE_FACILITY_TIERS[user.role];
        const facilityId = user.facilityId ?? null;
        if (tiers.length === 0) return facilityId ? `A ${user.role} is not posted at a facility` : null;
        const facility = facilityId ? (await allFacilities()).find(f => f.id === facilityId) : undefined;
        if (!facility) return `No facility ${String(facilityId)} on the network — a ${user.role} is posted at a ${tiers.join(' / ')}`;
        if (!tiers.includes(facility.type)) return `A ${user.role} is posted at a ${tiers.join(' / ')}, and ${facility.name} is a ${facility.type}`;
        if (facility.retired && existing?.facilityId !== facility.id) return `${facility.name} is retired — post them at a facility in use`;
        return null;
    }

    /**
     * A Super Admin's change to the facility directory: a new facility
     * (`create`), or an edit, a retirement or a restoration of one. The change is
     * checked against the whole list it would leave (lib/config/districtConfigProblems.ts)
     * and stamped with the relay's clock and the signed-in user — never what the
     * sender wrote — so every device shows the same "as of".
     */
    async function publishFacility(body: unknown, who: Identity | null): Promise<Result<Facility>> {
        if (!who || !can(who.role, 'admin:facilities')) return refuse(who, 'Only the Super Admin may change the facility list');
        const b = (body ?? {}) as { facility?: unknown; create?: unknown };
        const sent = b.facility as Record<string, unknown> | null | undefined;
        if (!sent || typeof sent !== 'object' || Array.isArray(sent) || typeof sent.id !== 'string') {
            return { ok: false, status: 400, reason: 'Send { facility, create } with the facility\'s record key (id)' };
        }
        if (JSON.stringify(sent).length > MAX_FACILITY_BYTES) return { ok: false, status: 400, reason: 'This facility entry is too large' };
        const facility: Record<string, unknown> = {};
        for (const key of FACILITY_FIELDS) if (sent[key] !== undefined) facility[key] = sent[key];
        const create = b.create === true;
        // One lock for the whole list, not one per facility: a change is checked
        // against the others (its parent, the chain to a district hospital), so a
        // retirement and a new facility under it must not both pass at once.
        return store.withLock('facility:directory', async () => {
            const list = await allFacilities();
            const problems = facilityChangeProblems(list, { facility, create });
            if (problems.length) return { ok: false, status: 400, reason: problems.join('; ') } as const;
            const current = list.find(f => f.id === facility.id);
            if (facility.retired !== true) delete facility.retired;
            const stored = { ...facility, updatedAt: new Date().toISOString(), updatedBy: { userId: who.userId, name: who.name } } as unknown as Facility;
            await store.putFacility(stored);
            const change = !current ? 'added' : stored.retired && !current.retired ? 'retired' : !stored.retired && current.retired ? 'restored' : 'edited';
            const fields = FACILITY_FIELDS.filter(k => JSON.stringify(current?.[k]) !== JSON.stringify(stored[k]));
            log('Facility directory changed', { id: stored.id, change, fields, by: who.userId, name: who.name });
            return { ok: true, value: stored } as const;
        });
    }

    // ── patient records: who holds them ──────────────────────────────────────

    type PatientLike = { id: string; registeredAtFacilityId?: unknown; triageStatus?: unknown; highRiskFlags?: unknown };

    /** For each patient, the facilities their referrals came from or went to. */
    async function referralFacilities(): Promise<Map<string, Set<string>>> {
        const byPatient = new Map<string, Set<string>>();
        for (const { referral } of await store.listReferrals()) {
            const facilities = byPatient.get(referral.patientId) ?? new Set<string>();
            facilities.add(referral.fromFacilityId);
            facilities.add(referral.toFacilityId);
            byPatient.set(referral.patientId, facilities);
        }
        return byPatient;
    }

    /**
     * Whose devices may hold a patient's record: the facility that registered
     * them, any facility one of their referrals came from or went to, and the
     * district-wide roles. Records used to go to every device that could view
     * patients, so a phone lost at one sub-centre carried every patient in the
     * district.
     */
    function mayHoldPatient(who: Identity, patient: PatientLike, facilities: Set<string> | undefined): boolean {
        if (!can(who.role, 'patient:view')) return false;
        if (isDistrictWide(who.role)) return true;
        if (!who.facilityId) return false;
        return patient.registeredAtFacilityId === who.facilityId || Boolean(facilities?.has(who.facilityId));
    }

    /** RED, or flagged high-risk: a patient the district must be able to act on. */
    function needsDistrictAction(patient: PatientLike): boolean {
        return patient.triageStatus === 'RED' || (Array.isArray(patient.highRiskFlags) && patient.highRiskFlags.length > 0);
    }

    /**
     * Is this record sent to this user's devices? Facility staff: whenever they
     * may hold it. A district role may read any record, but by default its
     * devices are sent only those the district acts on — ever RED, ever flagged
     * high-risk, ever referred — not every patient in the district: totals come
     * from the district service, and an officer's lost phone would otherwise
     * carry everyone. NALAMMESH_DISTRICT_DEVICE_RECORDS=all sends them all.
     */
    function sentToDevicesOf(who: Identity, entry: Pick<CachedPatient, 'patient' | 'districtScopeAt'>, facilities: Set<string> | undefined): boolean {
        if (!mayHoldPatient(who, entry.patient, facilities)) return false;
        if (!isDistrictWide(who.role) || districtDeviceRecords === 'all') return true;
        return entry.districtScopeAt !== undefined || Boolean(facilities?.size) || needsDistrictAction(entry.patient);
    }

    /** A patient became one the district acts on (a referral): sticky, under the patient's own lock. */
    async function markDistrictScope(patientId: string): Promise<void> {
        if (typeof patientId !== 'string' || !patientId) return;
        await store.withLock(`patient:${patientId}`, async () => {
            const entry = (await store.listPatients()).find(e => e.patient.id === patientId);
            if (!entry || entry.districtScopeAt !== undefined) return;
            await store.putPatient({ ...entry, districtScopeAt: Date.now() });
        });
    }

    type Published = { id: string; stale: boolean; combined: boolean; patient: PatientLike };

    async function publishPatient(patient: unknown, who: Identity | null): Promise<Result<Published>> {
        const p = patient as (PatientLike & { timestamp?: string; updatedAt?: string }) | undefined;
        if (!who) return refuse(who, 'Sign in to share patient records');
        if (!can(who.role, 'patient:register')) return refuse(who, `${who.role} may not register patients`);
        // Anything that is not a patient record is refused here, before it can be
        // stored and handed to every device that catches up (./patientShape.ts).
        const problem = patientProblem(patient);
        if (problem || typeof p?.id !== 'string') return { ok: false, status: 400, reason: problem ?? 'body must be a patient record with an id' };
        // Locked per patient, like referrals: two copies arriving together on the
        // hosted relay must not both pass the version check and race to be written.
        return store.withLock(`patient:${p.id}`, () => publishPatientLocked(p as PatientLike & { id: string; timestamp?: string; updatedAt?: string }, who));
    }

    async function publishPatientLocked(p: PatientLike & { id: string; timestamp?: string; updatedAt?: string }, who: Identity): Promise<Result<Published>> {
        // A record is changed by those who may hold it: judged on the copy the relay
        // already has, so a record cannot be moved to another facility by re-sending
        // it with a different one. A record that names no facility (an older build)
        // and is new here is taken as sent.
        const knownEntry = (await store.listPatients()).find(e => e.patient.id === p.id);
        const known = knownEntry?.patient as (PatientLike & { timestamp?: string; updatedAt?: string }) | undefined;
        const subject = known ?? p;
        const facilities = (await referralFacilities()).get(p.id);
        if (subject.registeredAtFacilityId !== undefined && !mayHoldPatient(who, subject, facilities)) {
            return refuse(who, 'This patient is registered at another facility, with no referral to yours');
        }
        const version = (r: { timestamp?: string; updatedAt?: string }) => patientVersion({ timestamp: r.timestamp ?? '', updatedAt: r.updatedAt });
        // A device whose clock runs ahead would otherwise win every later
        // comparison: a record stamped next year could not be corrected by anyone
        // until next year. A version beyond the relay's own clock (plus a little
        // drift) is brought back to now, and the corrected copy is what is kept
        // and passed on — the sender gets it back too.
        const now = Date.now();
        if (version(p) > now + CLOCK_TOLERANCE_MS) {
            log('Patient record stamped in the future — clamped to the relay clock', { id: p.id, by: who.userId, aheadMinutes: Math.round((version(p) - now) / 60000) });
            p = { ...p, updatedAt: new Date(now).toISOString() };
            if (Date.parse(p.timestamp ?? '') > now + CLOCK_TOLERANCE_MS) p.timestamp = new Date(now).toISOString();
        }
        // Once the district acts on a patient, it keeps their record — even if
        // this copy, or the newer one kept instead of it, is no longer RED.
        const districtScopeAt = knownEntry?.districtScopeAt ?? (needsDistrictAction(p) || facilities?.size ? now : undefined);
        // Merged with the copy already here, not swapped for it: a visit, a
        // clinician's triage or a risk flag that either copy has is kept, and the
        // rest comes from the later one (lib/sync/patientMerge.ts). An older copy
        // with nothing new is accepted, not an error — the sender's outbox has
        // nothing to retry — and the sender is handed the copy to keep.
        const merged = mergePatients(known as Mergeable | undefined, p as unknown as Mergeable);
        if (!merged.changed && knownEntry) {
            if (districtScopeAt !== undefined && knownEntry.districtScopeAt === undefined) await store.putPatient({ ...knownEntry, districtScopeAt });
            return { ok: true, value: { id: p.id, stale: true, combined: false, patient: known as typeof p } };
        }
        const kept = merged.patient as unknown as typeof p;
        // `ts` is when the relay received this change, on the relay's clock like
        // the referral cache and the catch-up cursor, so a device catching up
        // after an edit gets the edit, not only records registered since.
        await store.putPatient({ patient: kept as { id: string }, ts: now, ...(districtScopeAt !== undefined ? { districtScopeAt } : {}) });
        return { ok: true, value: { id: p.id, stale: false, combined: merged.combined, patient: kept } };
    }

    /**
     * The records this user may hold that changed after `since` — or that became
     * theirs after it: a patient registered last week and referred to this
     * facility today is new to it today.
     */
    async function patientsFor(who: Identity, since: number) {
        const facilities = await referralFacilities();
        const referredSince = new Set(
            (await store.listReferrals())
                .filter(e => e.ts > since && who.facilityId !== null && (e.referral.toFacilityId === who.facilityId || e.referral.fromFacilityId === who.facilityId))
                .map(e => e.referral.patientId)
        );
        // A district device's cursor may be past the record's last change when the
        // patient becomes one the district acts on (referred today, registered last week).
        const becameTheirs = (e: CachedPatient) => isDistrictWide(who.role) && (e.districtScopeAt ?? 0) > since;
        return (await store.listPatients())
            .filter(e => (e.ts > since || referredSince.has(e.patient.id) || becameTheirs(e)) && sentToDevicesOf(who, e as CachedPatient & { patient: PatientLike }, facilities.get(e.patient.id)))
            .sort((a, b) => a.ts - b.ts)
            .map(e => e.patient);
    }

    /** Send a patient record to the connected devices that may hold it. */
    async function emitPatient(patient: PatientLike, exceptSocketId?: string): Promise<void> {
        if (!io) return;
        const facilities = (await referralFacilities()).get(patient.id);
        const stored = (await store.listPatients()).find(e => e.patient.id === patient.id);
        const entry = { patient, districtScopeAt: stored?.districtScopeAt };
        for (const peer of io.sockets.sockets.values()) {
            if (peer.id === exceptSocketId) continue;
            const who = peer.data.identity as Identity | null | undefined;
            if (who && sentToDevicesOf(who, entry, facilities)) peer.emit('patient:sync', patient);
        }
    }

    /** A referral makes its patient's record the receiving facility's too: send it there. */
    function sharePatientOf(referral: ReferralRecord): void {
        void (async () => {
            const cached = (await store.listPatients()).find(e => e.patient.id === referral.patientId);
            if (cached) await emitPatient(cached.patient as PatientLike);
        })().catch(error => log('Patient hand-over failed', { error: error instanceof Error ? error.message : String(error) }));
    }

    // ── HTTP ─────────────────────────────────────────────────────────────────

    const app = express();
    app.use((req, res, next) => {
        // The app is served from another origin (Vercel, another port, the APK).
        // Identity is a bearer token, not a cookie; which origins a browser may
        // call from is the deployment's choice (./origins.ts).
        const origin = req.header('origin');
        if (!originAllowed(origins, origin, req.header('host'))) {
            return res.status(403).json({ error: 'This relay does not answer pages served from that origin (NALAMMESH_ALLOWED_ORIGINS)' });
        }
        if (origins.any) res.setHeader('Access-Control-Allow-Origin', '*');
        else if (origin) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Vary', 'Origin');
        }
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        // Responses carry session tokens and patient records: no cache on the
        // way may keep them, and none is to be read as anything but JSON.
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (req.method === 'OPTIONS') return res.sendStatus(204);
        next();
    });
    // 3 MB: a 20-second voice note for Bhashini, as base64 WAV, is about 1 MB.
    app.use(express.json({ limit: '3mb' }));

    /**
     * Express 4 does not catch a rejected async handler: without this, a store
     * that cannot be reached would crash the relay instead of answering. 503 is
     * what the app reads as "not sent yet" — it keeps the change and retries.
     */
    const route = (handler: (req: express.Request, res: express.Response) => Promise<unknown>) =>
        (req: express.Request, res: express.Response) => {
            handler(req, res).catch((error: unknown) => {
                log('Relay request failed', { path: req.path, error: error instanceof Error ? error.message : String(error) });
                if (!res.headersSent) res.status(503).json({ error: 'The relay could not reach its store. Try again shortly' });
            });
        };

    /** Whose connection this is: the proxy's word only where a proxy is trusted. */
    function callerAddress(req: express.Request): string | null {
        if (trustProxy) {
            const last = (req.header('x-forwarded-for') ?? '').split(',').map(part => part.trim()).filter(Boolean).pop();
            if (last) return last;
        }
        return req.socket.remoteAddress ?? null;
    }

    /** Bed counts and maintenance entries go to signed-in devices only. */
    function emitSignedIn(event: string, payload: object, exceptSocketId?: string): void {
        if (!io) return;
        for (const peer of io.sockets.sockets.values()) {
            if (peer.id !== exceptSocketId && peer.data.identity) peer.emit(event, payload);
        }
    }

    /** The facility list is public (GET /api/facilities): a change goes to every socket. */
    function emitFacility(facility: Facility, exceptSocketId?: string): void {
        if (!io) return;
        for (const peer of io.sockets.sockets.values()) if (peer.id !== exceptSocketId) peer.emit('facility:update', { facility });
    }

    const send = <T,>(res: express.Response, result: Result<T>, ok: (value: T) => object, status = 202) =>
        result.ok ? res.status(status).json(ok(result.value)) : res.status(result.status).json({ error: result.reason, ...(result.retry ? { retry: true } : {}) });

    app.post('/api/auth/login', route(async (req, res) => {
        // An evaluation build keeps each device's records key under a public
        // demonstration secret too (lib/security/vault.ts), so it must never
        // sign real staff in. A production relay signs in only an app that
        // says it is a production build: an evaluation build says otherwise,
        // and one from before builds said anything says nothing.
        if (!demoAccounts && (req.body ?? {}).build !== 'production') {
            log('Sign-in refused: not a production build of the app', { build: String((req.body ?? {}).build ?? 'unstated') });
            return res.status(403).json({ error: 'This relay holds real records and signs in only the production build of the app. Install that build' });
        }
        const result = await signIn(req.body, callerAddress(req));
        send(res, result, v => v, 200);
    }));

    app.get('/api/auth/me', route(async (req, res) => {
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Not signed in, or the session has expired' });
        res.json(who);
    }));

    app.get('/api/referrals/since/:timestamp', route(async (req, res) => {
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Sign in to read referrals' });
        if (!can(who.role, 'referral:view')) return res.status(403).json({ error: `${who.role} may not read referrals` });
        const since = Number(req.params.timestamp);
        if (!Number.isFinite(since) || since < 0) return res.status(400).json({ error: 'timestamp must be Unix ms' });
        res.json(await catchUpFor(who, since));
    }));

    app.post('/api/referrals/publish', route(async (req, res) => {
        const result = await acceptReferral(req.body, await fromRequest(req));
        if (result.ok) forwardReferral(result.value.entry, result.value.fresh);
        send(res, result, v => ({ ok: true, id: v.entry.referral.id }));
    }));

    // Evaluation clean-up: keep the newest `keep` hand-made referrals and remove
    // the rest. The shipped demo referrals are never touched, and a production
    // relay — whose referrals are real — refuses outright.
    app.post('/api/referrals/prune', route(async (req, res) => {
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Sign in to clean up referrals' });
        if (!demoAccounts) return res.status(403).json({ error: 'A production relay holds real referrals; they are never deleted' });
        if (who.role !== 'DHO' && who.role !== 'SUPER_ADMIN') return res.status(403).json({ error: `${who.role} may not delete referrals` });
        const keep = Number((req.body ?? {}).keep);
        if (!Number.isInteger(keep) || keep < 0 || keep > 50) return res.status(400).json({ error: 'keep must be a whole number from 0 to 50' });
        const seeded = new Set(SEED_REFERRAL_IDS);
        const madeByHand = (await store.listReferrals())
            .filter(e => !seeded.has(e.referral.id))
            .sort((x, y) => String(y.referral.referredAt).localeCompare(String(x.referral.referredAt)));
        const kept = madeByHand.slice(0, keep).map(e => e.referral.id);
        const removed = madeByHand.slice(keep).map(e => e.referral.id);
        const n = await store.deleteReferrals(removed);
        log('Evaluation referrals pruned', { by: who.userId, kept, removed });
        res.json({ ok: true, kept, removed, deleted: n });
    }));

    app.post('/api/resources/publish', route(async (req, res) => {
        const result = await publishResources(req.body, await fromRequest(req));
        if (result.ok) emitSignedIn('resources:update', { resources: result.value });
        send(res, result, () => ({ ok: true }));
    }));

    app.post('/api/tickets/publish', route(async (req, res) => {
        const result = await publishTicket(req.body, await fromRequest(req));
        if (result.ok) emitSignedIn('ticket:update', { ticket: result.value });
        send(res, result, () => ({ ok: true }));
    }));

    app.post('/api/users/publish', route(async (req, res) => {
        const result = await publishUser(req.body, await fromRequest(req));
        if (result.ok) emitUser(result.value);
        send(res, result, () => ({ ok: true }));
    }));

    // Public: every field is in the app's own bundle already, and a device that
    // is not signed in (the sign-in screen, /facilities) still needs the list.
    app.get('/api/facilities', route(async (_req, res) => {
        res.json({ facilities: await allFacilities(), serverTime: Date.now() });
    }));

    app.post('/api/facilities/publish', route(async (req, res) => {
        const result = await publishFacility(req.body, await fromRequest(req));
        if (result.ok) emitFacility(result.value);
        // The entry as stored, with the relay's stamp, for the sender to keep.
        send(res, result, facility => ({ ok: true, facility }));
    }));

    app.get('/api/sync/since/:timestamp', route(async (req, res) => {
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Sign in to read patient records' });
        if (!can(who.role, 'patient:view')) return res.status(403).json({ error: `${who.role} may not read patient records` });
        const since = Number(req.params.timestamp);
        if (!Number.isFinite(since) || since < 0) return res.status(400).json({ error: 'timestamp must be a Unix epoch value in milliseconds' });
        const records = await patientsFor(who, since);
        res.json({ since, serverTime: Date.now(), count: records.length, records });
    }));

    app.post('/api/sync/patient', route(async (req, res) => {
        const result = await publishPatient(req.body, await fromRequest(req));
        // A stale copy is kept from no one but passed on to no one either.
        if (result.ok && !result.value.stale) await emitPatient(result.value.patient);
        // `record`: the copy the relay holds — the newer one when the sender's was
        // stale, the corrected one when its clock ran ahead.
        send(res, result, v => ({ accepted: true, id: v.id, stale: v.stale, combined: v.combined, record: v.patient, serverTime: Date.now() }));
    }));

    // ── ABHA (citizen) verification — public: a citizen has no staff token ──
    const abhaFailure = (res: express.Response, error: unknown) => {
        if (error instanceof AbdmError) return res.status(error.status).json({ error: error.message });
        throw error;
    };

    // ── the slip's own page — public: the hospital has no account ────────────
    app.post('/api/slip/view', route(async (req, res) => send(res, await viewSlip(req.body, callerAddress(req)), v => v, 200)));
    app.post('/api/slip/reply', route(async (req, res) => send(res, await replyFromSlip(req.body, callerAddress(req)), v => ({ ok: true, ...v }))));

    app.post('/api/abha/otp', route(async (req, res) => {
        if (!abdm) return res.status(503).json({ error: 'ABHA verification is not configured on this server (ABDM sandbox credentials are not set)' });
        const abhaNumber = normaliseAbhaNumber(String((req.body as { abhaNumber?: unknown })?.abhaNumber ?? ''));
        if (!abhaNumber) return res.status(400).json({ error: 'An ABHA number is 14 digits, e.g. 91-1234-5678-9012' });
        // Each request texts the citizen: cap them per number so nobody can flood a phone.
        if ((await store.recordPinFailure(`abha-otp:${abhaNumber}`, ABHA_OTP_WINDOW_SECONDS)) > ABHA_OTP_REQUESTS) {
            return res.status(429).json({ error: 'Too many OTPs were asked for with this ABHA number. Try again in 15 minutes' });
        }
        try {
            res.json(await abdm.requestOtp(abhaNumber));
        } catch (error) {
            abhaFailure(res, error);
        }
    }));

    app.post('/api/abha/verify', route(async (req, res) => {
        if (!abdm) return res.status(503).json({ error: 'ABHA verification is not configured on this server (ABDM sandbox credentials are not set)' });
        const { txnId, otp } = (req.body ?? {}) as { txnId?: unknown; otp?: unknown };
        if (typeof txnId !== 'string' || !txnId || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
            return res.status(400).json({ error: 'Send the transaction id and the 6-digit OTP' });
        }
        if ((await store.recordPinFailure(`abha-verify:${txnId}`, ABHA_OTP_WINDOW_SECONDS)) > ABHA_VERIFY_ATTEMPTS) {
            return res.status(429).json({ error: 'Too many attempts. Ask for a new OTP' });
        }
        try {
            const account = await abdm.verifyOtp(txnId, otp);
            log('ABHA verified', { status: account.status });
            res.json({ verified: true, account });
        } catch (error) {
            abhaFailure(res, error);
        }
    }));

    // ── Bhashini (staff) — speech recognition and translation ─────────────────
    const bhashiniFailure = (res: express.Response, error: unknown) => {
        if (error instanceof BhashiniError) return res.status(error.status).json({ error: error.message });
        throw error;
    };
    const notConfigured = { error: 'Bhashini is not configured on this server (BHASHINI_USER_ID, BHASHINI_ULCA_API_KEY and BHASHINI_PIPELINE_ID are not set)' };

    app.post('/api/bhashini/asr', route(async (req, res) => {
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Sign in to use voice input' });
        if (!bhashini) return res.status(503).json(notConfigured);
        const { audio, language, samplingRate } = (req.body ?? {}) as { audio?: unknown; language?: unknown; samplingRate?: unknown };
        if (typeof audio !== 'string' || audio.length < 100) return res.status(400).json({ error: 'Send the recording as base64 WAV in "audio"' });
        if (!isBhashiniLanguage(language)) return res.status(400).json({ error: 'language must be en, hi or mr' });
        const rate = Number(samplingRate);
        if (!Number.isInteger(rate) || rate < 8000 || rate > 48000) return res.status(400).json({ error: 'samplingRate must be 8000–48000' });
        try {
            res.json({ text: await bhashini.transcribe(audio, language, rate) });
        } catch (error) {
            bhashiniFailure(res, error);
        }
    }));

    app.post('/api/bhashini/translate', route(async (req, res) => {
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Sign in to translate' });
        if (!bhashini) return res.status(503).json(notConfigured);
        const { text, source, target } = (req.body ?? {}) as { text?: unknown; source?: unknown; target?: unknown };
        if (typeof text !== 'string' || !text.trim() || text.length > 2000) return res.status(400).json({ error: 'text must be 1–2000 characters' });
        if (!isBhashiniLanguage(source) || !isBhashiniLanguage(target)) return res.status(400).json({ error: 'source and target must be en, hi or mr' });
        try {
            res.json({ text: await bhashini.translate(text, source, target) });
        } catch (error) {
            bhashiniFailure(res, error);
        }
    }));

    // ── device-key recovery (lib/security/vault.ts) ──────────────────────────
    // The public half of the escrow pair: devices seal a recovery copy of their
    // records key to it. Public by nature; a device pins it if it must.
    app.get('/api/vault/escrow-key', (_req, res) => {
        if (!escrow) return res.status(503).json({ error: 'Device key recovery is not configured on this relay (no secret)' });
        res.json({ kid: escrow.kid, publicKey: escrow.publicKey });
    });

    // Open a device's recovery copy for a signed-in member of the device's
    // facility, or a district role — the same people who may read its records.
    app.post('/api/vault/recover', route(async (req, res) => {
        if (!escrow) return res.status(503).json({ error: 'Device key recovery is not configured on this relay (no secret)' });
        const who = await fromRequest(req);
        if (!who) return res.status(401).json({ error: 'Sign in to recover this device\'s records' });
        if (!can(who.role, 'patient:view')) return res.status(403).json({ error: `${who.role} may not open patient records` });
        const blob = (req.body as { escrow?: unknown } | undefined)?.escrow;
        if (!isEscrowBlob(blob)) return res.status(400).json({ error: 'Send { escrow } exactly as the device stored it' });
        if (!isDistrictWide(who.role) && who.facilityId !== blob.facilityId) {
            log('Device key recovery refused: another facility\'s device', { userId: who.userId, role: who.role, facilityId: who.facilityId, deviceFacility: blob.facilityId, deviceId: blob.deviceId });
            return res.status(403).json({ error: 'This device holds another facility\'s records' });
        }
        const requests = await store.recordPinFailure(`vault-recover:${who.userId}`, 60 * 60);
        if (requests > VAULT_RECOVERIES_PER_HOUR) return res.status(429).json({ error: 'Too many recovery requests. Try again in an hour' });
        const keys = blob.kid === escrow.kid ? escrow : earlierEscrow.get(blob.kid);
        if (!keys) {
            return res.status(409).json({ error: 'This device\'s recovery copy was made for a relay key this relay no longer has (set NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS). A colleague who has used this device can open it' });
        }
        let key: Buffer;
        try {
            key = keys.open(blob);
        } catch {
            log('Device key recovery refused: the copy does not open', { userId: who.userId, deviceId: blob.deviceId });
            return res.status(400).json({ error: 'The recovery copy does not open: it was altered, or names another facility' });
        }
        log('Device records key recovered', { userId: who.userId, role: who.role, facilityId: blob.facilityId, deviceId: blob.deviceId, ...(keys !== escrow ? { earlierKey: blob.kid } : {}) });
        res.json({ key: key.toString('base64') });
        key.fill(0);
    }));

    app.get('/health', (_req, res) => {
        res.json({ status: 'healthy', mode: demoAccounts ? 'evaluation' : 'production', store: store.kind, signIn: secret ? 'enabled' : 'not configured', tokens: !secret ? null : typeof secret === 'string' ? 'HS256 shared secret' : 'EdDSA key pair', tokenMinutes: Math.round(tokenTtlSeconds / 60), origins: describeOrigins(origins), limits: store.limits ?? null, abha: abdm ? 'configured' : 'not configured', bhashini: bhashini ? 'configured' : 'not configured', dhoAlerts: alerts ? 'configured' : 'not configured', sockets: io ? io.sockets.sockets.size : null, uptime: process.uptime() });
    });

    app.get('/api', (_req, res) => {
        res.json({
            service: 'NalamMesh mesh relay',
            role: 'Courier between facilities. Every device\'s IndexedDB is the record; this holds a bounded, expiring copy for catch-up.',
            store: store.kind,
            auth: {
                signIn: 'POST /api/auth/login { userId, pin } → { token, expiresAt, user }. 401 wrong PIN, 423 locked, 403 no PIN set.',
                http: 'Authorization: Bearer <token> on every other route',
                websocket: 'Connect with auth { token }, or emit session:identify { token }',
                rule: 'Referral events must be authored by the signed-in user (409 { retry: true } while another user\'s change is still on its way)',
            },
            http: {
                'GET  /health': 'Liveness, store kind, whether sign-in is configured',
                'GET  /api/auth/me': 'Who the token belongs to',
                'GET  /api/referrals/since/:ms': 'Referrals, notifications, capacity, tickets and directory this user may see — referral:view',
                'POST /api/referrals/publish': 'A referral change — role rules and authorship checked',
                'POST /api/resources/publish': 'Beds and staff on duty — the facility\'s bed manager (or occupancy from an admission)',
                'POST /api/tickets/publish': 'Maintenance log entries — the facility\'s bed manager',
                'POST /api/users/publish': 'Staff directory changes — Super Admin',
                'GET  /api/facilities': 'The facility directory: the Super Admin\'s changes over this build\'s list (public)',
                'POST /api/facilities/publish': 'Add, edit, retire or restore a facility { facility, create } — Super Admin',
                'GET  /api/sync/since/:ms': 'Patient records newer than a time — patient:view',
                'POST /api/sync/patient': 'Share one patient record — patient:register',
                'POST /api/slip/view': 'Holder of a referral slip: { id, key } → the referral without the patient\'s name (public, throttled)',
                'POST /api/slip/reply': 'Holder of a referral slip: { id, key, to, replyId, code, reason?, text?, name } → { held } (public, throttled)',
                'POST /api/abha/otp': 'Citizen: { abhaNumber } → { txnId } — ABDM sandbox texts an OTP (public, throttled)',
                'POST /api/abha/verify': 'Citizen: { txnId, otp } → { verified, account } (public, throttled)',
                'POST /api/bhashini/asr': 'Staff: { audio: base64 WAV, language: en|hi|mr, samplingRate } → { text }',
                'POST /api/bhashini/translate': 'Staff: { text, source, target } → { text }',
                'GET  /api/vault/escrow-key': 'The public key devices seal a recovery copy of their records key to',
                'POST /api/vault/recover': 'Staff of the device\'s facility (or a district role): { escrow } → { key } — logged, throttled',
            },
            websocket: io ? 'Socket.IO on this port: referral:publish / referral:catchup / resources|ticket|user|facility:publish, pushes referral:update and friends' : 'Not on this deployment — clients poll /api/referrals/since every 10 s',
        });
    });

    // ── websockets (local relay only) ────────────────────────────────────────

    function attachSockets(server: SocketIO): void {
        server.on('connection', socket => {
            // A failed store call inside a handler must not become an unhandled rejection.
            const safely = <A extends unknown[]>(fn: (...args: A) => Promise<unknown>) => (...args: A) => {
                fn(...args).catch((error: unknown) => {
                    log('Socket handler failed', { error: error instanceof Error ? error.message : String(error) });
                    const ack = args[args.length - 1];
                    if (typeof ack === 'function') (ack as (r: unknown) => void)({ ok: false, retry: true, reason: 'The relay could not reach its store' });
                });
            };
            const authenticate = async (token: unknown) => {
                socket.data.identity = await identify(typeof token === 'string' ? token : null);
                log('Socket identified', { socketId: socket.id, role: (socket.data.identity as Identity | null)?.role ?? 'signed out' });
            };
            // The latest identification on this socket. Every handler waits for it, so
            // an event sent right behind session:identify — the catch-up a device
            // asks for the moment someone signs in — is answered for the user who
            // just identified, not for the signed-out socket of a moment before.
            let ready = authenticate((socket.handshake.auth as { token?: unknown } | undefined)?.token);
            const who = async () => { await ready; return (socket.data.identity as Identity | null | undefined) ?? null; };

            socket.on('session:identify', (raw: { token?: unknown } | null) => {
                ready = authenticate(raw?.token);
                ready.catch(() => undefined);
            });

            socket.on('referral:publish', safely(async (payload: unknown, ack?: (reply: { ok: boolean; reason?: string; retry?: boolean }) => void) => {
                const result = await acceptReferral(payload, await who());
                if (!result.ok) {
                    log('Referral refused', { reason: result.reason, status: result.status });
                    ack?.({ ok: false, reason: result.reason, retry: result.retry || result.status === 401 });
                    return;
                }
                // With replies from the slip added, the sender gets it back too.
                const forwarded = forwardReferral(result.value.entry, result.value.fresh, result.value.replied ? undefined : socket.id);
                log('Referral relayed', { id: result.value.entry.referral.id, status: result.value.entry.referral.status, forwarded });
                ack?.({ ok: true });
            }));

            socket.on('referral:catchup', safely(async (data: { since?: number } | null, ack?: (batch: unknown) => void) => {
                const me = await who();
                // A signed-out socket learns nothing, so it gets no serverTime: a
                // device that took one as its cursor would skip, after sign-in,
                // every referral raised before it — an MO's first sign-in on a new
                // phone would miss the referrals already on their way.
                // The facility list is public, so even a signed-out device gets it.
                if (!me) return ack?.({ referrals: [], resources: [], tickets: [], users: [], facilities: await allFacilities() });
                ack?.(await catchUpFor(me, Number(data?.since) || 0));
            }));

            // `signIn`: refused because the session is not accepted (HTTP's 401), so
            // the device asks for the PIN rather than reporting a role refusal.
            const guarded = <T,>(event: string, run: (body: unknown, me: Identity | null) => Promise<Result<T>>, broadcast: string, shape: (v: T) => object) => {
                socket.on(event, async (body: unknown, ack?: (reply: { ok: boolean; reason?: string; signIn?: boolean }) => void) => {
                    const result = await run(body, await who());
                    if (!result.ok) {
                        log(`${event} refused`, { reason: result.reason });
                        return ack?.({ ok: false, reason: result.reason, ...(result.status === 401 ? { signIn: true } : {}) });
                    }
                    emitSignedIn(broadcast, shape(result.value), socket.id);
                    ack?.({ ok: true });
                });
            };
            guarded('resources:publish', publishResources, 'resources:update', resources => ({ resources }));
            guarded('ticket:publish', publishTicket, 'ticket:update', ticket => ({ ticket }));
            socket.on('user:publish', async (body: unknown, ack?: (reply: { ok: boolean; reason?: string; signIn?: boolean }) => void) => {
                const result = await publishUser(body, await who());
                if (!result.ok) {
                    log('user:publish refused', { reason: result.reason });
                    return ack?.({ ok: false, reason: result.reason, ...(result.status === 401 ? { signIn: true } : {}) });
                }
                emitUser(result.value, socket);
                ack?.({ ok: true });
            });
            // Wrapped: a busy store lock throws, and the sender must hear "not taken".
            socket.on('facility:publish', safely(async (body: unknown, ack?: (reply: { ok: boolean; reason?: string; signIn?: boolean; facility?: Facility }) => void) => {
                const result = await publishFacility(body, await who());
                if (!result.ok) {
                    log('facility:publish refused', { reason: result.reason });
                    return ack?.({ ok: false, reason: result.reason, ...(result.status === 401 ? { signIn: true } : {}) });
                }
                emitFacility(result.value, socket.id);
                ack?.({ ok: true, facility: result.value });
            }));

            socket.on('patient:sync', safely(async (patient: unknown) => {
                const result = await publishPatient(patient, await who());
                if (!result.ok) return log('patient:sync refused', { reason: result.reason });
                if (!result.value.stale) await emitPatient(result.value.patient, socket.id);
                // The sender's own copy is not the one kept (it was older, or the two
                // were combined): hand it the kept one.
                if (result.value.stale || result.value.combined) socket.emit('patient:sync', result.value.patient);
            }));

            socket.on('sync:request', safely(async (data: { since?: number } | null) => {
                const me = await who();
                // Signed out: nothing, and no serverTime a device could take as its
                // cursor (see referral:catchup). The batch names whose it is, so a
                // device that changed user meanwhile does not file it under the new one.
                if (!me || !can(me.role, 'patient:view')) return socket.emit('sync:batch', { patients: [] });
                socket.emit('sync:batch', { patients: await patientsFor(me, Number(data?.since) || 0), serverTime: Date.now(), userId: me.userId });
            }));

            // Clears every device's demo data: the Super Admin's call, nobody else's.
            socket.on('data:reset', safely(async () => {
                const me = await who();
                if (!me || !can(me.role, 'admin:users')) return log('data:reset refused', { role: me?.role ?? 'signed out' });
                // A demonstration reset. On a production relay the store holds real
                // patients, referrals and staff accounts — nothing wipes it.
                if (!demoAccounts) return log('data:reset refused', { reason: 'production relay', by: me.userId });
                await store.reset();
                socket.broadcast.emit('data:reset');
                log('Global reset broadcast', { by: me.userId });
            }));
        });
    }

    /** The recovery key devices seal to, for a build to pin (NEXT_PUBLIC_VAULT_ESCROW_KEY); null with no secret. */
    const escrowPublicKey = escrow ? { kid: escrow.kid, publicKey: escrow.publicKey } : null;

    return { app, attachSockets, identify, signIn, escrowPublicKey, runClock: clock.run };
}
