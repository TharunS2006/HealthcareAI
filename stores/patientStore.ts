/**
 * Zustand state management for longitudinal patient records
 * Optimistic UI updates, offline-first IndexedDB persistence & mesh sync */

import { create } from 'zustand';
import { Patient } from '@/types/patient';
import { savePatient, getAllPatients, getPatient, getUnsyncedPatients, resetToDefaultSeed } from '@/lib/db';
import { PRODUCTION } from '@/lib/config/mode';
import { queuePatient } from '@/lib/sync/outbox';
import { PATIENT_SYNC_KEY } from '@/lib/sync/syncPoints';
import { stampChange } from '@/lib/sync/patientVersion';
import { mergePatients } from '@/lib/sync/patientMerge';
import { clockProblem, noteServerTime } from '@/lib/sync/clock';
import { useAuthStore } from '@/stores/authStore';
import { onVaultChange, VaultLockedError } from '@/lib/security/vault';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';

interface PatientStore {
    patients: Patient[];
    unsyncedCount: number;
    isLoading: boolean;
    selectedPatient: Patient | null;

    // Actions
    setSelectedPatient: (patient: Patient | null) => void;
    addPatient: (patient: Patient) => Promise<void>;
    updatePatient: (patient: Patient) => Promise<void>;
    loadPatients: () => Promise<void>;
    updateSyncStatus: (patientId: string, synced: boolean) => Promise<void>;
    refreshUnsyncedCount: () => Promise<void>;
    resetData: () => Promise<void>;
    initSocket: () => Promise<void>;
}

/** The sign-in subscription behind patient catch-up; replaced if the socket is set up again. */
let unsubscribeSession: (() => void) | undefined;
/** The same, for this device's records opening (lib/security/vault.ts). */
let unsubscribeVault: (() => void) | undefined;

/** What storing a catch-up batch needs from the device; a parameter so scripts/verify-sync-cursors.mts can make a save fail. */
export interface CatchUpStorage {
    /** This device's copy, on screen or stored. */
    held: (id: string) => Promise<Patient | undefined>;
    save: (patient: Patient) => Promise<void>;
    /** A record combined from two copies goes out like an edit made here. */
    sendOn: (patient: Patient) => void;
    writeCursor: (userId: string, serverTime: number) => void;
}

/**
 * Merge a catch-up batch into this device. The user's cursor moves to the
 * relay's time only when every record that needed saving was saved: one that
 * failed (storage full, the records locked) is asked for again at the next
 * catch-up rather than skipped for good. An empty batch moves it, as there is
 * nothing to miss.
 */
export async function storeCatchUpBatch(
    data: { patients?: Patient[]; serverTime?: number; userId?: string } | undefined,
    storage: CatchUpStorage
): Promise<{ applied: number; failed: number; cursorMoved: boolean }> {
    const incoming = Array.isArray(data?.patients) ? data.patients : [];
    let applied = 0;
    let failed = 0;
    for (const patient of incoming) {
        try {
            // Merged, not replaced: an entry either copy has is kept (lib/sync/patientMerge.ts).
            const merged = mergePatients(await storage.held(patient.id), patient);
            if (!merged.changed) continue;
            await storage.save(merged.combined ? { ...merged.patient, isSynced: false } : merged.patient);
            if (merged.combined) storage.sendOn(merged.patient);
            applied++;
        } catch (err) {
            failed++;
            console.error('Catch-up sync: failed to persist', patient.id, err);
        }
    }
    // Filed under the user the relay says the batch was for — never under nobody.
    const { userId, serverTime } = data ?? {};
    if (failed > 0 || !userId || typeof serverTime !== 'number') return { applied, failed, cursorMoved: false };
    storage.writeCursor(userId, serverTime);
    return { applied, failed, cursorMoved: true };
}

export const usePatientStore = create<PatientStore>((set, get) => ({
    patients: [],
    unsyncedCount: 0,
    isLoading: false,
    selectedPatient: null,

    setSelectedPatient: (patient) => set({ selectedPatient: patient }),

    initSocket: async () => {
        try {
            const { getSocket } = await import('@/lib/socket');
            const socket = getSocket();

            // ---- Catch-up sync -------------------------------------------------
            // patient:sync is a live broadcast; a device that was offline when a
            // record was created never receives it. On every (re)connect and every
            // sign-in we ask the relay for everything newer than this user last saw
            // and merge it in. The relay sends only the records this user may hold.
            //
            // The cursor is per user: on a shared device one user's progress must
            // not stand for another's, and a batch is filed under the user the relay
            // says it was for — never under nobody, so a signed-out request cannot
            // move anyone's cursor past records they have not received.
            const LAST_SYNC_KEY = PATIENT_SYNC_KEY;
            const cursorKey = (userId: string) => `${LAST_SYNC_KEY}:${userId}`;
            const readLastSync = (userId: string): number => {
                try { return Number(localStorage.getItem(cursorKey(userId))) || 0; } catch { return 0; }
            };
            const writeLastSync = (userId: string, t: number): void => {
                try { localStorage.setItem(cursorKey(userId), String(t)); } catch { /* private mode */ }
            };

            const requestCatchUp = () => {
                const session = useAuthStore.getState().session;
                if (!session?.token) return;
                // Identify first, so the relay answers for this user, not for whoever
                // the socket was a moment ago.
                socket.emit('session:identify', { token: session.token });
                socket.emit('sync:request', { since: readLastSync(session.userId) });
            };

            /** A record this device combined from two copies goes out like an edit made here. */
            const sendOn = (patient: Patient) => {
                socket.emit('patient:sync', patient);
                void queuePatient(patient);
            };

            socket.off('sync:batch');
            socket.on('sync:batch', async (data: { patients: Patient[]; serverTime?: number; userId?: string }) => {
                // The relay's clock, so this device's changes are stamped on it (lib/sync/clock.ts).
                noteServerTime(data?.serverTime);
                const wrongClock = clockProblem(sayNow);
                if (wrongClock) toast.error(wrongClock, { id: 'device-clock', duration: 12000 });

                const { applied } = await storeCatchUpBatch(data, {
                    // Against the stored copy too: the screen may not have loaded it yet.
                    held: async id => get().patients.find(p => p.id === id) ?? (await getPatient(id)),
                    save: savePatient,
                    sendOn,
                    writeCursor: writeLastSync,
                });
                if (applied > 0) {
                    await get().loadPatients();
                    toast.success(sayNow(`Records received from other devices: ${applied}`, `अन्य डिवाइसों से प्राप्त रिकॉर्ड: ${applied}`, `इतर उपकरणांवरून प्राप्त नोंदी: ${applied}`));
                }
            });

            socket.off('connect', requestCatchUp);
            socket.on('connect', requestCatchUp);
            if (socket.connected) requestCatchUp();
            unsubscribeSession?.();
            unsubscribeSession = useAuthStore.subscribe((state, previous) => {
                if (state.session?.userId !== previous.session?.userId || state.session?.token !== previous.session?.token) requestCatchUp();
            });
            // What arrived while the records were locked could not be stored: ask
            // again the moment they open, and show what is there.
            unsubscribeVault?.();
            unsubscribeVault = onVaultChange(state => {
                if (state !== 'unlocked') return;
                requestCatchUp();
                void get().loadPatients();
            });

            socket.off('patient:sync');
            socket.on('patient:sync', async (patient: Patient) => {
                // Only a newer copy is kept — on screen and on disk alike, so a
                // reload cannot bring back an older copy the screen refused.
                const held = get().patients.find(p => p.id === patient.id) ?? (await getPatient(patient.id).catch(() => undefined));
                const merged = mergePatients(held, patient);
                if (!merged.changed) return;
                const kept = merged.combined ? { ...merged.patient, isSynced: false } : merged.patient;
                try {
                    await savePatient(kept);
                } catch (err) {
                    console.error('Live sync: failed to persist', patient.id, err);
                    return;
                }
                // Both copies had something the other lacked: the combined record
                // is new to everyone else, the relay and the district service included.
                if (merged.combined) sendOn(kept);
                set(state => ({ patients: [kept, ...state.patients.filter(p => p.id !== kept.id)] }));
                // No name: this pops up unasked, and the waiting-room screen may be showing.
                toast.success(sayNow('Patient record updated from another device', 'दूसरे डिवाइस से मरीज़ का रिकॉर्ड अद्यतन हुआ', 'दुसऱ्या उपकरणावरून रुग्णाची नोंद अद्ययावत झाली'));
            });

            socket.off('data:reset');
            socket.on('data:reset', () => {
                // A production device holds real records; no broadcast wipes it.
                if (PRODUCTION) return;
                resetToDefaultSeed().then(async () => {
                    get().loadPatients();
                    const { announceReset } = await import('@/lib/referrals/transport');
                    announceReset();
                    toast.success(sayNow('Demonstration data reset from another device', 'दूसरे डिवाइस से प्रदर्शन डेटा रीसेट किया गया', 'दुसऱ्या उपकरणावरून प्रात्यक्षिक माहिती रीसेट केली'));
                });
            });
        } catch (error) {
            console.error('Socket init failed:', error);
        }
    },

    resetData: async () => {
        if (PRODUCTION) {
            toast.error(sayNow('Demonstration data not available in this build', 'इस संस्करण में प्रदर्शन डेटा उपलब्ध नहीं है', 'या आवृत्तीत प्रात्यक्षिक माहिती उपलब्ध नाही'));
            return;
        }
        try {
            await resetToDefaultSeed();
            await get().loadPatients();
            const { announceReset } = await import('@/lib/referrals/transport');
            announceReset();
            try {
                const { getSocket } = await import('@/lib/socket');
                const socket = getSocket();
                socket.emit('data:reset');
            } catch (err) {
                console.warn('Socket reset emit failed:', err);
            }
            toast.success(sayNow('Demonstration data reset', 'प्रदर्शन डेटा रीसेट किया गया', 'प्रात्यक्षिक माहिती रीसेट केली'));
        } catch (error) {
            console.error('Failed to reset data:', error);
            toast.error(sayNow('Reset not completed. Reload the page and try again.', 'रीसेट पूरा नहीं हुआ। पृष्ठ फिर से लोड करके प्रयास करें।', 'रीसेट पूर्ण झाले नाही. पान पुन्हा लोड करून प्रयत्न करा.'));
        }
    },

    addPatient: async (incoming: Patient) => {
        // Also used to save an edit (a follow-up visit, say): either way this
        // is a change made here now, and other devices must see it as newer.
        const patient = stampChange(incoming);
        const previous = get().patients;
        set(state => ({
            patients: [patient, ...state.patients.filter(p => p.id !== patient.id)],
            unsyncedCount: state.unsyncedCount + 1,
        }));

        try {
            await savePatient(patient);
        } catch (error) {
            // Take the optimistic row back off the screen: a patient shown as
            // registered who is not stored would vanish on the next reload.
            console.error('Failed to save patient:', error);
            set({ patients: previous, unsyncedCount: Math.max(0, get().unsyncedCount - 1) });
            throw error;
        }
        try {
            const { getSocket } = await import('@/lib/socket');
            const socket = getSocket();
            socket.emit('patient:sync', patient);
        } catch (err) {
            console.warn('Socket emit failed:', err);
        }
        // Queue for the district cloud. The socket above only reaches devices on
        // the same mesh; this is what lets a hospital in another town open the
        // record before the patient arrives. Not awaited — it is durable and
        // uploads itself whenever connectivity returns.
        void queuePatient(patient);
    },

    loadPatients: async () => {
        set({ isLoading: true });
        try {
            const patients = await getAllPatients();
            set({ patients, isLoading: false });
            await get().refreshUnsyncedCount();
        } catch (error) {
            // Locked is no fault: the lock screen says so, and they load when the
            // records open (initSocket). A public page such as /emergency is
            // drawn, and asks for them, before that.
            if (!(error instanceof VaultLockedError)) console.error('Failed to load patients:', error);
            set({ isLoading: false });
        }
    },

    updateSyncStatus: async (patientId: string, synced: boolean) => {
        set(state => ({
            patients: state.patients.map(p =>
                p.id === patientId ? { ...p, isSynced: synced } : p
            ),
        }));

        const patient = get().patients.find(p => p.id === patientId);
        if (patient) {
            await savePatient({ ...patient, isSynced: synced });
            await get().refreshUnsyncedCount();
        }
    },

    updatePatient: async (changed: Patient) => {
        const updatedPatient = stampChange(changed);
        const previous = get().patients;
        set(state => ({
            patients: state.patients.map(p =>
                p.id === updatedPatient.id ? updatedPatient : p
            ),
        }));

        try {
            await savePatient(updatedPatient);
        } catch (error) {
            // Roll back and tell the caller — a vitals update that silently
            // fails leaves the screen showing readings the record does not hold.
            console.error('Failed to update patient:', error);
            set({ patients: previous });
            throw error;
        }
        try {
            const { getSocket } = await import('@/lib/socket');
            const socket = getSocket();
            socket.emit('patient:sync', updatedPatient);
        } catch (err) {
            console.warn('Socket emit update failed:', err);
        }
        void queuePatient(updatedPatient);
    },

    refreshUnsyncedCount: async () => {
        try {
            const unsynced = await getUnsyncedPatients();
            set({ unsyncedCount: unsynced.length });
        } catch {
            set({ unsyncedCount: 0 });
        }
    },
}));
