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
 */

import { facilityRecordIds, facilityRecordKey, getAllPatients, getPatient, restoreFacilityRecord, savePatient, type FacilityWorkingRecord } from '@/lib/db';
import type { Patient } from '@/types/patient';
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
            // registered this patient since the list was read.
            if (await getPatient(patient.id)) { wanted.delete(patient.id); continue; }
            await savePatient({ ...patient, isSynced: true });
            wanted.delete(patient.id);
            restored += 1;
        }
    }
    return { ok: true, restored };
}

// ── the facility's working records ──────────────────────────────────────────
// Queue tokens, appointments, stock lines, diagnostic orders, maintenance
// tickets and the facility's bed/equipment report.

export const WORKING_KINDS: readonly FacilityRecordKind[] = ['queue', 'appointment', 'stock', 'diagnostic', 'ticket', 'resource'];

/**
 * How far back each kind is restored. The day's queue, bookings and lab orders
 * are working records: a month is plenty. A stock line, an open maintenance
 * ticket or the bed report is standing state that may not have changed for
 * months, and the bed report is the one record admissions cannot do without
 * (adjustOccupancy refuses when the device has none), so those go back a year.
 */
const RESTORE_WINDOW_DAYS: Record<FacilityRecordKind, number> = {
    queue: 30, appointment: 30, diagnostic: 30, stock: 365, ticket: 365, resource: 365,
};

const noneRestored = (): Record<FacilityRecordKind, number> =>
    ({ queue: 0, appointment: 0, stock: 0, diagnostic: 0, ticket: 0, resource: 0 });

/** The facility's own records of one kind the service returned, by key. */
function ownRecords(kind: FacilityRecordKind, records: readonly FacilityWorkingRecord[], facilityId: string): Map<string, FacilityWorkingRecord> {
    const own = new Map<string, FacilityWorkingRecord>();
    for (const record of records) {
        if (!record || record.facilityId !== facilityId) continue;
        const key = facilityRecordKey(kind, record);
        if (key && !own.has(key)) own.set(key, record);
    }
    return own;
}

/**
 * Restore the working records the district service holds for the facility and
 * this device lacks. As with patients, nothing the device already holds is
 * overwritten. One kind failing does not stop the others; `failed` names the
 * kinds that could not be fetched.
 */
export async function restoreFacilityWorkingRecords(
    facilityId: string,
): Promise<{ restored: Record<FacilityRecordKind, number>; failed: FacilityRecordKind[] }> {
    const restored = noneRestored();
    const failed: FacilityRecordKind[] = [];
    for (const kind of WORKING_KINDS) {
        const page = await fetchFacilityRecords<FacilityWorkingRecord>(facilityId, kind, RESTORE_WINDOW_DAYS[kind]);
        if (!page.ok) { failed.push(kind); continue; }
        const own = ownRecords(kind, page.records, facilityId);
        for (const key of missingIds(await facilityRecordIds(kind), [...own.keys()])) {
            // restoreFacilityRecord re-checks at the moment of saving and never overwrites.
            if (await restoreFacilityRecord(kind, own.get(key)!)) restored[kind] += 1;
        }
    }
    return { restored, failed };
}

/** How many working records the service holds that this device lacks, or null when it cannot be asked. */
export async function countMissingWorkingRecords(facilityId: string): Promise<number | null> {
    let missing = 0;
    for (const kind of WORKING_KINDS) {
        const page = await fetchFacilityRecords<FacilityWorkingRecord>(facilityId, kind, RESTORE_WINDOW_DAYS[kind]);
        if (!page.ok) return null;
        missing += missingIds(await facilityRecordIds(kind), [...ownRecords(kind, page.records, facilityId).keys()]).length;
    }
    return missing;
}

/** Whether this device holds no queue token at all — a new or replacement device. */
export async function holdsNoQueue(): Promise<boolean> {
    return (await facilityRecordIds('queue')).length === 0;
}
