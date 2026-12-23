/**
 * Device → cloud record transport.
 *
 * These are the calls that carry a patient's record off the device to the
 * district service, so a receiving facility can open it before the ambulance
 * arrives. They are the only place that knows the wire format; lib/sync/outbox.ts
 * decides *when* to call them and what to do when they fail.
 *
 * Two rules hold throughout:
 *
 *   - Nothing throws. A failed upload must never surface as a broken screen; the
 *     record is already safe in IndexedDB and the worker's job continues offline.
 *   - Every failure says whether retrying could help. A network blip must be
 *     retried forever (dropping a referral loses a patient); a record the server
 *     refuses as malformed must not be, or it blocks the queue behind it.
 */

import { blockedAsMixedContent, reportingBaseUrl } from '@/lib/cloudEndpoint';

/** The URL, or the same failure fetch would give if the browser is going to block it. */
function reachable(url: string): string {
    if (blockedAsMixedContent(url)) throw new TypeError(`Blocked by the browser: ${url} is plain HTTP from an HTTPS page`);
    return url;
}
import { colourForPatient, colourForPriority } from '@/lib/care/priority';
import type { Patient, ReferralRecord } from '@/types/patient';
import type { FacilityRecordKind } from '@/lib/db';

export type UploadOutcome =
    | { ok: true; duplicate: boolean; updated: boolean }
    /** Worth another attempt later — the record stays queued. */
    | { ok: false; retryable: true; reason: 'offline' | 'unreachable' | 'timeout' | 'server'; detail?: string }
    /** The server will never accept this as-is; retrying only blocks the queue. */
    | { ok: false; retryable: false; reason: 'rejected'; detail: string };

const TIMEOUT_MS = 15000;

/** Dates cross the wire as ISO strings; the app stores them either way. */
function toIso(value: Date | string | undefined, fallback: string): string {
    if (!value) return fallback;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

/**
 * The device tracks nine lifecycle states; the district service's board only
 * needs to know "still coming", "on the road", "arrived" and "not coming".
 *
 *   CREATED · SENT · DELIVERED · ACKNOWLEDGED  → INITIATED  (raised, not yet answered)
 *   ACCEPTED, not yet dispatched               → ACCEPTED
 *   ACCEPTED, dispatched                       → IN_TRANSIT
 *   PATIENT_ARRIVED · ADMITTED · DISCHARGED    → COMPLETED  (off the pre-arrival board)
 *   REJECTED                                   → CANCELLED
 *
 * Mapped here rather than widened in the service's schema, so a device on this
 * build and the service already deployed keep agreeing. A re-routed referral
 * uploads with its new destination, so it leaves the declining facility's board
 * and appears on the new one.
 */
export function wireStatus(referral: Pick<ReferralRecord, 'status' | 'inTransitAt'>): string {
    switch (referral.status) {
        case 'CREATED':
        case 'SENT':
        case 'DELIVERED':
        case 'ACKNOWLEDGED':
            return 'INITIATED';
        case 'ACCEPTED':
            return referral.inTransitAt ? 'IN_TRANSIT' : 'ACCEPTED';
        case 'PATIENT_ARRIVED':
        case 'ADMITTED':
        case 'DISCHARGED':
            return 'COMPLETED';
        case 'REJECTED':
            return 'CANCELLED';
    }
}

/**
 * Who is asking, as headers. Set by the app shell from the signed-in session;
 * the district service scopes what it returns by it. Kept as an injected
 * function so this module stays free of the UI stores and runs under the
 * verify scripts unchanged.
 */
let identityProvider: () => Record<string, string> = () => ({});

export function setIdentityProvider(provider: () => Record<string, string>): void {
    identityProvider = provider;
}

/** Whether uploads would carry a signed-in user's token — the service accepts nothing without one. */
export function hasCloudIdentity(): boolean {
    return Boolean(identityProvider().Authorization);
}

async function post(path: string, body: unknown): Promise<UploadOutcome> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { ok: false, retryable: true, reason: 'offline' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const response = await fetch(reachable(`${reportingBaseUrl()}${path}`), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...identityProvider() },
            body: JSON.stringify(body),
            signal: controller.signal,
        });

        if (response.ok) {
            const receipt = (await response.json().catch(() => ({}))) as {
                duplicate?: boolean;
                updated?: boolean;
            };
            return { ok: true, duplicate: Boolean(receipt.duplicate), updated: Boolean(receipt.updated) };
        }

        // Not signed in, or signed in as a role the service will not take this
        // from: the record is fine, the session is not. Keep it queued — it
        // uploads once someone permitted signs in — rather than marking it
        // refused, which would park it until the next app start.
        if (response.status === 401 || response.status === 403) {
            return { ok: false, retryable: true, reason: 'server', detail: `HTTP ${response.status} — waiting for a permitted sign-in` };
        }

        // 408 and 429 are the server asking for patience, not refusing the record.
        if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
            const detail = await response.text().catch(() => '');
            return {
                ok: false,
                retryable: false,
                reason: 'rejected',
                detail: `HTTP ${response.status} ${detail.slice(0, 300)}`.trim(),
            };
        }
        return { ok: false, retryable: true, reason: 'server', detail: `HTTP ${response.status}` };
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            return { ok: false, retryable: true, reason: 'timeout' };
        }
        return { ok: false, retryable: true, reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

/**
 * The facility a record is filed under at the district service: where the
 * patient was registered. A replacement device restores its facility's records
 * by this, so a newly registered patient — who has no visit or referral yet —
 * must not arrive with none. A record from before registration facilities were
 * kept falls back to its active referral's origin, then its latest visit. Null
 * remains a legitimate answer (a record captured in the field, at no facility):
 * it only costs filtering by it, since the board joins on the referral.
 */
function originFacility(patient: Patient): string | null {
    if (patient.registeredAtFacilityId) return patient.registeredAtFacilityId;
    if (patient.activeReferral?.fromFacilityId) return patient.activeReferral.fromFacilityId;
    const visits = patient.visits;
    if (!visits || visits.length === 0) return null;
    const latest = visits.reduce((a, b) =>
        new Date(b.date).getTime() > new Date(a.date).getTime() ? b : a
    );
    return latest.facilityId ?? null;
}

/**
 * Upload a full patient record.
 *
 * `changedAt` is when the worker made the change on this device, which is what
 * the server orders versions by — not the upload time, which would let a
 * reconnecting device overwrite newer data with a day-old copy.
 */
export function uploadPatientRecord(patient: Patient, changedAt: string): Promise<UploadOutcome> {
    return post('/api/v1/records/patients', {
        id: patient.id,
        name: patient.name,
        age: patient.age,
        gender: patient.gender,
        facility_id: originFacility(patient),
        // The cloud speaks the three-colour triage scale; see lib/care/priority.ts
        // for why the conversion may only ever raise urgency.
        triage_priority: colourForPatient(patient),
        updated_at: changedAt,
        // The record itself, verbatim. The fields above are only what the service
        // sorts and filters on; this is what the receiving clinician reads.
        payload: patient,
    });
}

export function uploadCareReferral(referral: ReferralRecord, changedAt: string): Promise<UploadOutcome> {
    return post('/api/v1/records/referrals', {
        id: referral.id,
        patient_id: referral.patientId,
        from_facility_id: referral.fromFacilityId,
        to_facility_id: referral.toFacilityId,
        status: wireStatus(referral),
        priority: colourForPriority(referral.priority),
        reason: referral.reason ?? null,
        clinical_summary: referral.clinicalSummary ?? null,
        transport_mode: referral.transportMode ?? null,
        eta_minutes: typeof referral.etaMinutes === 'number' ? referral.etaMinutes : null,
        raised_at: toIso(referral.referredAt, changedAt),
        updated_at: changedAt,
        payload: referral,
    });
}

export interface IncomingCase {
    referral: ReferralRecord;
    /** Null when the referral reached the cloud before the patient record did. */
    patient: Patient | null;
    eta_minutes: number | null;
    raised_at: string;
    priority: string;
    status: string;
}

export type IncomingResult =
    | { ok: true; cases: IncomingCase[] }
    | { ok: false; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' };

/**
 * What is currently en route to a facility.
 *
 * Read-only and cloud-only by nature: these are cases raised on *other* devices,
 * so there is nothing local to fall back to. A failure returns a reason for the
 * screen to show — never an empty list, which would read as "nobody is coming".
 */
export async function fetchIncoming(facilityId: string): Promise<IncomingResult> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { ok: false, reason: 'offline' };
    }
    // Signed in on this device only: the service could not tell who is asking.
    if (!hasCloudIdentity()) return { ok: false, reason: 'no-session' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const url = `${reportingBaseUrl()}/api/v1/records/incoming?facility_id=${encodeURIComponent(facilityId)}`;
        const response = await fetch(reachable(url), { signal: controller.signal, headers: identityProvider() });
        if (response.status === 401 || response.status === 403) return { ok: false, reason: 'forbidden' };
        if (!response.ok) return { ok: false, reason: 'error' };

        const data = (await response.json()) as { cases?: IncomingCase[] };
        return { ok: true, cases: Array.isArray(data.cases) ? data.cases : [] };
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            return { ok: false, reason: 'timeout' };
        }
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

// ── store inspection ─────────────────────────────────────────────────────────

export interface StoredPatient {
    id: string;
    name: string;
    age: number;
    gender: string;
    facility_id: string | null;
    triage_priority: string | null;
    updated_at: string;
    received_at: string;
    payload: Patient;
}

export interface StoredReferral {
    id: string;
    patient_id: string;
    from_facility_id: string;
    to_facility_id: string;
    status: string;
    priority: string;
    reason: string | null;
    eta_minutes: number | null;
    raised_at: string;
    updated_at: string;
    received_at: string;
    payload: ReferralRecord;
}

export interface StoreDump {
    generated_at: string;
    limit: number;
    patient_records_total: number;
    patient_records_shown: number;
    care_referrals_total: number;
    care_referrals_shown: number;
    patient_records: StoredPatient[];
    care_referrals: StoredReferral[];
}

export type StoreResult =
    | { ok: true; store: StoreDump }
    | { ok: false; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' };

/**
 * Everything the district record store is currently holding.
 *
 * Backs the Data verification screen. Like fetchIncoming it is cloud-only with no
 * local fallback, and a failure returns a reason rather than an empty store —
 * "the cloud has no records" and "I could not reach the cloud" are opposite
 * claims about the same screen, and only one of them is ever true.
 */
export async function fetchStore(limit = 50): Promise<StoreResult> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { ok: false, reason: 'offline' };
    }
    if (!hasCloudIdentity()) return { ok: false, reason: 'no-session' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const url = `${reportingBaseUrl()}/api/v1/store?limit=${encodeURIComponent(String(limit))}`;
        const response = await fetch(reachable(url), { signal: controller.signal, headers: identityProvider() });
        if (response.status === 401 || response.status === 403) return { ok: false, reason: 'forbidden' };
        if (!response.ok) return { ok: false, reason: 'error' };

        const data = (await response.json()) as Partial<StoreDump>;
        // A malformed body must not render as an empty-but-healthy store, so the
        // arrays are the thing checked, not the status code alone.
        if (!Array.isArray(data.patient_records) || !Array.isArray(data.care_referrals)) {
            return { ok: false, reason: 'error' };
        }
        return { ok: true, store: data as StoreDump };
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            return { ok: false, reason: 'timeout' };
        }
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

// ── access log ───────────────────────────────────────────────────────────────

/** One request the district service answered, as GET /api/v1/access-log returns it. */
export interface AccessLogEntry {
    at: string;
    /** From the caller's session token; null for a request that carried none. */
    user_id: string | null;
    role: string | null;
    facility_id: string | null;
    method: string;
    path: string;
    query: string | null;
    status: number;
    /** Which records the request carried or returned, e.g. "patient P-1". */
    detail: string | null;
    client: string | null;
}

export type AccessLogResult =
    | { ok: true; entries: AccessLogEntry[] }
    | { ok: false; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' };

/**
 * Who read or uploaded identified records at the district service, newest first.
 *
 * The device's own audit trail records what was done on this device; this is
 * the other half — every request the service answered, refused ones included.
 * Open to audit:view (the DHO and the Super Admin). Like fetchStore, a failure
 * returns a reason, never an empty log.
 */
export async function fetchAccessLog(limit = 200): Promise<AccessLogResult> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { ok: false, reason: 'offline' };
    }
    if (!hasCloudIdentity()) return { ok: false, reason: 'no-session' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const url = `${reportingBaseUrl()}/api/v1/access-log?limit=${encodeURIComponent(String(limit))}`;
        const response = await fetch(reachable(url), { signal: controller.signal, headers: identityProvider() });
        if (response.status === 401 || response.status === 403) return { ok: false, reason: 'forbidden' };
        if (!response.ok) return { ok: false, reason: 'error' };

        const data = (await response.json()) as { entries?: AccessLogEntry[] };
        if (!Array.isArray(data.entries)) return { ok: false, reason: 'error' };
        return { ok: true, entries: data.entries };
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            return { ok: false, reason: 'timeout' };
        }
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

// ── a facility's records, to restore a replacement device ───────────────────

export type FacilityPatientsResult =
    | { ok: true; total: number; ids: string[]; patients: Patient[] }
    | { ok: false; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' };

/**
 * One page of the records the district service holds for a facility — only
 * their ids with `idsOnly`, which is how a device finds what it lacks before it
 * downloads anything. Open to that facility's own staff and the district-wide
 * roles; a failure returns a reason, never an empty facility.
 */
export async function fetchFacilityPatients(
    facilityId: string,
    { idsOnly = false, offset = 0, limit = 500 }: { idsOnly?: boolean; offset?: number; limit?: number } = {},
): Promise<FacilityPatientsResult> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return { ok: false, reason: 'offline' };
    }
    if (!hasCloudIdentity()) return { ok: false, reason: 'no-session' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const query = new URLSearchParams({ facility_id: facilityId, ids_only: String(idsOnly), offset: String(offset), limit: String(limit) });
        const response = await fetch(reachable(`${reportingBaseUrl()}/api/v1/records/patients?${query}`), {
            signal: controller.signal,
            headers: identityProvider(),
        });
        if (response.status === 401 || response.status === 403) return { ok: false, reason: 'forbidden' };
        if (!response.ok) return { ok: false, reason: 'error' };

        const data = (await response.json()) as { total?: unknown; ids?: unknown; patients?: unknown };
        if (typeof data.total !== 'number' || !Array.isArray(data.ids) || !Array.isArray(data.patients)) {
            return { ok: false, reason: 'error' };
        }
        return { ok: true, total: data.total, ids: data.ids as string[], patients: data.patients as Patient[] };
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            return { ok: false, reason: 'timeout' };
        }
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

export type StoreRecordsResult<T> =
    | { ok: true; total: number; records: T[] }
    | { ok: false; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' };

/** Pages walked at most, so a runaway total cannot keep a device fetching forever (200,000 records). */
const MAX_STORE_PAGES = 100;
const STORE_PAGE_SIZE = 2000;

/**
 * Every record the district service holds in one table, walked a page at a
 * time — what the pilot measures are computed from (lib/pilot/metrics.ts).
 * District Health Officer and Super Admin only; every page is access-logged.
 * Fails as a whole, with a reason, rather than returning a partial table that
 * would look complete.
 */
export async function fetchAllStoreRecords<T>(table: 'patient_records' | 'care_referrals'): Promise<StoreRecordsResult<T>> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, reason: 'offline' };
    if (!hasCloudIdentity()) return { ok: false, reason: 'no-session' };

    const records: T[] = [];
    let total = 0;
    for (let page = 0; page < MAX_STORE_PAGES; page++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
            const query = new URLSearchParams({ table, offset: String(page * STORE_PAGE_SIZE), limit: String(STORE_PAGE_SIZE) });
            const response = await fetch(reachable(`${reportingBaseUrl()}/api/v1/store/records?${query}`), {
                signal: controller.signal,
                headers: identityProvider(),
            });
            if (response.status === 401 || response.status === 403) return { ok: false, reason: 'forbidden' };
            if (!response.ok) return { ok: false, reason: 'error' };
            const data = (await response.json()) as { total?: unknown; count?: unknown; records?: unknown };
            if (typeof data.total !== 'number' || typeof data.count !== 'number' || !Array.isArray(data.records)) {
                return { ok: false, reason: 'error' };
            }
            total = data.total;
            records.push(...(data.records as T[]));
            if (data.count < STORE_PAGE_SIZE || records.length >= total) return { ok: true, total, records };
        } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') return { ok: false, reason: 'timeout' };
            return { ok: false, reason: 'unreachable' };
        } finally {
            clearTimeout(timer);
        }
    }
    // More than MAX_STORE_PAGES pages: say so rather than pretend this is all.
    return { ok: false, reason: 'error' };
}

// ── a facility's working records ─────────────────────────────────────────────
// Queue tokens, appointments, stock lines, diagnostic orders, maintenance
// tickets and the facility's bed and equipment report.

// One definition, in lib/db.ts, so the two cannot drift apart.
export type { FacilityRecordKind };

/**
 * Upload one facility working record, so it outlives the device it was made
 * on. Same contract as uploadPatientRecord: the record goes verbatim,
 * `changedAt` is when the change was made on this device, and the service keeps
 * the newest copy by it. `id` is the record's key (lib/db.ts facilityRecordKey:
 * the facility's id for its bed report, which has none of its own).
 */
export function uploadFacilityRecord(
    kind: FacilityRecordKind,
    id: string,
    record: { facilityId: string },
    changedAt: string,
): Promise<UploadOutcome> {
    return post('/api/v1/records/facility', {
        kind,
        id,
        facility_id: record.facilityId,
        updated_at: changedAt,
        payload: record,
    });
}

type ReadFailure = { ok: false; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' };

/** GET a JSON body from the district service, with the same failure reasons as every reader above. */
async function getJson(path: string): Promise<{ ok: true; data: unknown } | ReadFailure> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return { ok: false, reason: 'offline' };
    if (!hasCloudIdentity()) return { ok: false, reason: 'no-session' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
        const response = await fetch(reachable(`${reportingBaseUrl()}${path}`), { signal: controller.signal, headers: identityProvider() });
        if (response.status === 401 || response.status === 403) return { ok: false, reason: 'forbidden' };
        if (!response.ok) return { ok: false, reason: 'error' };
        return { ok: true, data: await response.json() };
    } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return { ok: false, reason: 'timeout' };
        return { ok: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timer);
    }
}

export type FacilityRecordsResult<T> =
    /** `versions[i]` is when `ids[i]` last changed on a device (ISO). */
    | { ok: true; total: number; ids: string[]; versions: string[]; records: T[] }
    | ReadFailure;

/**
 * One page of a facility's working records of one kind at the district service,
 * only their ids with `idsOnly`. Open to that facility's staff who work with
 * that kind (lib/sync/restore.ts). `sinceDays` leaves out what last changed
 * before that.
 */
export async function fetchFacilityRecords<T>(
    kind: FacilityRecordKind,
    facilityId: string,
    { idsOnly = false, offset = 0, limit = 500, sinceDays }: { idsOnly?: boolean; offset?: number; limit?: number; sinceDays?: number } = {},
): Promise<FacilityRecordsResult<T>> {
    const query = new URLSearchParams({ facility_id: facilityId, kind, ids_only: String(idsOnly), offset: String(offset), limit: String(limit) });
    if (sinceDays !== undefined) query.set('since_days', String(sinceDays));
    const got = await getJson(`/api/v1/records/facility?${query}`);
    if (!got.ok) return got;
    const data = got.data as { total?: unknown; ids?: unknown; updated_at?: unknown; records?: unknown };
    if (typeof data.total !== 'number' || !Array.isArray(data.ids) || !Array.isArray(data.records)) {
        return { ok: false, reason: 'error' };
    }
    const versions = Array.isArray(data.updated_at) && data.updated_at.length === data.ids.length ? (data.updated_at as string[]) : data.ids.map(() => '');
    return { ok: true, total: data.total, ids: data.ids as string[], versions, records: data.records as T[] };
}

// ── device check-ins ─────────────────────────────────────────────────────────

/** What a device says about itself: counts and times, never a record. */
export interface DeviceReport {
    device_id: string;
    pending: number;
    blocked: number;
    oldest_pending_at: string | null;
    last_upload_at: string | null;
    encrypted: boolean | null;
    /** The relay holds a recovery copy of this device's records key (null: no vault). */
    recoverable: boolean | null;
    app_version: string | null;
    /** Proves this check-in comes from the device that first used this id (lib/device/deviceId.ts). */
    device_secret: string;
}

/** Report this device's backlog to the district service. Never throws; the outcome says whether to try again. */
export function sendHeartbeat(report: DeviceReport): Promise<UploadOutcome> {
    return post('/api/v1/devices/heartbeat', report);
}

/** One device's last check-in, as GET /api/v1/devices returns it. */
export interface DeviceCheckIn {
    device_id: string;
    facility_id: string | null;
    user_id: string | null;
    role: string | null;
    pending: number;
    blocked: number;
    oldest_pending_at: string | null;
    last_upload_at: string | null;
    encrypted: boolean | null;
    /** The relay holds a recovery copy of the device's records key (null: no vault, or an older build). */
    recoverable?: boolean | null;
    app_version: string | null;
    reported_at: string;
    /** Not heard from within quietHours: lost, broken, switched off or out of signal. */
    quiet: boolean;
}

export type DevicesResult = { ok: true; quietHours: number; devices: DeviceCheckIn[] } | ReadFailure;

/**
 * Every device's last check-in, quietest first. A facility's staff see their
 * own facility's devices; the district roles see all, or one facility's.
 */
export async function fetchDevices(facilityId?: string): Promise<DevicesResult> {
    const got = await getJson(`/api/v1/devices${facilityId ? `?facility_id=${encodeURIComponent(facilityId)}` : ''}`);
    if (!got.ok) return got;
    const data = got.data as { quiet_hours?: unknown; devices?: unknown };
    if (typeof data.quiet_hours !== 'number' || !Array.isArray(data.devices)) return { ok: false, reason: 'error' };
    return { ok: true, quietHours: data.quiet_hours, devices: data.devices as DeviceCheckIn[] };
}

// ── district totals ──────────────────────────────────────────────────────────

export interface FacilityOverviewRow {
    facility_id: string;
    patients: number;
    red: number;
    high_risk: number;
    referrals_out: number;
    referrals_in: number;
    open_referrals_in: number;
    queue_waiting: number;
    avg_wait_minutes: number | null;
    essential_medicines_pct: number | null;
    devices: number;
    quiet_devices: number;
    unsent_records: number;
    last_received_at: string | null;
}

/**
 * The command centre's figures, computed by the district service from every
 * record the devices uploaded (GET /api/v1/district/overview). Counts only:
 * no name or record is in it.
 */
export interface DistrictOverview {
    generated_at: string;
    window_days: number;
    /** When the newest record at the service arrived: how current these figures can be. */
    records_through: string | null;
    records: { patients: number; referrals: number; queue_tokens: number; stock_lines: number; appointments: number };
    triage: { red: number; yellow: number; green: number; unrecorded: number };
    high_risk_patients: number;
    maternal_high_risk: number;
    maternal_followup_on_schedule: number;
    maternal_followup_on_schedule_pct: number | null;
    open_referrals: number;
    in_transit: number;
    referrals_decided: number;
    referrals_completed: number;
    referral_completion_pct: number | null;
    danger_signs: {
        detected: number;
        escalated: number;
        reached_definitive_care: number;
        awaiting_escalation: number;
        in_transit: number;
        escalation_rate: number;
        completion_rate: number;
    };
    queue: { waiting: number; consulted: number; avg_wait_minutes: number | null };
    medicines: { essential_lines: number; adequate: number; availability_pct: number | null };
    activity: { registrations: number; visits: number; referrals_raised: number };
    devices: {
        reporting: number;
        quiet: number;
        unsent_records: number;
        unsent_on_quiet_devices: number;
        oldest_unsent_at: string | null;
        unencrypted: number;
    };
    facilities: FacilityOverviewRow[];
}

export type DistrictOverviewResult = { ok: true; overview: DistrictOverview } | ReadFailure;

/** District totals from the district service. DHO and Super Admin only (analytics:view). */
export async function fetchDistrictOverview(days = 7): Promise<DistrictOverviewResult> {
    const got = await getJson(`/api/v1/district/overview?days=${encodeURIComponent(String(days))}`);
    if (!got.ok) return got;
    const data = got.data as Partial<DistrictOverview>;
    // A malformed body must not render as a district with nothing in it.
    if (!data.records || !data.triage || !data.danger_signs || !Array.isArray(data.facilities)) return { ok: false, reason: 'error' };
    return { ok: true, overview: data as DistrictOverview };
}
