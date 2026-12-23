/**
 * IndexedDB wrapper for offline rural public healthcare data storage
 * Version 6: longitudinal patients, the referral lifecycle with notifications, staff
 * directory, facility resources and maintenance log, queue, stock and diagnostics.
 * v6 adds no stores: it re-keys records that name a retired facility id, and
 * repairs databases an abandoned development build left at version 5.
 *
 * Records that identify patients are sealed with this device's key when its
 * vault is open (lib/security/vault.ts): every read and write of those stores
 * goes through readOne / readAll / writeOne / updateRows below, never straight
 * to IndexedDB. Reference data (facilities, stock, the staff directory, beds,
 * maintenance, the audit trail) stays in the clear: the public pages read it
 * without a sign-in, and it names no patient.
 * @module lib/db */

import { openDB, IDBPDatabase, IDBPTransaction, StoreNames, StoreValue } from 'idb';
import toast from 'react-hot-toast';
import { Patient, SyncQueueItem, ReferralRecord, VisitRecord } from '@/types/patient';
import { QueueEntry, MedicineStockItem, DiagnosticOrder, Facility, AuditLogEntry } from '@/types/facility';
import { Appointment } from '@/types/appointment';
import type { NotificationRecord, ReferralEvent } from '@/types/referral';
import type { FacilityResources, MaintenanceTicket, WardType } from '@/types/resources';
import type { StaffUser } from '@/lib/auth/users';
import { SEED_USERS } from '@/lib/auth/users';
import { seedReferrals, seedNotifications } from '@/lib/data/referralSeed';
import { SEED_RESOURCES, SEED_MAINTENANCE } from '@/lib/data/resources';
import { RETIRED_FACILITY_IDS, remapRetiredFacilityIds } from '@/lib/data/facilityIds';
import { PLACE_NAME_STORES, restorePlaceNames } from '@/lib/data/placeNames';
import {
    holdsDemonstrationRecords,
    isSealedRow,
    keyIsCurrent,
    onVaultChange,
    openRow,
    replaceVaultFor,
    sealRow,
    vaultOwner,
    vaultState,
    vaultSummary,
    VaultLockedError,
    whileNoOtherTabHoldsTheKey,
    type VaultUser,
} from '@/lib/security/vault';
import { isDistrictWide, type StaffRole } from '@/lib/auth/permissions';
import { forgetSyncPoints } from '@/lib/sync/syncPoints';
import { changeStamp } from '@/lib/sync/clock';

/** Seeded accounts as they were before the demo moved to Sangamner (2026-10-22). */
const OLD_SEED_STAFF: Record<string, { staffId: string; name: string }> = {
    'u-anm-kothi': { staffId: 'ANM-KOT-1021', name: 'Sunita Hichami' },
    'u-anm-govindpur': { staffId: 'ANM-GOV-1022', name: 'Kavita Madavi' },
    'u-mo-bhamragad': { staffId: 'MO-GAD-4412', name: 'Dr. Suresh Atram' },
    'u-mo-perimili': { staffId: 'MO-PER-4413', name: 'Dr. Anjali Borkar' },
    'u-ha-chc': { staffId: 'HA-CHC-7001', name: 'Rajesh Kodape' },
    'u-ha-sdh': { staffId: 'HA-SDH-7002', name: 'Nanda Gedam' },
    'u-ha-dh': { staffId: 'HA-DH-7003', name: 'Meera Wanjari' },
    'u-sp-chc': { staffId: 'SP-CHC-5101', name: 'Dr. Prakash Uike' },
    'u-sp-dh': { staffId: 'SP-DH-5102', name: 'Dr. Pramod Khandate' },
    'u-dho': { staffId: 'DHO-DIST-0001', name: 'Dr. Kiran Dhurve' },
};
import { PRODUCTION } from '@/lib/config/mode';
import { normalizeReferral } from '@/lib/referrals/workflow';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '@/lib/logger';
import { sayNow } from '@/lib/hooks/useSay';
import { retry } from '@/lib/utils/retry';
import {
    seedPatients,
    demoSeedProblem,
    SEED_QUEUE,
    SEED_MEDICINES,
    SEED_DIAGNOSTICS,
    SEED_APPOINTMENTS,
    FACILITY_NETWORK
} from '@/lib/data/facilities';

type NalamMeshDB = {
    patients: {
        key: string;
        value: Patient;
        indexes: {
            'by-sync': boolean;
            'by-timestamp': string;
            'by-triage': string;
        };
    };
    referrals: {
        key: string;
        value: ReferralRecord;
        indexes: {
            'by-status': string;
            'by-priority': string;
            'by-from-facility': string;
            'by-to-facility': string;
        };
    };
    queue: {
        key: string;
        value: QueueEntry;
        indexes: {
            'by-facility': string;
            'by-status': string;
            'by-priority': string;
        };
    };
    facilities: {
        key: string;
        value: Facility;
        indexes: {
            'by-type': string;
            'by-district': string;
        };
    };
    medicineStock: {
        key: string;
        value: MedicineStockItem;
        indexes: {
            'by-facility': string;
            'by-status': string;
            'by-category': string;
        };
    };
    diagnostics: {
        key: string;
        value: DiagnosticOrder;
        indexes: {
            'by-facility': string;
            'by-patient': string;
            'by-status': string;
        };
    };
    syncQueue: {
        key: string;
        value: SyncQueueItem;
        indexes: { 'by-retry': number };
    };
    auditLog: {
        key: string;
        value: AuditLogEntry;
        indexes: {
            'by-entity': string;
            'by-timestamp': string;
            'by-actor': string;
        };
    };
    appointments: {
        key: string;
        value: Appointment;
        indexes: {
            'by-facility': string;
            'by-date': string;
            'by-patient': string;
            'by-status': string;
        };
    };
    notifications: {
        key: string;
        value: NotificationRecord;
        indexes: {
            'by-recipient': string;
            'by-referral': string;
            'by-created': string;
        };
    };
    users: {
        key: string;
        value: StaffUser;
        indexes: { 'by-role': string };
    };
    facilityResources: {
        key: string;
        value: FacilityResources;
    };
    maintenanceLog: {
        key: string;
        value: MaintenanceTicket;
        indexes: {
            'by-facility': string;
            'by-status': string;
        };
    };
};

/** Referral ids seeded before the lifecycle rework, replaced by the v5 seed. */
const LEGACY_SEED_REFERRAL_IDS = ['ref-2025-01', 'ref-2025-02', 'ref-2025-03', 'ref-2025-04'];

const DB_NAME = 'nalammesh-rural-db';
/**
 * 6, not 5: an abandoned development build (git stash "WIP on
 * rbac-referral-flow") also opened this database as version 5 — with none of
 * the v5 stores. A browser that ran it opened here with no upgrade and failed
 * on every read. So the upgrade decides what to migrate from the stores it
 * finds, not from the version number alone.
 */
const DB_VERSION = 6;
// A future version whose upgrade rewrites records in an encrypted store must do
// that after the vault opens, not in the upgrade transaction: the transaction
// cannot wait for decryption, and sealed rows are skipped there (see below).

type UpgradeTransaction = IDBPTransaction<NalamMeshDB, StoreNames<NalamMeshDB>[], 'versionchange'>;

/** Stores whose records can name a facility. The audit log is left as it was written. */
const FACILITY_REFERENCING_STORES = [
    'referrals', 'patients', 'queue', 'medicineStock', 'diagnostics', 'appointments',
    'syncQueue', 'notifications', 'users', 'maintenanceLog',
] as const;

const supersededMessage = () => sayNow(
    'NalamMesh was updated in another tab. Reload this page to keep working.',
    'NalamMesh दूसरे टैब में अपडेट हुआ है। काम जारी रखने के लिए यह पृष्ठ फिर से खोलें।',
    'NalamMesh दुसऱ्या टॅबमध्ये अद्ययावत झाले आहे. काम सुरू ठेवण्यासाठी हे पान पुन्हा उघडा.'
);

/** This page's one connection, open or opening. */
let dbPromise: Promise<IDBPDatabase<NalamMeshDB>> | null = null;
/** Another tab upgraded the database past this page's code: only a reload helps. */
let superseded = false;

export class DatabaseError extends Error {
    constructor(message: string, public readonly cause?: unknown) {
        super(message);
        this.name = 'DatabaseError';
    }
}

/**
 * Open this device's database, upgrading and seeding it on first use.
 *
 * Every caller shares one open. A cold start used to open a connection for each
 * store that loaded first, each running its own seeding pass and all but one
 * left open — and a connection left open blocks the next upgrade.
 */
export async function getDB(): Promise<IDBPDatabase<NalamMeshDB>> {
    if (superseded) throw new DatabaseError(supersededMessage());
    if (!dbPromise) {
        dbPromise = openDatabase().catch((error: unknown) => {
            dbPromise = null; // the next call tries again
            // name and message spelled out: the logger JSON-encodes its context,
            // and an Error or DOMException encodes as {}.
            logger.error('Failed to initialize IndexedDB', {
                error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
            });
            throw new DatabaseError('Failed to initialize database', error);
        });
    }
    return dbPromise;
}

/** Close this page's connection. The next getDB() opens (and if need be upgrades) afresh. */
export async function closeDB(): Promise<void> {
    const pending = dbPromise;
    dbPromise = null;
    superseded = false;
    const db = pending ? await pending.catch(() => null) : null;
    db?.close();
}

function openDatabase(): Promise<IDBPDatabase<NalamMeshDB>> {
    return retry(
        async () => {
            const db = await openDB<NalamMeshDB>(DB_NAME, DB_VERSION, {
                // All or nothing. idb does not abort when an async upgrade throws, so
                // without this a migration failing part-way would leave the device
                // on the new version with half its records moved, never to rerun.
                upgrade(database, oldVersion, newVersion, tx) {
                    // An abort also rejects tx.done; openDB reports it, so observe it here.
                    tx.done.catch(() => undefined);
                    upgradeDatabase(database, oldVersion, newVersion, tx).catch((error: unknown) => {
                        logger.error('IndexedDB upgrade failed and was rolled back', {
                            fromVersion: oldVersion,
                            error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
                        });
                        try {
                            tx.abort();
                        } catch {
                            // already aborting: a failed request aborts its transaction
                        }
                    });
                },
                // This page's upgrade is waiting for a tab still on the old version.
                // It carries on by itself once that tab closes or reloads.
                blocked() {
                    logger.warn('IndexedDB upgrade waiting for another NalamMesh tab');
                    toast.error(sayNow(
                        'NalamMesh is open in another tab on an older version. Close or reload that tab to continue.',
                        'NalamMesh दूसरे टैब में पुराने संस्करण पर खुला है। जारी रखने के लिए वह टैब बंद करें या फिर से खोलें।',
                        'NalamMesh दुसऱ्या टॅबमध्ये जुन्या आवृत्तीत उघडे आहे. पुढे जाण्यासाठी तो टॅब बंद करा किंवा पुन्हा उघडा.'
                    ), {
                        id: 'db-blocked',
                        duration: 15000,
                    });
                },
                // A newer version in another tab needs this connection closed.
                blocking(_currentVersion, _blockedVersion, event) {
                    (event.target as IDBDatabase).close();
                    superseded = true;
                    dbPromise = null;
                    toast.error(supersededMessage(), { id: 'db-superseded', duration: Infinity });
                },
                // Closed by the browser (site data cleared, storage failure): reopen on next use.
                terminated() {
                    dbPromise = null;
                    logger.error('IndexedDB connection closed by the browser');
                },
            });
            try {
                await seedDatabase(db);
            } catch (error) {
                db.close(); // a failed attempt must not leave a connection open
                throw error;
            }
            return db;
        },
        { maxRetries: 3, initialDelay: 500, maxDelay: 3000 }
    );
}

async function upgradeDatabase(
    db: IDBPDatabase<NalamMeshDB>,
    oldVersion: number,
    _newVersion: number | null,
    tx: UpgradeTransaction
): Promise<void> {
    // Decided before any store is created: a database without the lifecycle
    // stores predates them, whatever version number it carries.
    const predatesLifecycle = oldVersion > 0 && !db.objectStoreNames.contains('notifications');

    // 1. Patients store
    if (!db.objectStoreNames.contains('patients')) {
        const patientStore = db.createObjectStore('patients', { keyPath: 'id' });
        patientStore.createIndex('by-sync', 'isSynced');
        patientStore.createIndex('by-timestamp', 'timestamp');
        patientStore.createIndex('by-triage', 'triageStatus');
    }

    // 2. Referrals store
    if (!db.objectStoreNames.contains('referrals')) {
        const refStore = db.createObjectStore('referrals', { keyPath: 'id' });
        refStore.createIndex('by-status', 'status');
        refStore.createIndex('by-priority', 'priority');
        refStore.createIndex('by-from-facility', 'fromFacilityId');
        refStore.createIndex('by-to-facility', 'toFacilityId');
    }

    // 3. Queue store
    if (!db.objectStoreNames.contains('queue')) {
        const qStore = db.createObjectStore('queue', { keyPath: 'id' });
        qStore.createIndex('by-facility', 'facilityId');
        qStore.createIndex('by-status', 'status');
        qStore.createIndex('by-priority', 'priority');
    }

    // 4. Facilities store
    if (!db.objectStoreNames.contains('facilities')) {
        const facStore = db.createObjectStore('facilities', { keyPath: 'id' });
        facStore.createIndex('by-type', 'type');
        facStore.createIndex('by-district', 'district');
    }

    // 5. Medicine Stock store
    if (!db.objectStoreNames.contains('medicineStock')) {
        const medStore = db.createObjectStore('medicineStock', { keyPath: 'id' });
        medStore.createIndex('by-facility', 'facilityId');
        medStore.createIndex('by-status', 'status');
        medStore.createIndex('by-category', 'category');
    }

    // 6. Diagnostics store
    if (!db.objectStoreNames.contains('diagnostics')) {
        const diagStore = db.createObjectStore('diagnostics', { keyPath: 'id' });
        diagStore.createIndex('by-facility', 'facilityId');
        diagStore.createIndex('by-patient', 'patientId');
        diagStore.createIndex('by-status', 'status');
    }

    // 7. Sync queue store
    if (!db.objectStoreNames.contains('syncQueue')) {
        const syncStore = db.createObjectStore('syncQueue', { keyPath: 'id' });
        syncStore.createIndex('by-retry', 'retryCount');
    }

    // 8. Audit log (v3) — accountability trail for every mutation
    if (!db.objectStoreNames.contains('auditLog')) {
        const auditStore = db.createObjectStore('auditLog', { keyPath: 'id' });
        auditStore.createIndex('by-entity', 'entityType');
        auditStore.createIndex('by-timestamp', 'timestamp');
        auditStore.createIndex('by-actor', 'actorId');
    }

    // 9. Appointments (v4) — future-dated booking
    if (!db.objectStoreNames.contains('appointments')) {
        const apptStore = db.createObjectStore('appointments', { keyPath: 'id' });
        apptStore.createIndex('by-facility', 'facilityId');
        apptStore.createIndex('by-date', 'requestedDate');
        apptStore.createIndex('by-patient', 'patientId');
        apptStore.createIndex('by-status', 'status');
    }

    // 10–13 (v5) — referral lifecycle, RBAC and facility capacity
    if (!db.objectStoreNames.contains('notifications')) {
        const n = db.createObjectStore('notifications', { keyPath: 'id' });
        n.createIndex('by-recipient', 'recipient_user_id');
        n.createIndex('by-referral', 'referral_id');
        n.createIndex('by-created', 'created_at');
    }
    if (!db.objectStoreNames.contains('users')) {
        const u = db.createObjectStore('users', { keyPath: 'id' });
        u.createIndex('by-role', 'role');
    }
    if (!db.objectStoreNames.contains('facilityResources')) {
        db.createObjectStore('facilityResources', { keyPath: 'facilityId' });
    }
    if (!db.objectStoreNames.contains('maintenanceLog')) {
        const m = db.createObjectStore('maintenanceLog', { keyPath: 'id' });
        m.createIndex('by-facility', 'facilityId');
        m.createIndex('by-status', 'status');
    }

    // A device from before the lifecycle (v1–v4, or the abandoned build's v5)
    // keeps its own referrals, moved to the new lifecycle, and gains the v5 demo
    // cases. Only the four pre-rework seed referrals are replaced: they are demo
    // data, and the new seed covers every state they did and more.
    if (predatesLifecycle) {
        const refStore = tx.objectStore('referrals');
        // Where each patient was first referred from — the best
        // evidence of where they were registered, for patients
        // captured before registration carried a facility.
        const firstReferredFrom = new Map<string, { at: number; facilityId: string }>();
        let cursor = await refStore.openCursor();
        while (cursor) {
            if (LEGACY_SEED_REFERRAL_IDS.includes(cursor.value.id)) {
                await cursor.delete();
            } else {
                const migrated = normalizeReferral(cursor.value);
                await cursor.update(migrated);
                const at = Date.parse(String(migrated.referredAt)) || 0;
                const seen = firstReferredFrom.get(migrated.patientId);
                if (!seen || at < seen.at) firstReferredFrom.set(migrated.patientId, { at, facilityId: migrated.fromFacilityId });
            }
            cursor = await cursor.continue();
        }
        const patientStore = tx.objectStore('patients');
        // The demo patients only where this build carries the demo — never in
        // production, where they would join real records.
        if (demoRecordsFit()) {
            for (const seed of seedPatients()) {
                const existing = await patientStore.get(seed.id);
                await patientStore.put(existing ? { ...existing, registeredAtFacilityId: existing.registeredAtFacilityId ?? seed.registeredAtFacilityId } : seed);
            }
        }
        // Other pre-v5 patients: from their first referral, else
        // their latest visit. With neither, left unset rather than
        // guessed — the DHO still sees them; no facility claims them.
        let pc = await patientStore.openCursor();
        while (pc) {
            const pt: Patient = pc.value;
            if (!pt.registeredAtFacilityId) {
                const visits: VisitRecord[] = Array.isArray(pt.visits) ? pt.visits : [];
                const latestVisit = visits.reduce<VisitRecord | undefined>(
                    (a, b) => (!a || Date.parse(String(b.date)) > Date.parse(String(a.date)) ? b : a), undefined);
                const facilityId = firstReferredFrom.get(pt.id)?.facilityId ?? latestVisit?.facilityId;
                if (facilityId) await pc.update({ ...pt, registeredAtFacilityId: facilityId });
            }
            pc = await pc.continue();
        }
        if (demoRecordsFit()) {
            for (const r of seedReferrals()) await refStore.put(r);
            for (const n of seedNotifications()) await tx.objectStore('notifications').put(n);
        }
    }

    if (oldVersion > 0 && oldVersion < 6) await retireFacilityIds(tx, predatesLifecycle);
}

/**
 * Point every stored record at current facility ids (see lib/data/facilityIds).
 *
 * Before v5 nothing could edit the facility list — it is seed data, and is
 * replaced outright. From v5 the Super Admin can edit it, so it is replaced
 * only while it still holds a retired id, i.e. while it is the old seed.
 */
async function retireFacilityIds(tx: UpgradeTransaction, replaceFacilityList: boolean): Promise<void> {
    const facilities = tx.objectStore('facilities');
    let staleList = replaceFacilityList;
    for (const retired of Object.keys(RETIRED_FACILITY_IDS)) {
        if (await facilities.get(retired)) {
            staleList = true;
            await facilities.delete(retired);
        }
    }
    if (staleList) for (const f of FACILITY_NETWORK) await facilities.put(f);

    for (const name of FACILITY_REFERENCING_STORES) {
        let cursor = await tx.objectStore(name).openCursor();
        while (cursor) {
            // A sealed row cannot be read here (see DB_VERSION); none exists below v6.
            const remapped = isSealedRow(cursor.value) ? cursor.value : remapRetiredFacilityIds(cursor.value);
            if (remapped !== cursor.value) await cursor.update(remapped);
            cursor = await cursor.continue();
        }
    }

    // Bed returns are keyed by facility. One filed under a retired id moves to
    // the current id, unless the current id already has its own.
    const resources = tx.objectStore('facilityResources');
    for (const [retired, current] of Object.entries(RETIRED_FACILITY_IDS)) {
        const orphan = await resources.get(retired);
        if (!orphan) continue;
        await resources.delete(retired);
        if (!(await resources.get(current))) await resources.put({ ...orphan, facilityId: current });
    }
}

/** This page has said once why it seeds no demonstration records. */
let demoSkipLogged = false;

/**
 * Whether this build seeds the demonstration records. Never in production.
 * In an evaluation build whose facility list lacks the demo facilities (another
 * district's config), the device gets its facility list and the demo accounts,
 * no demo patients or referrals, and one warning — not a database that throws
 * on every open.
 */
function demoRecordsFit(): boolean {
    if (PRODUCTION) return false;
    const problem = demoSeedProblem();
    if (problem && !demoSkipLogged) {
        demoSkipLogged = true;
        logger.warn('Evaluation build: demonstration records not seeded', {
            reason: problem,
            seeded: 'the facility list and the demo accounts; accounts posted at the missing facilities name a facility this list does not have',
        });
    }
    return !problem;
}

/**
 * Put each facility in this build's list that the device does not hold yet,
 * on every open — so a rebuild that adds a facility reaches devices already
 * installed. A stored entry is never overwritten: it may carry the Super
 * Admin's edit. Needs no version change.
 */
async function addMissingFacilities(db: IDBPDatabase<NalamMeshDB>): Promise<void> {
    const tx = db.transaction('facilities', 'readwrite');
    const stored = new Set(await tx.store.getAllKeys());
    const missing = FACILITY_NETWORK.filter(f => !stored.has(f.id));
    await Promise.all(missing.map(f => tx.store.put(f)));
    await tx.done;
    if (missing.length > 0 && stored.size > 0) logger.info('Facilities added from this build', { ids: missing.map(f => f.id) });
}

/** Seed what is missing: everything on a fresh device, reference data on an upgraded one. */
async function seedDatabase(db: IDBPDatabase<NalamMeshDB>): Promise<void> {
    await addMissingFacilities(db);

    // A production build starts with the facility list and nothing else: no
    // fictional patients, referrals or stock, and no demo accounts on the
    // public PIN (lib/config/mode.ts). Staff come from the relay's directory.
    if (PRODUCTION) {
        // An evaluation build served at this address before seeded its demo
        // roster here, with the public PIN's hash, beside any account made on
        // the evaluation relay, with whatever PIN someone chose there. A
        // production build keeps none of them, or anyone could sign in offline
        // as one. A seeded account is the sign (a production build never makes
        // one: its accounts' ids come from the Super Admin's screen, or are the
        // bootstrap admin's): the whole directory goes, once, and the
        // production relay sends the real one at the next sign-in.
        const demoAccounts = new Set(SEED_USERS.map(u => u.id));
        if ((await db.getAllKeys('users')).some(id => demoAccounts.has(String(id)))) {
            const tx = db.transaction('users', 'readwrite');
            await tx.store.clear();
            await tx.done;
        }
        return;
    }

    // Auto-seed if empty
    const demo = demoRecordsFit();
    const patientCount = await db.count('patients');
    if (demo && patientCount === 0) {
        const tx = db.transaction(
            ['patients', 'referrals', 'queue', 'medicineStock', 'diagnostics', 'appointments', 'notifications'],
            'readwrite'
        );

        await Promise.all([
            ...seedPatients().map(p => tx.objectStore('patients').put(p)),
            ...seedReferrals().map(r => tx.objectStore('referrals').put(r)),
            ...SEED_QUEUE.map(q => tx.objectStore('queue').put(q)),
            ...SEED_MEDICINES.map(m => tx.objectStore('medicineStock').put(m)),
            ...SEED_DIAGNOSTICS.map(d => tx.objectStore('diagnostics').put(d)),
            ...SEED_APPOINTMENTS.map(a => tx.objectStore('appointments').put(a)),
            ...seedNotifications().map(n => tx.objectStore('notifications').put(n)),
        ]);
        await tx.done;
        logger.info('Database seeded with authentic Maharashtra healthcare dataset');
    }

    // Reference data added in v5 is seeded independently of patients,
    // so a device upgraded with patients already on it still gets it.
    if ((await db.count('users')) === 0) {
        const tx = db.transaction('users', 'readwrite');
        await Promise.all(SEED_USERS.map(u => tx.store.put(u)));
        await tx.done;
    } else {
        // A directory stored before PINs existed has seeded accounts with no
        // PIN hash, and nobody could sign in on this device. Give each seeded
        // account its shipped hash — only where it has none, so a PIN the
        // Super Admin set is kept.
        const tx = db.transaction('users', 'readwrite');
        for (const seed of SEED_USERS) {
            const stored = await tx.store.get(seed.id);
            // Not where the relay withheld the hash: that user's PIN may have been
            // changed, and putting the demo PIN back would let 2468 in.
            if (stored && !stored.pinHash && !stored.pinHashWithheld && seed.pinHash) await tx.store.put({ ...stored, pinHash: seed.pinHash });
            // The demo moved to Sangamner (2026-10-22): a seeded account still carrying its
            // old Staff ID or name takes the new ones. An account the Super Admin edited keeps its edits.
            const moved = stored && OLD_SEED_STAFF[seed.id];
            if (moved && stored.staffId === moved.staffId && stored.name === moved.name && (stored.staffId !== seed.staffId || stored.name !== seed.name)) {
                await tx.store.put({ ...stored, staffId: seed.staffId, name: seed.name });
            }
        }
        await tx.done;
    }
    if (demo && (await db.count('facilityResources')) === 0) {
        const tx = db.transaction(['facilityResources', 'maintenanceLog'], 'readwrite');
        await Promise.all([
            ...SEED_RESOURCES.map(r => tx.objectStore('facilityResources').put(r)),
            ...SEED_MAINTENANCE.map(m => tx.objectStore('maintenanceLog').put(m)),
        ]);
        await tx.done;
    }

    await restoreSeededPlaceNames(db);
}

/**
 * A device seeded by the generic build still says "Primary Health Centre —
 * Block A" and "Village 1". Put the real place names back — only in values
 * still exactly as that build wrote them (lib/data/placeNames), so edits stay.
 * Needs no version change: an up-to-date device reads each store and writes nothing.
 */
async function restoreSeededPlaceNames(db: IDBPDatabase<NalamMeshDB>): Promise<void> {
    const tx = db.transaction(PLACE_NAME_STORES, 'readwrite');
    let restored = 0;
    for (const name of PLACE_NAME_STORES) {
        let cursor = await tx.objectStore(name).openCursor();
        while (cursor) {
            // A sealed record was written by this build, which never used the generic names.
            const next = isSealedRow(cursor.value) ? cursor.value : restorePlaceNames(name, cursor.value);
            if (next !== cursor.value) {
                await cursor.update(next);
                restored += 1;
            }
            cursor = await cursor.continue();
        }
    }
    await tx.done;
    if (restored > 0) logger.info('Restored Ahilyanagar place names in records seeded by the generic build', { records: restored });
}

// -------------------------------------------------------------
// Patient Operations
// -------------------------------------------------------------

// -------------------------------------------------------------
// Sealed stores
// -------------------------------------------------------------

/** The stores whose records identify a patient: sealed whenever this device's vault is open. */
export const SEALED_STORES = ['patients', 'referrals', 'queue', 'diagnostics', 'appointments', 'notifications', 'syncQueue'] as const;
type SealedStore = (typeof SEALED_STORES)[number];
type Store = StoreNames<NalamMeshDB>;
type Value<S extends Store> = StoreValue<NalamMeshDB, S>;

const isSealedStore = (store: string): store is SealedStore => (SEALED_STORES as readonly string[]).includes(store);

/**
 * Fields kept readable beside a sealed row. The outbox compares a queued
 * change's id and time inside one transaction (settleSyncItem), where nothing
 * can be decrypted; a random id and when a change was made name no patient.
 */
const CLEAR_FIELDS: Partial<Record<SealedStore, readonly string[]>> = { syncQueue: ['createdAt', 'changeId', 'waitingSince', 'blocked'] };

/** The row to store for `value`: sealed in an encrypted store when the vault is open. */
async function seal<S extends Store>(store: S, value: Value<S>): Promise<Value<S>> {
    if (!isSealedStore(store)) return value;
    return (await sealRow(store, value as Value<S> & { id: string }, CLEAR_FIELDS[store])) as Value<S>;
}

/** The record a stored row holds. */
async function unseal<S extends Store>(store: S, raw: Value<S>): Promise<Value<S>> {
    return isSealedStore(store) ? openRow<Value<S>>(store, raw) : raw;
}

async function readOne<S extends Store>(store: S, key: string): Promise<Value<S> | undefined> {
    const db = await getDB();
    const raw = await db.get(store, key);
    return raw === undefined ? undefined : unseal(store, raw);
}

// ── records that will not open ───────────────────────────────────────────────
// A row that does not decrypt (damaged, or sealed with a key this device no
// longer has) is left as it is and out of what is read, so one bad row never
// makes a whole store look empty or stops the outbox sending the rest. They
// are counted, by store, for the screen to say so (components/shared/UnsentWarning.tsx).

const unreadable = new Map<string, Set<string>>();
type UnreadableListener = (count: number) => void;
const unreadableListeners = new Set<UnreadableListener>();

/** How many stored records this device could not open, as of the last read of each store. */
export function unreadableRecordCount(): number {
    let count = 0;
    unreadable.forEach(ids => (count += ids.size));
    return count;
}

export function onUnreadableChange(listener: UnreadableListener): () => void {
    unreadableListeners.add(listener);
    return () => unreadableListeners.delete(listener);
}

function noteUnreadable(store: string, ids: string[]): void {
    const before = unreadableRecordCount();
    if (ids.length > 0) unreadable.set(store, new Set(ids));
    else unreadable.delete(store);
    const after = unreadableRecordCount();
    if (after !== before) unreadableListeners.forEach(l => l(after));
}

async function readAll<S extends Store>(store: S): Promise<Value<S>[]> {
    const db = await getDB();
    const rows = await db.getAll(store);
    if (!isSealedStore(store)) return rows;
    const opened = await Promise.allSettled(rows.map(row => unseal(store, row)));
    const records: Value<S>[] = [];
    const bad: string[] = [];
    for (let i = 0; i < opened.length; i++) {
        const result = opened[i];
        if (result.status === 'fulfilled') records.push(result.value);
        else if (result.reason instanceof VaultLockedError) throw result.reason;
        else {
            bad.push(String((rows[i] as { id?: unknown }).id ?? i));
            console.error(`[db] ${store}: a record could not be opened and is left out`, result.reason);
        }
    }
    noteUnreadable(store, bad);
    if (store === 'syncQueue' && bad.length > 0) void markUnreadableQueued(rows.filter((_, i) => opened[i].status === 'rejected'));
    return records;
}

/**
 * A queued change that will not open can never be uploaded. Its row says so
 * in the clear (`unreadable`), so it is not counted as waiting — it would
 * otherwise hold the unsent warning up and stop the device being started over
 * for good. The ciphertext is kept as it is. Only marked by a tab whose key is
 * the vault's current one: a tab that missed another's start-over cannot open
 * the new rows either, and that is no proof they are damaged.
 */
async function markUnreadableQueued(rows: Value<'syncQueue'>[]): Promise<void> {
    try {
        if (!(await keyIsCurrent())) return;
        const db = await getDB();
        const tx = db.transaction('syncQueue', 'readwrite');
        for (const raw of rows) {
            const now = await tx.store.get(raw.id);
            if (now && sameRow(now, raw) && !(now as { unreadable?: boolean }).unreadable) await tx.store.put({ ...now, unreadable: true } as never);
        }
        await tx.done;
    } catch (error) {
        console.warn('[db] could not mark unreadable queued changes:', error);
    }
}

/** Sealed first, then written: nothing may be awaited inside an IndexedDB transaction but IndexedDB. */
async function writeOne<S extends Store>(store: S, value: Value<S>): Promise<void> {
    const sealed = await seal(store, value);
    const db = await getDB();
    await db.put(store, sealed);
}

/** The same stored row: the same seal (each seal has its own random IV), or the same plain record. */
function sameRow(a: unknown, b: unknown): boolean {
    if (a === undefined || b === undefined) return a === b;
    if (isSealedRow(a) || isSealedRow(b)) return isSealedRow(a) && isSealedRow(b) && a._iv === b._iv && a._ct === b._ct;
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Read, change and write records in an encrypted store without losing a
 * change made meanwhile. Decrypting and sealing cannot happen inside a
 * transaction, so each row is read and changed outside one, then written in
 * one only if it is still exactly the row that was read; otherwise it is read
 * again and the change re-applied (three tries). `change` returns the new
 * record, or null to leave it as it is.
 *
 * Resolves to the records as written, by id; a missing id is left out.
 */
async function updateRows<S extends Store>(
    store: S,
    ids: readonly string[],
    change: (current: Value<S>) => Value<S> | null,
): Promise<Map<string, Value<S>>> {
    const written = new Map<string, Value<S>>();
    let left = [...new Set(ids)];
    for (let attempt = 0; attempt < 3 && left.length > 0; attempt++) {
        const db = await getDB();
        const plans: { id: string; raw: Value<S>; next: Value<S>; row: Value<S> }[] = [];
        for (const id of left) {
            const raw = await db.get(store, id);
            if (raw === undefined) continue;
            const next = change(await unseal(store, raw));
            if (next) plans.push({ id, raw, next, row: await seal(store, next) });
        }
        const tx = db.transaction(store, 'readwrite');
        const raced: string[] = [];
        for (const plan of plans) {
            const now = await tx.store.get(plan.id);
            if (sameRow(now, plan.raw)) {
                await tx.store.put(plan.row);
                written.set(plan.id, plan.next);
            } else if (now !== undefined) {
                raced.push(plan.id);
            }
        }
        await tx.done;
        left = raced;
    }
    if (left.length > 0) throw new DatabaseError(`${store} ${left.join(', ')} kept changing and was not updated`);
    return written;
}

/**
 * Store a record restored from the district service, but only while what this
 * device holds is still what `wanted` judged: the stored copy is read, judged,
 * and the new one written only if the stored row has not changed meanwhile
 * (three tries), like updateRows. A token called or a stock line counted at
 * the moment of restoring is never put back to the district's older copy.
 * Resolves to the copy it replaced (undefined: there was none), or null when
 * it left the record as it is.
 */
async function restoreIfStill<S extends FacilityRecordStore>(
    store: S,
    key: string,
    record: Value<S>,
    wanted: (current: Value<S> | undefined) => Promise<boolean>,
): Promise<{ replaced: Value<S> | undefined } | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
        const db = await getDB();
        const raw = await db.get(store, key);
        let current: Value<S> | undefined;
        try {
            current = raw === undefined ? undefined : await unseal(store, raw);
        } catch (error) {
            if (error instanceof VaultLockedError) throw error;
            return null; // held here but will not open: kept as it is, never overwritten
        }
        if (!(await wanted(current))) return null;
        const row = await seal(store, record);
        const tx = db.transaction(store, 'readwrite');
        const now = await tx.store.get(key);
        const same = sameRow(now, raw);
        if (same) await tx.store.put(row);
        await tx.done;
        if (same) return { replaced: current };
    }
    return null; // it kept changing here: left as it is, and the next restore looks again
}

let sealing: Promise<number> | null = null;

/**
 * Seal every record still stored in the clear: those from before this device
 * had a vault, and demonstration data seeded since. Runs whenever the vault
 * opens, in batches, each row only if it is unchanged since it was read — a
 * record edited meanwhile was written sealed already. Resolves to how many
 * rows it sealed.
 */
export function sealPlaintextRows(): Promise<number> {
    sealing ??= (async () => {
        let count = 0;
        if (vaultState() !== 'unlocked') return count;
        const db = await getDB();
        for (const store of SEALED_STORES) {
            const keys = (await db.getAllKeys(store)) as string[];
            for (let i = 0; i < keys.length; i += 100) {
                if (vaultState() !== 'unlocked') return count;
                const plans: { key: string; raw: unknown; row: unknown }[] = [];
                for (const key of keys.slice(i, i + 100)) {
                    const raw = await db.get(store, key);
                    if (raw === undefined || isSealedRow(raw)) continue;
                    const row = await sealRow(store, raw as { id: string }, CLEAR_FIELDS[store]);
                    if (!isSealedRow(row)) return count; // the vault closed or went away meanwhile
                    plans.push({ key, raw, row });
                }
                if (plans.length === 0) continue;
                const tx = db.transaction(store, 'readwrite');
                for (const plan of plans) {
                    const now = await tx.store.get(plan.key);
                    if (now !== undefined && !isSealedRow(now) && sameRow(now, plan.raw)) {
                        await tx.store.put(plan.row as never);
                        count += 1;
                    }
                }
                await tx.done;
            }
        }
        if (count > 0) logger.info('Sealed records stored in the clear on this device', { records: count });
        return count;
    })()
        .catch(error => {
            logger.error('Sealing records stored in the clear stopped part-way; it resumes at the next unlock', {
                error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
            });
            return 0;
        })
        .finally(() => {
            sealing = null;
        });
    return sealing;
}

// The moment the vault opens, what is still in the clear is sealed.
onVaultChange(state => {
    if (state === 'unlocked') void sealPlaintextRows();
});

// -------------------------------------------------------------
// Patient Operations
// -------------------------------------------------------------

export async function savePatient(patient: Patient): Promise<void> {
    await writeOne('patients', patient);
}

/** Fetch one patient by id. Returns undefined if no such record exists on this device. */
export async function getPatient(id: string): Promise<Patient | undefined> {
    return readOne('patients', id);
}

/**
 * Every patient held on this device — only what is stored. An evaluation build
 * seeds its demonstration patients once, on first open; an empty store is shown
 * as empty, never filled in with fictional patients.
 */
export async function getAllPatients(): Promise<Patient[]> {
    return readAll('patients');
}

/**
 * Patients not yet acknowledged by a peer.
 *
 * Filtered after reading, not from the `by-sync` index: a sealed record has no
 * readable field to index, and a boolean is not a valid IndexedDB key anyway
 * (the index query this replaced threw in browsers).
 */
export async function getUnsyncedPatients(): Promise<Patient[]> {
    return (await readAll('patients')).filter(p => !p.isSynced);
}

/** Remove one patient from this device. Does not propagate to peers. */
export async function deletePatient(id: string): Promise<void> {
    const db = await getDB();
    await db.delete('patients', id);
}

// -------------------------------------------------------------
// Referral Operations
// -------------------------------------------------------------

export async function getAllReferrals(): Promise<ReferralRecord[]> {
    const refs = await readAll('referrals');
    // Normalised on read as well as on migration: a record that arrived from
    // an older device on the mesh must not reach a screen in the old shape.
    return refs.map(normalizeReferral);
}

export async function getReferral(id: string): Promise<ReferralRecord | undefined> {
    const ref = await readOne('referrals', id);
    return ref ? normalizeReferral(ref) : undefined;
}

// -------------------------------------------------------------
// Accountability audit trail
// -------------------------------------------------------------

/** Who an audit row is attributed to. */
export interface AuditActor {
    actorId: string;
    actorRole: string;
    actorName?: string;
    actorFacilityId?: string | null;
}

// The signed-in user of this tab, set at login (see stores/authStore). Until
// then, writes are attributed to "system" rather than to a fabricated clinician.
// Screens acting for someone else (the two-user simulation) pass the actor
// explicitly instead of relying on this.
let currentActor: AuditActor = { actorId: 'system', actorRole: 'SYSTEM' };

export function setCurrentActor(actorId: string, actorRole: string, actorName?: string, actorFacilityId?: string | null): void {
    currentActor = { actorId: actorId || 'system', actorRole: actorRole || 'SYSTEM', actorName, actorFacilityId };
}

/** The staff member currently attributed to writes. Set at login via setCurrentActor(). */
export function getCurrentActor(): AuditActor {
    return currentActor;
}

/**
 * Append one row to the audit trail — who, what, when, and at which facility.
 *
 * Deliberately NEVER throws. By the time this runs the clinical action has already
 * been committed, so a failed audit write must not roll back real care — it is
 * logged to the console and swallowed.
 *
 * Snapshots carry record ids and statuses only. Patient names must not be written
 * here: the audit surface is readable by the District Health Officer, and entityId
 * already resolves to the record for anyone entitled to see it.
 *
 * `id` lets a caller make the row idempotent — a referral event received from the
 * mesh and the same event made here land on one row, not two.
 */
export async function logAudit(
    entityType: AuditLogEntry['entityType'],
    entityId: string,
    action: string,
    snapshot?: { before?: unknown; after?: unknown },
    opts?: { actor?: AuditActor; id?: string; at?: string }
): Promise<void> {
    try {
        const db = await getDB();
        const who = opts?.actor ?? currentActor;
        const entry: AuditLogEntry = {
            id: opts?.id ?? uuidv4(),
            entityType,
            entityId,
            action,
            actorId: who.actorId,
            actorRole: who.actorRole,
            ...(who.actorName ? { actorName: who.actorName } : {}),
            actorFacilityId: who.actorFacilityId ?? null,
            timestamp: opts?.at ?? new Date().toISOString(),
            ...(snapshot?.before !== undefined ? { before: JSON.stringify(snapshot.before) } : {}),
            ...(snapshot?.after !== undefined ? { after: JSON.stringify(snapshot.after) } : {}),
        };
        await db.put('auditLog', entry);
    } catch (error) {
        console.error('Audit log write failed (clinical action already applied):', error);
    }
}

/** Recent audit entries, newest first. */
export async function getAuditLog(limit = 200): Promise<AuditLogEntry[]> {
    const db = await getDB();
    const all = await db.getAll('auditLog');
    return all
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, limit);
}

/** An audit row for one referral lifecycle event, keyed by the event so it is written once. */
function auditReferralEvent(ref: ReferralRecord, event: ReferralEvent): Promise<void> {
    return logAudit(
        'REFERRAL',
        ref.id,
        event.action === 'CREATE' ? 'CREATE' : `${event.action} → ${event.toStatus}`,
        {
            ...(event.fromStatus ? { before: { status: event.fromStatus } } : {}),
            after: {
                status: event.toStatus,
                from: ref.fromFacilityId,
                to: ref.toFacilityId,
                priority: ref.priority,
                // The length only, as for comments: a note is free text — rejection
                // detail, onward-referral reasons — and can name or describe the patient.
                ...(event.note ? { noteLength: event.note.length } : {}),
            },
        },
        {
            id: `audit:${event.id}`,
            at: event.at,
            actor: {
                actorId: event.actor.userId,
                actorRole: event.actor.role,
                actorName: event.actor.name,
                actorFacilityId: event.actor.facilityId,
            },
        }
    );
}

/**
 * Persist a referral and audit every lifecycle event it carries that this
 * device has not recorded before.
 *
 * One writer for both paths — an action taken here, and an update received
 * from the mesh — so the audit trail on every device holds the same history
 * regardless of where each step was taken. Audit rows are keyed by event id,
 * so re-saving the same referral never duplicates one.
 */
export async function saveReferral(referral: ReferralRecord): Promise<void> {
    const previous: ReferralRecord | undefined = await readOne('referrals', referral.id);
    await writeOne('referrals', referral);
    const known = new Set((previous?.timeline ?? []).map((e: ReferralEvent) => e.id));
    for (const event of referral.timeline) {
        if (!known.has(event.id)) await auditReferralEvent(referral, event);
    }
    const knownComments = new Set((previous?.comments ?? []).map((c: { id: string }) => c.id));
    for (const c of referral.comments) {
        if (knownComments.has(c.id)) continue;
        await logAudit('REFERRAL', referral.id, 'COMMENT', { after: { length: c.text.length } }, {
            id: `audit:${c.id}`,
            at: c.at,
            actor: { actorId: c.actor.userId, actorRole: c.actor.role, actorName: c.actor.name, actorFacilityId: c.actor.facilityId },
        });
    }
}

// -------------------------------------------------------------
// Notifications
// -------------------------------------------------------------

/**
 * Store notifications, keeping any already on this device as they are.
 *
 * The same notification can arrive twice — once made here, once echoed back
 * from the mesh. Overwriting would flip a notification the user already read
 * back to unread, so an existing row always wins.
 */
export async function saveNotifications(rows: readonly NotificationRecord[]): Promise<NotificationRecord[]> {
    if (rows.length === 0) return [];
    // Sealed before the transaction; whether a row exists needs no decrypting.
    const sealed = await Promise.all(rows.map(row => seal('notifications', row)));
    const db = await getDB();
    const tx = db.transaction('notifications', 'readwrite');
    const added: NotificationRecord[] = [];
    for (let i = 0; i < rows.length; i++) {
        if (await tx.store.get(rows[i].id)) continue;
        await tx.store.put(sealed[i]);
        added.push(rows[i]);
    }
    await tx.done;
    return added;
}

export async function getNotifications(): Promise<NotificationRecord[]> {
    const all = await readAll('notifications');
    return all.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export async function markNotificationsRead(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    await updateRows('notifications', ids, row => (row.is_read ? null : { ...row, is_read: true }));
}

// -------------------------------------------------------------
// Staff directory
// -------------------------------------------------------------

export async function getUsers(): Promise<StaffUser[]> {
    const db = await getDB();
    const users = await db.getAll('users');
    return users.length > 0 || PRODUCTION ? users : SEED_USERS;
}

/**
 * Store a change that was made — and audited — on another tab or device.
 *
 * Deliberately writes no audit row: attributing it here would name this
 * device's user as the author of someone else's change. Referral events are
 * the exception (see saveReferral), because each one carries its own actor.
 */
export async function storeFromMesh(
    store: 'users' | 'facilityResources' | 'maintenanceLog' | 'facilities',
    row: StaffUser | FacilityResources | MaintenanceTicket | Facility
): Promise<void> {
    const db = await getDB();
    // The union is narrowed by the store name at every call site.
    await db.put(store, row as never);
}

export async function saveUser(user: StaffUser): Promise<void> {
    const db = await getDB();
    const existing = await db.get('users', user.id);
    await db.put('users', user);
    await logAudit('USER', user.id, existing ? 'UPDATE' : 'CREATE', {
        ...(existing ? { before: { role: existing.role, facility: existing.facilityId, active: existing.active } } : {}),
        after: { role: user.role, facility: user.facilityId, active: user.active },
    });
}

// -------------------------------------------------------------
// Facility resources & maintenance
// -------------------------------------------------------------

export async function getAllResources(): Promise<FacilityResources[]> {
    const db = await getDB();
    const rows = await db.getAll('facilityResources');
    return rows;
}

export async function saveResources(resources: FacilityResources, change: string): Promise<void> {
    const db = await getDB();
    const existing = await db.get('facilityResources', resources.facilityId);
    await db.put('facilityResources', resources);
    facilityRecordSaved('resource', resources);
    await logAudit('RESOURCES', resources.facilityId, change, {
        ...(existing ? { before: summariseResources(existing) } : {}),
        after: summariseResources(resources),
    });
}

function summariseResources(r: FacilityResources) {
    return {
        beds: r.wards.map(w => `${w.ward}:${w.occupied}/${w.total}`).join(' '),
        staff: r.staffOnDuty.reduce((n, s) => n + s.count, 0),
    };
}

/**
 * Move a ward's occupancy by one — admission or discharge.
 *
 * Throws if the facility or ward is unknown: a discharge that silently fails
 * to free its bed leaves the Command Center showing a full hospital that is
 * not, and an admission that silently fails shows a bed that is taken as free.
 */
export async function adjustOccupancy(
    facilityId: string,
    ward: WardType,
    delta: 1 | -1,
    actor: AuditActor,
    referralId: string
): Promise<FacilityResources> {
    const db = await getDB();
    const stored: FacilityResources | undefined = await db.get('facilityResources', facilityId);
    // Only a bed report the facility filed: never a demonstration figure standing in for one.
    const res = stored;
    if (!res) throw new DatabaseError(sayNow('Beds not reported by this facility. The count was not changed.', 'इस केंद्र से बिस्तरों की सूचना प्राप्त नहीं। संख्या नहीं बदली गई।', 'या संस्थेकडून खाटांची माहिती प्राप्त नाही. संख्या बदलली नाही.'));
    const line = res.wards.find(w => w.ward === ward);
    if (!line) throw new DatabaseError(sayNow('Ward not available at this facility. The count was not changed.', 'यह वार्ड इस केंद्र में नहीं है। संख्या नहीं बदली गई।', 'हा विभाग या संस्थेत नाही. संख्या बदलली नाही.'));
    const before = line.occupied;
    const next: FacilityResources = {
        ...res,
        wards: res.wards.map(w => (w.ward === ward ? { ...w, occupied: Math.max(0, w.occupied + delta) } : w)),
        updatedAt: changeStamp(),
        updatedBy: actor.actorName ?? actor.actorId,
    };
    await db.put('facilityResources', next);
    facilityRecordSaved('resource', next);
    await logAudit('RESOURCES', facilityId, delta > 0 ? 'ADMISSION → BED OCCUPIED' : 'DISCHARGE → BED FREED', {
        before: { ward, occupied: before },
        after: { ward, occupied: Math.max(0, before + delta), referral: referralId },
    }, { actor });
    return next;
}

export async function getMaintenanceTickets(): Promise<MaintenanceTicket[]> {
    const db = await getDB();
    const rows = await db.getAll('maintenanceLog');
    return rows.sort((a, b) => Date.parse(b.reportedAt) - Date.parse(a.reportedAt));
}

export async function saveMaintenanceTicket(ticket: MaintenanceTicket, change: string): Promise<void> {
    const db = await getDB();
    const existing = await db.get('maintenanceLog', ticket.id);
    await db.put('maintenanceLog', ticket);
    facilityRecordSaved('ticket', ticket);
    await logAudit('MAINTENANCE', ticket.id, change, {
        ...(existing ? { before: { status: existing.status } } : {}),
        after: {
            facility: ticket.facilityId,
            target: ticket.target.kind === 'BEDS' ? `${ticket.target.ward} beds` : ticket.target.equipment,
            units: ticket.units,
            status: ticket.status,
        },
    });
}

// -------------------------------------------------------------
// Facility working records: queue tokens, appointments, stock lines,
// diagnostic orders, maintenance tickets and the facility's bed/equipment report
// -------------------------------------------------------------
// A lost phone must not take the day's queue, the stock register, the lab
// orders and the bed report with it. Each save (here and in the
// resource/maintenance and diagnostics sections) reports the record to a
// listener — the upload outbox (lib/sync/outbox.ts), which registers itself at
// app start. A listener rather than an import, so this module keeps no
// dependency on the network code and a save can never wait on, or fail with, it.

export type FacilityRecordKind = 'queue' | 'appointment' | 'stock' | 'diagnostic' | 'ticket' | 'resource';
export type FacilityWorkingRecord =
    | QueueEntry
    | Appointment
    | MedicineStockItem
    | DiagnosticOrder
    | MaintenanceTicket
    | FacilityResources;
type FacilityRecordListener = (kind: FacilityRecordKind, record: FacilityWorkingRecord) => void;

let facilityRecordListener: FacilityRecordListener | null = null;

/** Register the one listener told of every saved facility record. Returns an unregister function. */
export function onFacilityRecordSaved(listener: FacilityRecordListener): () => void {
    facilityRecordListener = listener;
    return () => {
        if (facilityRecordListener === listener) facilityRecordListener = null;
    };
}

function facilityRecordSaved(kind: FacilityRecordKind, record: FacilityWorkingRecord): void {
    try {
        facilityRecordListener?.(kind, record);
    } catch (err) {
        // The record is saved; only its upload was not queued.
        console.warn('[db] facility record listener failed:', err);
    }
}

const FACILITY_RECORD_STORE = {
    queue: 'queue',
    appointment: 'appointments',
    stock: 'medicineStock',
    diagnostic: 'diagnostics',
    ticket: 'maintenanceLog',
    resource: 'facilityResources',
} as const;
type FacilityRecordStore = (typeof FACILITY_RECORD_STORE)[FacilityRecordKind];

/**
 * The id a facility record is known by on this device, in the outbox and at
 * the district service. A facility's bed/equipment report has no id of its own:
 * there is one per facility, stored under the facility's id.
 */
export function facilityRecordKey(kind: FacilityRecordKind, record: FacilityWorkingRecord): string {
    if (!record || typeof record !== 'object') return '';
    const key = kind === 'resource' ? record.facilityId : (record as { id?: unknown }).id;
    return typeof key === 'string' ? key : '';
}

/** The records of one kind this device holds for a facility. */
export async function facilityRecordsHeld(kind: FacilityRecordKind, facilityId: string): Promise<FacilityWorkingRecord[]> {
    const rows = (await readAll(FACILITY_RECORD_STORE[kind])) as FacilityWorkingRecord[];
    return rows.filter(record => record.facilityId === facilityId);
}

/** Whether this device holds no queue token at all: a new or replacement device. Readable while the records are locked. */
export async function holdsNoQueue(): Promise<boolean> {
    return (await (await getDB()).count('queue')) === 0;
}

/**
 * Store a record restored from the district service, if `wanted` still holds
 * for the copy this device has at that moment; by default, only when it has
 * none. Not reported to the listener (it came from the service, so uploading it
 * again would be a loop), and audited as a restore, not as someone's change: nobody
 * booked, counted or reported anything on this device. Queue tokens and lab
 * orders are not audited when saved here either. Resolves to whether it was stored.
 */
export async function restoreFacilityRecord(
    kind: FacilityRecordKind,
    record: FacilityWorkingRecord,
    wanted: (current: FacilityWorkingRecord | undefined) => Promise<boolean> = async current => current === undefined,
): Promise<boolean> {
    const key = facilityRecordKey(kind, record);
    if (!key) return false;
    const store = FACILITY_RECORD_STORE[kind];
    const done = await restoreIfStill(store, key, record as Value<typeof store>, wanted as (current: Value<typeof store> | undefined) => Promise<boolean>);
    if (!done) return false;
    const entry = restoreAudit(kind, record, done.replaced as FacilityWorkingRecord | undefined);
    if (entry) await logAudit(entry.entity, key, 'RESTORED FROM DISTRICT', entry.values);
    return true;
}

function restoreAudit(kind: FacilityRecordKind, record: FacilityWorkingRecord, replaced: FacilityWorkingRecord | undefined) {
    if (kind === 'appointment') {
        return { entity: 'APPOINTMENT' as const, values: { after: { status: (record as Appointment).status } } };
    }
    if (kind === 'stock') {
        const line = (m: MedicineStockItem) => ({ name: m.name, stock: m.currentStock, status: m.status });
        return {
            entity: 'MEDICINE' as const,
            values: { ...(replaced ? { before: line(replaced as MedicineStockItem) } : {}), after: line(record as MedicineStockItem) },
        };
    }
    if (kind === 'ticket') {
        const { facilityId, status } = record as MaintenanceTicket;
        return { entity: 'MAINTENANCE' as const, values: { after: { facility: facilityId, status } } };
    }
    if (kind === 'resource') {
        return {
            entity: 'RESOURCES' as const,
            values: { ...(replaced ? { before: summariseResources(replaced as FacilityResources) } : {}), after: summariseResources(record as FacilityResources) },
        };
    }
    return null;
}

// -------------------------------------------------------------
// Appointment Operations
// -------------------------------------------------------------

export async function getAppointments(facilityId?: string): Promise<Appointment[]> {
    const all = await readAll('appointments');
    return facilityId ? all.filter(a => a.facilityId === facilityId) : all;
}

export async function getAppointment(id: string): Promise<Appointment | undefined> {
    return readOne('appointments', id);
}

/** Persist a citizen booking and record it in the audit trail. */
export async function saveAppointment(appt: Appointment): Promise<void> {
    await writeOne('appointments', appt);
    facilityRecordSaved('appointment', appt);
    await logAudit('APPOINTMENT', appt.id, 'BOOK', {
        after: { facility: appt.facilityName, date: appt.requestedDate, slot: appt.slot, dept: appt.department },
    });
}

/**
 * Move an appointment through its lifecycle, optionally linking the queue token
 * created when the patient arrives. Throws if the appointment is not found.
 * Resolves to the appointment as stored, for the upload outbox.
 */
export async function updateAppointmentStatus(
    id: string,
    status: Appointment['status'],
    patch?: { tokenId?: string }
): Promise<Appointment> {
    let previousStatus: Appointment['status'] | undefined;
    const at = changeStamp();
    const written = await updateRows('appointments', [id], appt => {
        previousStatus = appt.status;
        return { ...appt, status, ...(patch?.tokenId ? { tokenId: patch.tokenId } : {}), updatedAt: at };
    });
    const appt = written.get(id);
    // Throw on missing, like the referral/queue mutations: a booking that silently fails
    // to change must not read as confirmed/checked-in on screen while stored otherwise.
    if (!appt) {
        throw new DatabaseError(`Appointment ${id} was not found, so its status was not changed to ${status}`);
    }
    facilityRecordSaved('appointment', appt);
    await logAudit('APPOINTMENT', id, `STATUS → ${status}`, {
        before: { status: previousStatus },
        after: { status, ...(patch?.tokenId ? { token: patch.tokenId } : {}) },
    });
    return appt;
}

// -------------------------------------------------------------
// Queue Operations
// -------------------------------------------------------------

export async function getQueueEntries(facilityId?: string): Promise<QueueEntry[]> {
    const entries = await readAll('queue');
    if (!facilityId) return entries;
    return entries.filter(q => q.facilityId === facilityId);
}

export async function getQueueEntry(id: string): Promise<QueueEntry | undefined> {
    return readOne('queue', id);
}

/** Persist one OPD queue token. */
export async function saveQueueEntry(entry: QueueEntry): Promise<void> {
    await writeOne('queue', entry);
    facilityRecordSaved('queue', entry);
}

/**
 * Change a queue token's state — called, completed, or cancelled.
 *
 * Stamps `calledAt` on transition to CALLED. Wait times elsewhere in the app are
 * computed from that timestamp rather than from a stored estimate, which is why it
 * must be written here and not derived later.
 */
export async function updateQueueStatus(
    id: string,
    status: QueueEntry['status'],
    doctor?: string
): Promise<QueueEntry> {
    let previousStatus: QueueEntry['status'] | undefined;
    const at = new Date().toISOString();
    const written = await updateRows('queue', [id], current => {
        previousStatus = current.status;
        return {
            ...current,
            status,
            ...(doctor ? { consultingDoctor: doctor } : {}),
            ...(status === 'IN_CONSULTATION' ? { calledAt: at } : {}),
            ...(status === 'COMPLETED' ? { completedAt: at } : {}),
            updatedAt: changeStamp(),
        };
    });
    const q = written.get(id);
    // Throw rather than return quietly: a token silently failing to move means the board and
    // the stored queue disagree about who has been seen.
    if (!q) {
        throw new DatabaseError(`Queue entry ${id} was not found, so its status was not changed to ${status}`);
    }
    facilityRecordSaved('queue', q);
    // Token number only, never the patient's name: the audit store is a separate,
    // DHO-readable surface, and entityId already resolves to the queue record that
    // holds the identity. Copying PII across widens exposure for no added traceability.
    await logAudit('QUEUE', id, `STATUS → ${status}`, {
        before: { status: previousStatus },
        after: { status, token: q.tokenNumber },
    });
    return q;
}

// -------------------------------------------------------------
// Medicine & Diagnostics Operations
// -------------------------------------------------------------

export async function getAllMedicines(): Promise<MedicineStockItem[]> {
    const db = await getDB();
    const meds = await db.getAll('medicineStock');
    return meds;
}

export async function getMedicine(id: string): Promise<MedicineStockItem | undefined> {
    const db = await getDB();
    return db.get('medicineStock', id);
}

/**
 * Upsert a medicine stock line, auditing the quantity change.
 *
 * Reads the existing row first so the audit entry can record the before/after
 * balance rather than only the new value.
 */
export async function saveMedicine(medicine: MedicineStockItem): Promise<void> {
    const db = await getDB();
    const existing = await db.get('medicineStock', medicine.id);
    await db.put('medicineStock', medicine);
    facilityRecordSaved('stock', medicine);
    await logAudit('MEDICINE', medicine.id, existing ? 'STOCK_UPDATE' : 'STOCK_CREATE', {
        ...(existing ? { before: { stock: existing.currentStock, status: existing.status } } : {}),
        after: { name: medicine.name, stock: medicine.currentStock, status: medicine.status },
    });
}

/** Every diagnostic order on this device. */
export async function getAllDiagnostics(): Promise<DiagnosticOrder[]> {
    return readAll('diagnostics');
}

/** Persist a diagnostic order or its result. */
export async function saveDiagnostic(diagnostic: DiagnosticOrder): Promise<void> {
    await writeOne('diagnostics', diagnostic);
    facilityRecordSaved('diagnostic', diagnostic);
}

// -------------------------------------------------------------
// Facilities
// -------------------------------------------------------------

/**
 * The directory in its own order, district hospital down to Sub-Centre. The
 * store returns rows by id, which would reshuffle a list already on screen.
 */
export async function getAllFacilities(): Promise<Facility[]> {
    const db = await getDB();
    const facs = await db.getAll('facilities');
    if (facs.length === 0) return FACILITY_NETWORK;
    const place = new Map(FACILITY_NETWORK.map((f, i) => [f.id, i]));
    const placeOf = (f: Facility) => place.get(f.id) ?? FACILITY_NETWORK.length;
    return facs.sort((a, b) => placeOf(a) - placeOf(b));
}

/**
 * This device's copy of a facility entry the Super Admin changed here and the
 * relay accepted (stores/facilityStore.ts) — audited here, because this
 * device's user made the change. Entries changed elsewhere arrive through
 * storeFromMesh and are not.
 */
export async function saveFacility(facility: Facility): Promise<void> {
    const db = await getDB();
    const existing = await db.get('facilities', facility.id);
    await db.put('facilities', facility);
    await logAudit('FACILITY', facility.id, existing ? 'UPDATE' : 'CREATE', {
        ...(existing ? { before: { name: existing.name, contact: existing.contact, online: existing.isOnline, retired: Boolean(existing.retired) } } : {}),
        after: { name: facility.name, contact: facility.contact, online: facility.isOnline, retired: Boolean(facility.retired) },
    });
}

// -------------------------------------------------------------
// Sync Queue & Reset
// -------------------------------------------------------------

export async function addToSyncQueue(item: SyncQueueItem): Promise<void> {
    // A later change to a record still waiting replaces the queued one, but the
    // record has been on this device only since the first: keep that time, or
    // editing a never-sent record would hide how long it has waited.
    const db = await getDB();
    const before = await db.get('syncQueue', item.id);
    const since = [before?.waitingSince, before?.createdAt, item.waitingSince, item.createdAt]
        .map(t => (t === undefined ? NaN : new Date(t).getTime()))
        .filter(Number.isFinite);
    const waitingSince = since.length > 0 ? new Date(Math.min(...since)).toISOString() : undefined;
    await writeOne('syncQueue', { ...item, ...(waitingSince ? { waitingSince } : {}) });
}

/**
 * What the outbox holds, from the fields kept readable beside each sealed
 * row: counts and times only, so the device check-in and the unsent warning
 * work while this device's records are locked.
 */
export async function syncQueueOverview(): Promise<{ pending: number; blocked: number; unreadable: number; oldestWaitingAt: string | null }> {
    const db = await getDB();
    const rows = (await db.getAll('syncQueue')) as Array<Partial<SyncQueueItem> & { unreadable?: boolean }>;
    let pending = 0;
    let blocked = 0;
    let unreadable = 0;
    let oldest = Infinity;
    for (const row of rows) {
        if (row.unreadable) {
            unreadable += 1;
            continue;
        }
        if (row.blocked || row.blockedReason) blocked += 1;
        else pending += 1;
        const t = new Date((row.waitingSince ?? row.createdAt) as string).getTime();
        if (Number.isFinite(t) && t < oldest) oldest = t;
    }
    return { pending, blocked, unreadable, oldestWaitingAt: Number.isFinite(oldest) ? new Date(oldest).toISOString() : null };
}

/**
 * The outbox row under `key`, as far as can be told without needing the key:
 * none, waiting, refused, or one this device cannot open (never uploaded).
 */
export async function syncQueueRowState(key: string): Promise<'none' | 'waiting' | 'refused' | 'unreadable'> {
    const db = await getDB();
    const raw = (await db.get('syncQueue', key)) as (Partial<SyncQueueItem> & { unreadable?: boolean }) | undefined;
    if (!raw) return 'none';
    if (raw.unreadable) return 'unreadable';
    if (raw.blocked || raw.blockedReason) return 'refused';
    if (!isSealedRow(raw)) return 'waiting';
    // Sealed before a refusal was kept readable beside it: open it to tell.
    try {
        return (await unseal('syncQueue', raw as Value<'syncQueue'>)).blockedReason ? 'refused' : 'waiting';
    } catch (error) {
        return error instanceof VaultLockedError ? 'waiting' : 'unreadable';
    }
}

const changeTime = (t: Date | string | undefined): number => (t === undefined ? NaN : new Date(t).getTime());

/**
 * Settle a queued upload — remove it once the cloud has it, or store its
 * retry bookkeeping — but only if it is still the change that was sent. A
 * patient edited again while the upload was on its way has a newer change
 * under the same key; removing or rewriting that one would lose the edit at
 * the district service. Resolves to whether the queue was changed.
 */
export async function settleSyncItem(sent: Pick<SyncQueueItem, 'id' | 'createdAt' | 'changeId'>, next: SyncQueueItem | null): Promise<boolean> {
    const row = next ? await seal('syncQueue', next) : null;
    const db = await getDB();
    const tx = db.transaction('syncQueue', 'readwrite');
    const now = await tx.store.get(sent.id);
    const same = now !== undefined && (now.changeId || sent.changeId
        ? now.changeId === sent.changeId
        : changeTime(now.createdAt) === changeTime(sent.createdAt));
    if (same) {
        if (row) await tx.store.put(row);
        else await tx.store.delete(sent.id);
    }
    await tx.done;
    return same;
}

/**
 * Everything still waiting to reach the cloud, oldest change first.
 *
 * Order matters: uploads are applied last-write-wins on the server, so replaying
 * them out of order could land an older edit on top of a newer one.
 */
export async function getSyncQueue(): Promise<SyncQueueItem[]> {
    const items = await readAll('syncQueue');
    return items.sort(
        (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
}

/** Drop an item once the cloud has acknowledged it (or permanently refused it). */
export async function removeFromSyncQueue(id: string): Promise<void> {
    const db = await getDB();
    await db.delete('syncQueue', id);
}

/** How many records are still waiting on connectivity. Shown to the worker. A queued change that will not open is not one of them. */
export async function getSyncQueueDepth(): Promise<number> {
    const db = await getDB();
    return waitingRows(await db.getAll('syncQueue'));
}

// ── starting a device over ───────────────────────────────────────────────────

/** Counted from raw rows: a queued change marked unreadable can never be uploaded, so it holds nothing back. */
const waitingRows = (rows: unknown[]) => rows.filter(row => !(row as { unreadable?: boolean }).unreadable).length;

/** Stores an evaluation build fills with demonstration data in the clear, cleared when a production build starts its device over. */
const DEMONSTRATION_STORES = ['medicineStock', 'facilityResources', 'maintenanceLog'] as const;

/**
 * What stops this device being started over: records waiting to upload, which
 * exist nowhere else. Counted without opening anything, so it works while the
 * records are locked.
 */
export async function startOverBlockers(): Promise<{ waiting: number }> {
    const db = await getDB();
    return { waiting: waitingRows(await db.getAll('syncQueue')) };
}

/**
 * A directory entry as a device set up for `owner` may keep it: with the PIN
 * hash of the owner and of staff posted at the owner's facility only — the
 * relay's own rule (server/relay/app.ts userFor). A hash is a short PIN to
 * guess offline, so a device started over for another facility drops the
 * old facility's.
 */
export function asKeptFor(owner: VaultUser, staff: StaffUser): StaffUser {
    if (!staff.pinHash || staff.id === owner.userId || (owner.facilityId !== null && staff.facilityId === owner.facilityId)) return staff;
    const { pinHash: _removed, ...rest } = staff;
    return { ...rest, pinHashWithheld: true };
}

export interface StartOverUser extends VaultUser {
    role: StaffRole;
}

/** Why this device cannot be started over for a user now. */
export type StartOverRefusal =
    /** Records not yet at the district service. */
    | { kind: 'waiting'; waiting: number }
    /** The device belongs to another facility: a district officer moves it. */
    | { kind: 'other-facility'; facilityId: string }
    /** A colleague posted here can still open the records. */
    | { kind: 'colleague'; names: string[] }
    /** Another tab of the app has the records open. */
    | { kind: 'open-elsewhere' };

/**
 * May `user` start this device over? Anyone may claim a device a district
 * office set up, and a district officer may start any device over (how a
 * device moves between facilities). A facility's own staff may start its
 * device over only when no active colleague posted there can still open it:
 * otherwise that colleague opens it for them. Staff of another facility may
 * not — a visitor must never be able to clear a facility's device. In every
 * case, never while anything on it has not reached the district service.
 */
export async function startOverCheck(user: StartOverUser): Promise<StartOverRefusal | null> {
    // An evaluation build's demonstration records, on a production build: none
    // of it is real, and nobody can open it here (lib/security/vault.ts).
    if (holdsDemonstrationRecords()) return null;
    const owner = vaultOwner();
    if (owner && owner.facilityId !== null && !isDistrictWide(user.role)) {
        if (owner.facilityId !== user.facilityId) return { kind: 'other-facility', facilityId: owner.facilityId };
        const users = await getUsers();
        const names = vaultSummary()
            .enrolled.filter(id => id !== user.userId)
            .map(id => users.find(u => u.id === id))
            .filter((u): u is StaffUser => Boolean(u && u.active && u.facilityId === owner.facilityId))
            .map(u => u.name);
        if (names.length > 0) return { kind: 'colleague', names };
    }
    const { waiting } = await startOverBlockers();
    if (waiting > 0) return { kind: 'waiting', waiting };
    return null;
}

/**
 * Clear this device's encrypted records and set it up again for `user`, who
 * has just proven `pin`: for a device handed to another facility, set up by a
 * district officer, or whose staff have all lost their way in. Allowed only
 * when startOverCheck allows it — checked again in the transaction that
 * clears, so a record queued a moment before stops it — and while no other
 * tab of the app holds the key, which could otherwise seal a record with the
 * old key in between (lib/security/vault.ts whileNoOtherTabHoldsTheKey).
 * Every record that was here is then at the district service, and the user's
 * own come back through Restore records and the relay's catch-up, which
 * starts from the beginning again. In a production build the PIN hashes of
 * staff the device may no longer keep (those not posted where the new user
 * is) are removed with them. A production build on a device an evaluation
 * build used (holdsDemonstrationRecords) clears its demonstration data with no
 * other condition: nothing on it is real, and nobody can open it here; the
 * lock screen asks the relay to check the PIN first. Audited.
 */
export async function startDeviceOver(user: StartOverUser, pin: string): Promise<{ ok: true } | { ok: false; refusal: StartOverRefusal }> {
    const refusal = await startOverCheck(user);
    if (refusal) return { ok: false, refusal };
    const demonstration = holdsDemonstrationRecords();
    const outcome = await whileNoOtherTabHoldsTheKey(async () => {
        const db = await getDB();
        const tx = db.transaction([...SEALED_STORES, ...DEMONSTRATION_STORES, 'users'], 'readwrite');
        const waiting = demonstration ? 0 : waitingRows(await tx.objectStore('syncQueue').getAll());
        if (waiting > 0) {
            await tx.done;
            return { ok: false as const, refusal: { kind: 'waiting' as const, waiting } };
        }
        await Promise.all(SEALED_STORES.map(store => tx.objectStore(store).clear()));
        // The evaluation build's stock, bed reports and maintenance tickets are
        // demonstration data too, kept in the clear: they go with its records.
        if (demonstration) await Promise.all(DEMONSTRATION_STORES.map(store => tx.objectStore(store).clear()));
        if (PRODUCTION) {
            const users = tx.objectStore('users');
            for (const staff of await users.getAll()) {
                const kept = asKeptFor(user, staff);
                if (kept !== staff) await users.put(kept);
            }
        }
        await tx.done;
        SEALED_STORES.forEach(store => noteUnreadable(store, []));
        forgetSyncPoints();
        await replaceVaultFor(user, pin);
        return { ok: true as const };
    });
    if (!outcome) return { ok: false, refusal: { kind: 'open-elsewhere' } };
    if (!outcome.ok) return outcome;
    await logAudit('SESSION', user.userId, 'DEVICE STARTED OVER', { after: { facilityId: user.facilityId, ...(demonstration ? { cleared: 'evaluation build demonstration data' } : {}) } });
    return { ok: true };
}

/**
 * Clear patients, referrals, their notifications and the queue in one transaction.
 *
 * Used by the demo reset. Facilities, stock and diagnostics are left intact because
 * they are reference data rather than encounter data.
 */
export async function clearAllPatients(): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['patients', 'referrals', 'queue', 'notifications'], 'readwrite');
    await tx.objectStore('patients').clear();
    await tx.objectStore('referrals').clear();
    await tx.objectStore('queue').clear();
    await tx.objectStore('notifications').clear();
    await tx.done;
}

/**
 * Restore every store to its seeded state in a single transaction.
 *
 * Wired to the mesh `data:reset` broadcast so a demo can be returned to a known
 * starting point across all connected devices at once. Where this build's
 * facility list lacks the demo facilities, the seeded state is the facility
 * list and the demo accounts only (demoRecordsFit).
 */
export async function resetToDefaultSeed(): Promise<void> {
    // Replaces everything on the device with the demonstration data — never in
    // a production build, where it would destroy real records.
    if (PRODUCTION) throw new Error('Resetting to demonstration data is not available in a production build');
    const db = await getDB();
    const demo = demoRecordsFit();
    const stores = [
        'patients', 'referrals', 'queue', 'facilities', 'medicineStock', 'diagnostics',
        'appointments', 'notifications', 'users', 'facilityResources', 'maintenanceLog',
    ] as const;
    const tx = db.transaction([...stores], 'readwrite');
    await Promise.all(stores.map(name => tx.objectStore(name).clear()));
    await Promise.all([
        ...FACILITY_NETWORK.map(f => tx.objectStore('facilities').put(f)),
        ...SEED_USERS.map(u => tx.objectStore('users').put(u)),
        ...(demo ? [
            ...seedPatients().map(p => tx.objectStore('patients').put(p)),
            ...seedReferrals().map(r => tx.objectStore('referrals').put(r)),
            ...SEED_QUEUE.map(q => tx.objectStore('queue').put(q)),
            ...SEED_MEDICINES.map(m => tx.objectStore('medicineStock').put(m)),
            ...SEED_DIAGNOSTICS.map(d => tx.objectStore('diagnostics').put(d)),
            ...SEED_APPOINTMENTS.map(x => tx.objectStore('appointments').put(x)),
            ...seedNotifications().map(n => tx.objectStore('notifications').put(n)),
            ...SEED_RESOURCES.map(r => tx.objectStore('facilityResources').put(r)),
            ...SEED_MAINTENANCE.map(m => tx.objectStore('maintenanceLog').put(m)),
        ] : []),
    ]);
    await tx.done;
    // The seed is written in the clear inside the transaction (fictional data);
    // sealed straight after when this device's vault is open.
    await sealPlaintextRows();
}

// ── inspection ───────────────────────────────────────────────────────────────

/** One object store as the Data verification screen shows it. */
export interface StoreSnapshot {
    /** The object store's name, exactly as IndexedDB holds it. */
    name: string;
    /** Every row in the store, not just the ones returned below. */
    count: number;
    /** The newest rows, capped. Untyped on purpose — see inspectStores. */
    rows: unknown[];
    /** True when `count` exceeds what `rows` carries. */
    truncated: boolean;
    /** How many of `rows` are stored encrypted (shown here decrypted). */
    sealed: number;
}

/**
 * Read every object store in this device's database.
 *
 * For the Data verification screen, whose claim is "this is what is on the device,
 * right now, with no network". Two deliberate choices:
 *
 *   - The store list comes from `db.objectStoreNames`, never from a hardcoded
 *     array. A store added to the schema later then appears here on its own; a
 *     hardcoded list would leave it invisible, and an inspector that silently
 *     omits data is worse than no inspector at all.
 *   - Rows come back as `unknown[]`. Nine stores hold nine unrelated shapes, and
 *     the screen renders them generically. Pretending to a single row type here
 *     would only push a cast somewhere less visible.
 *
 * Unlike getAllPatients this never substitutes seed data for an empty store: an
 * empty store is a fact the inspector has to be able to report.
 */
export async function inspectStores(limitPerStore = 25): Promise<StoreSnapshot[]> {
    const db = await getDB();
    const names = Array.from(db.objectStoreNames) as Array<keyof NalamMeshDB>;

    const snapshots = await Promise.all(
        names.map(async (name) => {
            const count = await db.count(name);
            const stored = await db.getAll(name, undefined, limitPerStore);
            // Shown as the records they are; `sealed` says how they are kept.
            const rows = isSealedStore(name) ? await Promise.all(stored.map(row => unseal(name, row))) : stored;
            return {
                name: String(name),
                count,
                rows: rows as unknown[],
                truncated: count > rows.length,
                sealed: stored.filter(isSealedRow).length,
            };
        })
    );

    return snapshots.sort((a, b) => a.name.localeCompare(b.name));
}
