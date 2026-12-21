/**
 * Restore a facility's patient records onto this device from the district service.
 *
 * A phone that replaces a lost or broken one starts empty. Its predecessor
 * uploaded every patient it registered or changed (lib/sync/outbox.ts), so the
 * facility's history is at the district service. This finds which of those
 * records this device lacks — by id, before downloading any — and saves only
 * those. A record the device already holds is never overwritten: the device is
 * the source of truth, and its copy is at least as new as the one it uploaded.
 *
 * Restored records are saved straight to IndexedDB, not through the outbox:
 * they came from the service, so sending them back would be a loop.
 *
 * The same holds for the facility's OPD queue tokens, stock lines and
 * appointments (below), for the staff who manage them.
 */

import {
    getAllMedicines,
    getAllPatients,
    getAppointments,
    getPatient,
    getQueueEntries,
    getSyncQueue,
    restoreAppointment,
    restoreMedicine,
    restoreQueueEntry,
    savePatient,
} from '@/lib/db';
import type { Patient } from '@/types/patient';
import { VaultLockedError } from '@/lib/security/vault';
import type { MedicineStockItem, QueueEntry } from '@/types/facility';
import type { Appointment } from '@/types/appointment';
import { can, type Permission, type StaffRole } from '@/lib/auth/permissions';
import { fetchFacilityPatients, fetchFacilityRecords, type FacilityPatientsResult, type FacilityRecordKind } from './cloudRecords';

type Failure = Extract<FacilityPatientsResult, { ok: false }>;

const ID_PAGE = 2000;
const RECORD_PAGE = 500;

/** The ids the service holds that the device does not. */
export function missingIds(onDevice: Iterable<string>, atService: readonly string[]): string[] {
    const held = new Set(onDevice);
    return atService.filter(id => !held.has(id));
}

async function serviceIds(facilityId: string): Promise<{ ok: true; ids: string[] } | Failure> {
    const ids: string[] = [];
    for (let offset = 0; ; offset += ID_PAGE) {
        const page = await fetchFacilityPatients(facilityId, { idsOnly: true, offset, limit: ID_PAGE });
        if (!page.ok) return page;
        ids.push(...page.ids);
        if (page.ids.length < ID_PAGE || ids.length >= page.total) return { ok: true, ids };
    }
}

/** How many of the facility's records at the district service this device lacks. */
export async function countMissing(facilityId: string): Promise<{ ok: true; missing: number; total: number } | Failure> {
    const found = await serviceIds(facilityId);
    if (!found.ok) return found;
    const local = (await getAllPatients()).map(p => p.id);
    return { ok: true, missing: missingIds(local, found.ids).length, total: found.ids.length };
}

/**
 * Download and save the facility's records this device lacks. Resolves to how
 * many were restored; a failure part-way keeps what was already saved.
 */
export async function restoreFacilityPatients(facilityId: string): Promise<{ ok: true; restored: number } | (Failure & { restored: number })> {
    const found = await serviceIds(facilityId);
    if (!found.ok) return { ...found, restored: 0 };
    const wanted = new Set(missingIds((await getAllPatients()).map(p => p.id), found.ids));
    let restored = 0;
    for (let offset = 0; wanted.size > 0 && offset < found.ids.length; offset += RECORD_PAGE) {
        const page = await fetchFacilityPatients(facilityId, { offset, limit: RECORD_PAGE });
        if (!page.ok) return { ...page, restored };
        for (const patient of page.patients as Patient[]) {
            if (!patient?.id || !wanted.has(patient.id)) continue;
            // Re-checked at the moment of saving: the device may have received or
            // registered this patient since the list was read. One it holds but
            // cannot open (damaged, or sealed with a key it no longer has) is kept
            // as it is, never overwritten, and the rest go on.
            let held: Patient | undefined;
            try {
                held = await getPatient(patient.id);
            } catch (error) {
                if (error instanceof VaultLockedError) throw error;
                wanted.delete(patient.id);
                continue;
            }
            if (held) { wanted.delete(patient.id); continue; }
            await savePatient({ ...patient, isSynced: true });
            wanted.delete(patient.id);
            restored += 1;
        }
    }
    return { ok: true, restored };
}

// ── a facility's queue, stock and appointments ──────────────────────────────
//
// Unlike patients, these change in place all day: a token is called, a stock
// count goes down. So a replacement device takes the district's copy of one it
// lacks, and also of one it holds an older version of (by `updatedAt`) — a
// demonstration build starts every device with the same seeded stock lines,
// and the count that matters is the one the lost device last uploaded. Never
// over a change of its own still waiting to upload: that one is newer.

type FacilityRecord = QueueEntry | MedicineStockItem | Appointment;

interface KindRules {
    permission: Permission;
    /** The outbox key prefix of this kind (lib/sync/outbox.ts). */
    outboxKey: string;
    held: (facilityId: string) => Promise<FacilityRecord[]>;
    /**
     * Store the district's copy if `wanted` still holds for what this device
     * holds at that moment (a compare-and-swap in lib/db.ts). Resolves to
     * whether it was stored.
     */
    restore: (record: FacilityRecord, wanted: (current: FacilityRecord | undefined) => Promise<boolean>) => Promise<boolean>;
}

const KINDS: Record<FacilityRecordKind, KindRules> = {
    queue: {
        permission: 'queue:manage',
        outboxKey: 'queue',
        held: facilityId => getQueueEntries(facilityId),
        restore: (record, wanted) => restoreQueueEntry(record as QueueEntry, wanted),
    },
    stock: {
        permission: 'stock:manage',
        outboxKey: 'stock',
        held: async facilityId => (await getAllMedicines()).filter(m => m.facilityId === facilityId),
        restore: (record, wanted) => restoreMedicine(record as MedicineStockItem, wanted),
    },
    appointments: {
        permission: 'appointments:manage',
        outboxKey: 'appointment',
        held: facilityId => getAppointments(facilityId),
        restore: (record, wanted) => restoreAppointment(record as Appointment, wanted),
    },
};

export const FACILITY_RECORD_KINDS = Object.keys(KINDS) as FacilityRecordKind[];

/** The kinds a role restores: those it manages at its facility. */
export function restorableKinds(role: StaffRole | null | undefined): FacilityRecordKind[] {
    return FACILITY_RECORD_KINDS.filter(kind => can(role, KINDS[kind].permission));
}

const versionOf = (t: string | undefined): number => {
    const ms = t ? Date.parse(t) : NaN;
    return Number.isFinite(ms) ? ms : 0;
};

/**
 * Should the district's copy (changed at `serviceVersion`) replace what this
 * device holds? Yes when the device lacks it, or holds an older copy with no
 * change of its own waiting to upload.
 */
export function districtCopyWanted(serviceVersion: string, local: { updatedAt?: string } | undefined, unsent: boolean): boolean {
    if (!local) return true;
    if (unsent) return false;
    return versionOf(serviceVersion) > versionOf(local.updatedAt);
}

async function unsentKeys(): Promise<Set<string>> {
    return new Set((await getSyncQueue()).map(item => item.id));
}

async function serviceVersions(kind: FacilityRecordKind, facilityId: string): Promise<{ ok: true; versions: Map<string, string> } | Failure> {
    const versions = new Map<string, string>();
    for (let offset = 0; ; offset += ID_PAGE) {
        const page = await fetchFacilityRecords<FacilityRecord>(kind, facilityId, { idsOnly: true, offset, limit: ID_PAGE });
        if (!page.ok) return page;
        page.ids.forEach((id, i) => versions.set(id, page.versions[i] ?? ''));
        if (page.ids.length < ID_PAGE || versions.size >= page.total) return { ok: true, versions };
    }
}

/** Which of the district's records of one kind this device should take, by id. */
async function wantedIds(kind: FacilityRecordKind, facilityId: string): Promise<{ ok: true; wanted: Set<string>; total: number } | Failure> {
    const found = await serviceVersions(kind, facilityId);
    if (!found.ok) return found;
    const rules = KINDS[kind];
    const held = new Map((await rules.held(facilityId)).map(r => [r.id, r]));
    const unsent = await unsentKeys();
    const wanted = new Set<string>();
    for (const [id, version] of found.versions) {
        if (districtCopyWanted(version, held.get(id), unsent.has(`${rules.outboxKey}:${id}`))) wanted.add(id);
    }
    return { ok: true, wanted, total: found.versions.size };
}

/** How many of each kind the district holds for the facility that this device should take. */
export async function countFacilityRecordsWanted(
    facilityId: string,
    kinds: readonly FacilityRecordKind[],
): Promise<{ ok: true; counts: Partial<Record<FacilityRecordKind, { wanted: number; total: number }>> } | Failure> {
    const counts: Partial<Record<FacilityRecordKind, { wanted: number; total: number }>> = {};
    for (const kind of kinds) {
        const found = await wantedIds(kind, facilityId);
        if (!found.ok) return found;
        counts[kind] = { wanted: found.wanted.size, total: found.total };
    }
    return { ok: true, counts };
}

/**
 * Download and save the facility's records of one kind that this device
 * should take. Each is checked again at the moment of saving, against what
 * the device holds then. A failure part-way keeps what was already saved.
 */
export async function restoreFacilityRecords(
    facilityId: string,
    kind: FacilityRecordKind,
): Promise<{ ok: true; restored: number } | (Failure & { restored: number })> {
    const found = await wantedIds(kind, facilityId);
    if (!found.ok) return { ...found, restored: 0 };
    const rules = KINDS[kind];
    let restored = 0;
    for (let offset = 0; found.wanted.size > 0 && offset < found.total; offset += RECORD_PAGE) {
        const page = await fetchFacilityRecords<FacilityRecord>(kind, facilityId, { offset, limit: RECORD_PAGE });
        if (!page.ok) return { ...page, restored };
        for (let i = 0; i < page.records.length; i++) {
            const record = page.records[i];
            if (!record?.id || !found.wanted.has(record.id)) continue;
            // Filed under this facility, or it is not this facility's to take.
            if (record.facilityId !== facilityId) continue;
            const version = page.versions[i] ?? '';
            // Judged against what the device holds at the moment of saving, and
            // saved only if that is still so: a token called meanwhile stays called.
            const wanted = async (current: FacilityRecord | undefined) =>
                districtCopyWanted(version, current, (await unsentKeys()).has(`${rules.outboxKey}:${record.id}`));
            // Its version is the district's (the time the service files it under,
            // never later than the service's own clock), so the next check does
            // not offer it again, and a copy from a phone whose clock ran ahead
            // does not stop this device taking later changes.
            if (await rules.restore({ ...record, updatedAt: version || record.updatedAt } as FacilityRecord, wanted)) restored += 1;
            found.wanted.delete(record.id);
        }
    }
    return { ok: true, restored };
}
