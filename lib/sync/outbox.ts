/**
 * Durable upload outbox.
 *
 * The device is the source of truth and works with no network at all. This is
 * the part that notices connectivity has come back and pushes what was recorded
 * meanwhile up to the district cloud, so the receiving hospital can see who is
 * coming and ready equipment before the ambulance arrives.
 *
 * Design constraints, in order of importance:
 *
 *   1. It cannot break the offline path. Every entry point is fire-and-forget
 *      and swallows its own errors; a store that enqueues never awaits a network
 *      call, so killing the backend changes nothing about using the app.
 *   2. It cannot silently lose a record. Retryable failures stay queued forever
 *      with backoff — a referral dropped after N attempts is a patient nobody is
 *      expecting. Only a record the server permanently refuses leaves the queue,
 *      and that is surfaced to the worker rather than logged and forgotten.
 *   3. It cannot reorder history. Items upload oldest-change-first, one at a
 *      time, because the server resolves conflicts last-write-wins. An emergency
 *      referral and its patient go before all others: each record has only its
 *      latest change queued, so no older copy can follow a newer one.
 *   4. It cannot drop a change made while an upload was on its way. A queued
 *      item is settled — removed once uploaded, or its retry count stored —
 *      only while it is still the change that was sent (db.settleSyncItem).
 *
 * Besides patients and referrals it carries what a replacement device needs
 * to pick up a facility's work: OPD queue tokens, appointments, medicine stock
 * lines, laboratory orders, maintenance tickets and the bed and equipment
 * report. lib/db.ts tells it of each one saved; each is uploaded under its
 * facility, and restored from there by lib/sync/restore.ts.
 */

import {
    addToSyncQueue,
    facilityRecordKey,
    getCurrentActor,
    getPatient,
    getSyncQueue,
    getSyncQueueDepth,
    onFacilityRecordSaved,
    settleSyncItem,
    syncQueueOverview,
    syncQueueRowState,
    type FacilityRecordKind,
    type FacilityWorkingRecord,
} from '@/lib/db';
import type { Patient, ReferralRecord, SyncQueueItem } from '@/types/patient';
import { syncedNow } from './clock';
import { sayNow } from '@/lib/hooks/useSay';
import { initVault, onVaultChange, vaultState } from '@/lib/security/vault';
import { hasCloudIdentity, uploadCareReferral, uploadFacilityRecord, uploadPatientRecord, type UploadOutcome } from './cloudRecords';

/** Backoff: 5s, 15s, 45s, … capped at 5 min so a long outage stays cheap but responsive. */
const BASE_DELAY_MS = 5000;
const MAX_DELAY_MS = 5 * 60 * 1000;
/** Heartbeat for the case where `online` never fires (captive portal, flaky link). */
const SWEEP_INTERVAL_MS = 60 * 1000;

function backoffMs(retryCount: number): number {
    return Math.min(BASE_DELAY_MS * Math.pow(3, retryCount), MAX_DELAY_MS);
}

// ── observers ────────────────────────────────────────────────────────────────
// The queue depth is shown to the worker ("3 records waiting to upload"), so the
// UI needs to know when it changes without polling IndexedDB on a timer.

type DepthListener = (depth: number) => void;
const listeners = new Set<DepthListener>();

export function onOutboxChange(listener: DepthListener): () => void {
    listeners.add(listener);
    void getSyncQueueDepth().then(listener).catch(() => {/* depth is cosmetic */});
    return () => listeners.delete(listener);
}

async function notify(): Promise<void> {
    if (listeners.size === 0) return;
    try {
        const depth = await getSyncQueueDepth();
        listeners.forEach((l) => l(depth));
    } catch {
        // A failed count must not take down a flush.
    }
}

export async function getOutboxDepth(): Promise<number> {
    try {
        return await getSyncQueueDepth();
    } catch {
        return 0;
    }
}

// ── enqueueing ───────────────────────────────────────────────────────────────

/** A fresh id for one queued change. */
function newChangeId(): string {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

async function enqueue(queued: Omit<SyncQueueItem, 'changeId'>): Promise<void> {
    const item: SyncQueueItem = { ...queued, changeId: newChangeId() };
    try {
        await addToSyncQueue(item);
        await notify();
        // Opportunistic: if we happen to be online, this record leaves immediately.
        // Deliberately not awaited — the caller is a UI action, not a network op.
        void flushOutbox();
    } catch (err) {
        // The record is already persisted in its own store; failing to queue the
        // *upload* costs cloud visibility, never the record itself.
        console.warn('[outbox] could not queue record for upload:', err);
    }
}

/**
 * Queue a patient record for the cloud.
 *
 * The queue is keyed by entity, so repeated edits to the same patient collapse
 * into one pending upload carrying the latest version — a worker correcting a
 * vital three times does not send three records.
 */
export function queuePatient(patient: Patient): Promise<void> {
    return enqueue({
        id: `patient:${patient.id}`,
        patientId: patient.id,
        entityType: 'PATIENT',
        data: patient,
        retryCount: 0,
        createdAt: syncedNow().toISOString(),
    });
}

/**
 * Queue a referral, and the patient record it refers to.
 *
 * Both are sent because the referral alone is only a name and a reason. What
 * lets the receiving team ready the right equipment is the record behind it —
 * vitals, risk flags, history. The two upload independently, so if one arrives
 * without the other the board still shows that someone is coming.
 *
 * One read from the patient's slip waits: long text may have been cut, and the
 * district's record is the sender's copy (stores/referralStore.ts ingest).
 */
export async function queueReferral(referral: ReferralRecord): Promise<void> {
    if (referral.fromSlip) return;
    await enqueue({
        id: `referral:${referral.id}`,
        patientId: referral.patientId,
        entityType: 'REFERRAL',
        data: referral,
        retryCount: 0,
        createdAt: syncedNow().toISOString(),
    });

    try {
        const patient = await getPatient(referral.patientId);
        if (patient) await queuePatient(patient);
    } catch (err) {
        // The referral is already queued; the hand-off happens either way, just
        // with less detail for the receiving team.
        console.warn('[outbox] could not attach the patient record to a referral:', err);
    }
}

/** The facility records the outbox carries, by their queue kind. */
const FACILITY_ENTITY: Record<FacilityRecordKind, NonNullable<SyncQueueItem['entityType']>> = {
    queue: 'QUEUE',
    appointment: 'APPOINTMENT',
    stock: 'MEDICINE',
    diagnostic: 'DIAGNOSTIC',
    ticket: 'MAINTENANCE',
    resource: 'RESOURCES',
};
const facilityKindOf = (entityType: SyncQueueItem['entityType']): FacilityRecordKind | undefined =>
    (Object.keys(FACILITY_ENTITY) as FacilityRecordKind[]).find(kind => FACILITY_ENTITY[kind] === entityType);

/** The queue key of an entity: one pending upload per record, carrying its latest version. */
function queueKey(entityType: SyncQueueItem['entityType'], entityId: string): string {
    if (entityType === 'REFERRAL') return `referral:${entityId}`;
    return `${facilityKindOf(entityType) ?? 'patient'}:${entityId}`;
}

/** When a facility record was last changed: its own stamp, else now. */
function changedAt(record: { updatedAt?: string }): string {
    const t = record.updatedAt ? Date.parse(record.updatedAt) : NaN;
    return (Number.isFinite(t) ? new Date(t) : syncedNow()).toISOString();
}

/** Roles whose records the district service takes for any facility (lib/auth/permissions.ts). */
const DISTRICT_WIDE_ROLES = new Set(['DHO', 'SUPER_ADMIN']);

/**
 * Whether the person at this device is someone the district service would take
 * this facility's record from. A citizen booking from their own phone has no
 * staff session, and a worker posted elsewhere would be refused; queueing either
 * would only leave an upload waiting that can never be sent. The booking is not
 * lost: it uploads when the facility's own staff next confirm or check it in.
 */
export function mayUploadFor(actor: { actorRole: string; actorFacilityId?: string | null }, facilityId: string): boolean {
    if (!actor.actorRole || actor.actorRole === 'SYSTEM' || actor.actorRole === 'CITIZEN') return false;
    if (DISTRICT_WIDE_ROLES.has(actor.actorRole)) return true;
    return Boolean(actor.actorFacilityId) && actor.actorFacilityId === facilityId;
}

/**
 * Queue a facility working record — a queue token, an appointment, a stock
 * line, a diagnostic order, a maintenance ticket or the facility's bed and
 * equipment report — for the district service, so a replacement device at this
 * facility can restore it. Keyed by kind and id (the facility's id for its bed
 * report, of which there is one), so a token called and then completed is one
 * pending upload carrying its latest state.
 */
export function queueFacilityRecord(kind: FacilityRecordKind, record: FacilityWorkingRecord): Promise<void> {
    const key = facilityRecordKey(kind, record);
    if (!key || !mayUploadFor(getCurrentActor(), record.facilityId)) return Promise.resolve();
    return enqueue({
        id: `${kind}:${key}`,
        patientId: 'patientId' in record ? record.patientId : '',
        entityType: FACILITY_ENTITY[kind],
        data: record,
        retryCount: 0,
        createdAt: changedAt(record),
    });
}

/** Where a record has got to on its way to the district cloud. */
export type UploadStatus =
    /** Still on this device, waiting for connectivity or its next retry. */
    | 'PENDING'
    /** The cloud refused it. It is kept, but it will not arrive without a fix. */
    | 'BLOCKED'
    /** It reached the district service and is visible to the receiving facility. */
    | 'UPLOADED'
    /** The queue could not be read — say so rather than claiming either outcome. */
    | 'UNKNOWN';

/**
 * Whether a specific record has reached the cloud yet.
 *
 * Screens that tell a worker "the receiving hospital can see this" have to read
 * this rather than assume it: enqueueing is instant and always succeeds, while
 * the upload behind it may be minutes away or not happen at all. An item leaves
 * the queue only on a confirmed 2xx, so absence is the one safe positive signal.
 */
export async function uploadStatusOf(
    entityType: SyncQueueItem['entityType'],
    entityId: string
): Promise<UploadStatus> {
    const key = queueKey(entityType, entityId);
    try {
        // From the row itself, not the list of those that open: a queued change
        // this device cannot open never uploaded, and must not read as uploaded.
        const state = await syncQueueRowState(key);
        return state === 'none' ? 'UPLOADED' : state === 'refused' ? 'BLOCKED' : state === 'waiting' ? 'PENDING' : 'UNKNOWN';
    } catch {
        return 'UNKNOWN';
    }
}

// ── what is waiting ──────────────────────────────────────────────────────────

const LAST_UPLOAD_KEY = 'nalammesh-last-upload-at';

/** When this device last got a record to the district service (ISO), or null if never. */
export function lastUploadAt(): string | null {
    try {
        const stored = localStorage.getItem(LAST_UPLOAD_KEY);
        return stored && Number.isFinite(Date.parse(stored)) ? stored : null;
    } catch {
        return null;
    }
}

function noteUpload(at: Date = syncedNow()): void {
    try {
        localStorage.setItem(LAST_UPLOAD_KEY, at.toISOString());
    } catch {
        /* private mode: the check-in reports no upload time */
    }
}

/** What the outbox is holding: the numbers the device check-in and the unsent warning show. */
export interface OutboxSummary {
    /** Waiting for a network or their next retry. */
    pending: number;
    /** Refused by the district service; kept on the device. */
    blocked: number;
    /** When the oldest record still on this device only was changed (ISO), or null. */
    oldestPendingAt: string | null;
    lastUploadAt: string | null;
}

/**
 * Read from the fields kept readable beside each queued change, so it works
 * while this device's records are locked. `oldestPendingAt` is when the
 * longest-waiting record first had a change waiting, not its latest change.
 * Null only when storage cannot be read at all.
 */
export async function outboxSummary(): Promise<OutboxSummary | null> {
    try {
        const overview = await syncQueueOverview();
        return {
            pending: overview.pending,
            blocked: overview.blocked,
            oldestPendingAt: overview.oldestWaitingAt,
            lastUploadAt: lastUploadAt(),
        };
    } catch {
        return null;
    }
}

// ── flushing ─────────────────────────────────────────────────────────────────

/** Send one queued item the way its kind goes. */
function upload(item: SyncQueueItem, changeTime: string): Promise<UploadOutcome> {
    if (item.entityType === 'REFERRAL') return uploadCareReferral(item.data as ReferralRecord, changeTime);
    const kind = facilityKindOf(item.entityType);
    if (kind) {
        const record = item.data as FacilityWorkingRecord;
        return uploadFacilityRecord(kind, facilityRecordKey(kind, record), record, changeTime);
    }
    return uploadPatientRecord(item.data as Patient, changeTime);
}

/** Emergency referrals and their patients first; the rest in the order they came. */
function emergenciesFirst(items: SyncQueueItem[]): SyncQueueItem[] {
    const isEmergency = (i: SyncQueueItem) => i.entityType === 'REFERRAL' && (i.data as ReferralRecord).priority === 'EMERGENCY';
    const patients = new Set(items.filter(isEmergency).map(i => i.patientId));
    const first = (i: SyncQueueItem) => isEmergency(i) || (i.entityType === 'PATIENT' && patients.has(i.patientId));
    return [...items.filter(first), ...items.filter(i => !first(i))];
}

let flushing = false;
/**
 * Set when a flush is asked for while one is running. That pass listed what was
 * due when it began, so a record queued since — an emergency referral queued a
 * moment after its patient — is not in it: the pass ends after the record on
 * its way, and a new one starts with the emergency.
 */
let flushAgain = false;

/**
 * Push everything due up to the cloud. Safe to call at any time, from anywhere:
 * it returns immediately when offline or on any error; called while a pass is
 * running, it returns at once and that pass starts again after the record on its way.
 *
 * Resolves to the number of records that reached the cloud in this pass.
 */
export async function flushOutbox(): Promise<number> {
    if (flushing) {
        flushAgain = true;
        return 0;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 0;
    // Nobody signed in with a relay token: the service would answer 401 to every
    // record. They stay queued, untouched, and go up on the first flush after a
    // sign-in — ReferralRuntime flushes when the session changes.
    if (!hasCloudIdentity()) return 0;
    // The queue is sealed and the key is not in memory: nothing can be read to
    // send. The next PIN opens it, and the vault's opening flushes (SocketInit).
    if (vaultState() === 'locked') return 0;

    flushing = true;
    let sent = 0;
    try {
        const now = Date.now();
        const due = (await getSyncQueue()).filter(
            (item) =>
                !item.blockedReason &&
                (!item.nextAttemptAt || new Date(item.nextAttemptAt).getTime() <= now)
        );

        for (const item of emergenciesFirst(due)) {
            if (flushAgain) break;
            const outcome = await upload(item, new Date(item.createdAt).toISOString());

            if (outcome.ok) {
                // Only this change leaves the queue: an edit queued meanwhile stays, and goes next.
                await settleSyncItem(item, null);
                noteUpload();
                sent += 1;
                continue;
            }

            if (!outcome.retryable) {
                // The cloud refused this record outright. Retrying it every minute
                // would block every record behind it, so it is set aside — but not
                // deleted. A refusal almost always means a bug on this side, and
                // throwing the record away would destroy both the evidence and the
                // patient's hand-off. It is retried on the next app start, which is
                // when a corrected build would reach the device.
                await settleSyncItem(item, {
                    ...item,
                    retryCount: item.retryCount + 1,
                    blockedReason: outcome.detail,
                    blocked: true,
                    lastError: outcome.reason,
                });
                console.error(
                    `[outbox] cloud refused ${item.id}; set aside until the next app start: ${outcome.detail}`
                );
                reportRejection(item, outcome.detail);
                continue;
            }

            // Retryable. Stop the whole pass on a connectivity failure rather than
            // hammering a dead endpoint once per queued record.
            await settleSyncItem(item, {
                ...item,
                retryCount: item.retryCount + 1,
                nextAttemptAt: new Date(now + backoffMs(item.retryCount)).toISOString(),
                lastError: outcome.reason,
            });
            if (outcome.reason === 'offline' || outcome.reason === 'unreachable') break;
        }
    } catch (err) {
        console.warn('[outbox] flush aborted:', err);
    } finally {
        flushing = false;
        await notify();
    }
    if (flushAgain) {
        flushAgain = false;
        sent += await flushOutbox();
    }
    return sent;
}

/** What was refused, at the start of a sentence. Hindi masculine and Marathi feminine, for the verb that follows. */
const REFUSED_RECORD: Record<FacilityRecordKind, () => string> = {
    queue: () => sayNow('An OPD token', 'एक ओपीडी टोकन', 'एका ओपीडी टोकनची नोंद'),
    appointment: () => sayNow('An appointment', 'एक अपॉइंटमेंट', 'एक भेट'),
    stock: () => sayNow('A stock count', 'स्टॉक का एक रिकॉर्ड', 'साठ्याची एक नोंद'),
    diagnostic: () => sayNow('A laboratory order', 'लैब जाँच का एक आदेश', 'एका लॅब तपासणीची नोंद'),
    ticket: () => sayNow('A repair record', 'मरम्मत का एक रिकॉर्ड', 'दुरुस्तीची एक नोंद'),
    resource: () => sayNow('The bed and equipment report', 'बिस्तर व उपकरण का विवरण', 'खाटा व उपकरणांची नोंद'),
};

/**
 * Tell the worker when a record will never reach the cloud.
 *
 * This is the one failure the queue cannot fix by waiting, so it must not stay
 * in the console: the referring staff need to know the receiving facility will
 * not see this case and to phone ahead instead.
 */
function reportRejection(item: SyncQueueItem, detail: string): void {
    const facilityKind = facilityKindOf(item.entityType);
    const what = facilityKind ? REFUSED_RECORD[facilityKind]() : item.entityType === 'REFERRAL'
        ? sayNow('A referral', 'एक रेफरल', 'एका संदर्भाची नोंद')
        : sayNow('A patient record', 'एक मरीज़ रिकॉर्ड', 'एक रुग्ण नोंद');
    // A refused facility working record endangers no hand-off, so it does not
    // tell the worker to phone anyone — only that this device holds the one copy.
    const advice = facilityKind ? '' : sayNow(' Inform the other facility by phone.', ' दूसरे केंद्र को फ़ोन से सूचित करें।', ' दुसऱ्या संस्थेला फोनवरून कळवा.');
    void import('react-hot-toast')
        .then(({ default: toast }) => {
            toast.error(
                sayNow(
                    `${what} was not accepted by the district service and is saved on this device only.${advice}`,
                    `${what} जिला सेवा ने स्वीकार नहीं किया; वह केवल इस डिवाइस पर है।${advice}`,
                    `${what} जिल्हा सेवेने स्वीकारली नाही; ती फक्त या उपकरणावर आहे.${advice}`
                ),
                { duration: 8000 }
            );
        })
        .catch(() => console.error(`[outbox] ${what} ${item.id} rejected: ${detail}`));
}

/**
 * Give every set-aside record one more chance.
 *
 * Called on app start: if the refusal was caused by a bug in how this app builds
 * the upload, the build that fixes it arrives exactly here.
 */
async function retryBlocked(): Promise<void> {
    try {
        const blocked = (await getSyncQueue()).filter((item) => item.blockedReason);
        for (const item of blocked) {
            const { blockedReason, blocked: _blocked, ...rest } = item;
            await settleSyncItem(item, { ...rest, nextAttemptAt: undefined });
        }
        if (blocked.length > 0) {
            console.info(`[outbox] retrying ${blocked.length} previously refused record(s)`);
        }
    } catch (err) {
        console.warn('[outbox] could not requeue refused records:', err);
    }
}

// ── lifecycle ────────────────────────────────────────────────────────────────

let started = false;

/**
 * Start watching for connectivity. Idempotent; returns a stop function.
 *
 * Mounted once from the app shell. The `online` event is the main trigger — the
 * moment a device walking back into coverage can upload — with a slow sweep
 * behind it because that event is unreliable on mobile Chrome and does not fire
 * at all when the link was up but the server was down.
 */
export function startOutbox(): () => void {
    if (typeof window === 'undefined' || started) return () => {};
    started = true;

    const onOnline = () => void flushOutbox();
    const stopListening = onFacilityRecordSaved((kind, record) => void queueFacilityRecord(kind, record));
    const sweep = window.setInterval(() => void flushOutbox(), SWEEP_INTERVAL_MS);
    window.addEventListener('online', onOnline);

    // Once per start, when the queue can be read: at once on a device without a
    // vault, else the first time its vault opens.
    let retried = false;
    const retryOnce = () => {
        const state = vaultState();
        if (retried || state === 'locked' || state === 'pending') return;
        retried = true;
        void retryBlocked().then(() => flushOutbox());
    };
    const stopWatching = onVaultChange(retryOnce);
    void initVault().then(retryOnce).catch(() => undefined);

    return () => {
        window.removeEventListener('online', onOnline);
        window.clearInterval(sweep);
        stopWatching();
        stopListening();
        started = false;
    };
}
