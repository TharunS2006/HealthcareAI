/**
 * Queue & Token Management State Store
 * Controls live queue calling, priority overrides, and waiting times
 */

import { create } from 'zustand';
import { QueueEntry } from '@/types/facility';
import { getQueueEntries, saveQueueEntry, updateQueueStatus } from '@/lib/db';
import { queueQueueEntry } from '@/lib/sync/outbox';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';

/** The token as changed now: stamped, so the district service and a restoring device keep the newest copy. */
const stamped = (entry: QueueEntry): QueueEntry => ({ ...entry, updatedAt: new Date().toISOString() });

interface QueueStore {
    queue: QueueEntry[];
    currentServing: QueueEntry | null;
    isLoading: boolean;
    selectedFacilityId: string;

    // Actions
    setSelectedFacilityId: (facilityId: string) => void;
    loadQueue: (facilityId?: string) => Promise<void>;
    addQueueEntry: (entry: QueueEntry) => Promise<void>;
    callNext: (doctorName?: string) => Promise<void>;
    prioritizeEntry: (id: string) => Promise<void>;
    /** Raise a waiting token to `priority` (a clinician rated the patient more urgent); never lowers it. Returns whether it changed. */
    raiseEntryPriority: (id: string, priority: QueueEntry['priority']) => Promise<boolean>;
    updateEntryStatus: (id: string, status: QueueEntry['status']) => Promise<void>;
}

export const useQueueStore = create<QueueStore>((set, get) => ({
    queue: [],
    currentServing: null,
    isLoading: false,
    selectedFacilityId: 'phc-bhamragad',

    setSelectedFacilityId: (facilityId: string) => {
        set({ selectedFacilityId: facilityId });
        get().loadQueue(facilityId);
    },

    loadQueue: async (facilityId?: string) => {
        set({ isLoading: true });
        try {
            const facId = facilityId || get().selectedFacilityId;
            const entries = await getQueueEntries(facId);
            const inConsult = entries.find(q => q.status === 'IN_CONSULTATION') || null;
            set({ queue: entries, currentServing: inConsult, isLoading: false });
        } catch (error) {
            console.error('Failed to load queue:', error);
            set({ isLoading: false });
        }
    },

    addQueueEntry: async (issued: QueueEntry) => {
        const entry = stamped(issued);
        set(state => ({
            queue: [...state.queue, entry],
        }));
        try {
            await saveQueueEntry(entry);
            // Also at the district service, so the day's queue outlives this device.
            void queueQueueEntry(entry);
            toast.success(sayNow(`Token ${entry.tokenNumber} issued: ${entry.patientName}`, `टोकन ${entry.tokenNumber} जारी: ${entry.patientName}`, `टोकन ${entry.tokenNumber} दिला: ${entry.patientName}`));
        } catch (error) {
            console.error('Failed to save queue entry:', error);
            throw error;
        }
    },

    // doctorName is recorded on the token as its consulting doctor — the
    // signed-in doctor, or nobody. There used to be a default name here, so
    // every token called by anyone was recorded against a doctor who never saw it.
    callNext: async (doctorName?: string) => {
        const { queue, currentServing } = get();

        // 2. Prioritize emergency/urgent waiting patients first, then lowest sequence
        const waiting = queue.filter(q => q.status === 'WAITING');
        if (waiting.length === 0) {
            set({ currentServing: null });
            toast(sayNow('No patients waiting', 'कोई मरीज़ प्रतीक्षा में नहीं', 'प्रतीक्षेत रुग्ण नाहीत'));
            return;
        }

        const sorted = [...waiting].sort((a, b) => {
            const prioWeight = { EMERGENCY: 0, URGENT: 1, SEMI_URGENT: 2, ROUTINE: 3 };
            const diff = prioWeight[a.priority] - prioWeight[b.priority];
            if (diff !== 0) return diff;
            return a.sequence - b.sequence;
        });

        const nextPatient = sorted[0];

        // Both writes land before anything is announced. Calling a token on screen that
        // did not persist means the next person to look at the board calls the same
        // patient again, or skips one who was never marked seen.
        try {
            if (currentServing) {
                void queueQueueEntry(await updateQueueStatus(currentServing.id, 'COMPLETED'));
            }
            void queueQueueEntry(await updateQueueStatus(nextPatient.id, 'IN_CONSULTATION', doctorName));
        } catch (error) {
            console.error('Failed to advance the queue:', error);
            toast.error(sayNow('Next token not called. The queue is unchanged. Try again.', 'अगला टोकन नहीं बुलाया गया। कतार में कोई बदलाव नहीं। फिर प्रयास करें।', 'पुढील टोकन बोलावला गेला नाही. रांगेत बदल नाही. पुन्हा प्रयत्न करा.'));
            return;
        }

        // The same timestamps lib/db.ts updateQueueStatus stored, so the queue's
        // wait figures (lib/queue/stats.ts) are right before the next reload too.
        const at = new Date().toISOString();
        const called = {
            ...nextPatient,
            status: 'IN_CONSULTATION' as const,
            calledAt: at,
            ...(doctorName ? { consultingDoctor: doctorName } : {}),
        };
        const updatedQueue = queue.map(q => {
            if (currentServing && q.id === currentServing.id) return { ...q, status: 'COMPLETED' as const, completedAt: at };
            if (q.id === nextPatient.id) return called;
            return q;
        });

        set({ queue: updatedQueue, currentServing: called });

        toast.success(sayNow(`Token ${nextPatient.tokenNumber} called: ${nextPatient.patientName}`, `टोकन ${nextPatient.tokenNumber} बुलाया गया: ${nextPatient.patientName}`, `टोकन ${nextPatient.tokenNumber} बोलावला: ${nextPatient.patientName}`));
    },

    prioritizeEntry: async (id: string) => {
        const previous = get().queue;
        const entry = previous.find(q => q.id === id);
        if (!entry) {
            toast.error(sayNow('Token no longer in the queue', 'टोकन अब कतार में नहीं है', 'टोकन आता रांगेत नाही'));
            return;
        }

        set(state => ({
            queue: state.queue.map(q =>
                q.id === id ? { ...q, priority: 'EMERGENCY' as const } : q
            ),
        }));

        try {
            const raised = stamped({ ...entry, priority: 'EMERGENCY' });
            await saveQueueEntry(raised);
            void queueQueueEntry(raised);
            toast.success(sayNow(`Token ${entry.tokenNumber} given priority: emergency`, `टोकन ${entry.tokenNumber} को प्राथमिकता: आपातकाल`, `टोकन ${entry.tokenNumber} ला प्राधान्य: आपत्कालीन`));
        } catch (error) {
            console.error('Failed to apply priority override:', error);
            set({ queue: previous });
            toast.error(sayNow(`Token ${entry.tokenNumber} not given priority. Try again.`, `टोकन ${entry.tokenNumber} को प्राथमिकता नहीं दी जा सकी। फिर प्रयास करें।`, `टोकन ${entry.tokenNumber} ला प्राधान्य देता आले नाही. पुन्हा प्रयत्न करा.`));
        }
    },

    raiseEntryPriority: async (id: string, priority: QueueEntry['priority']) => {
        const rank: Record<QueueEntry['priority'], number> = { ROUTINE: 0, SEMI_URGENT: 1, URGENT: 2, EMERGENCY: 3 };
        const previous = get().queue;
        const entry = previous.find(q => q.id === id);
        if (!entry || rank[priority] <= rank[entry.priority]) return false;
        set(state => ({ queue: state.queue.map(q => (q.id === id ? { ...q, priority } : q)) }));
        try {
            const raised = stamped({ ...entry, priority });
            await saveQueueEntry(raised);
            void queueQueueEntry(raised);
            return true;
        } catch (error) {
            console.error('Failed to raise queue priority:', error);
            set({ queue: previous });
            return false;
        }
    },

    updateEntryStatus: async (id: string, status: QueueEntry['status']) => {
        const previousQueue = get().queue;
        const previousServing = get().currentServing;

        const at = new Date().toISOString();
        set(state => ({
            queue: state.queue.map(q => q.id !== id ? q : {
                ...q,
                status,
                ...(status === 'COMPLETED' ? { completedAt: at } : {}),
                ...(status === 'IN_CONSULTATION' ? { calledAt: at } : {}),
            }),
            currentServing: (previousServing?.id === id && status === 'COMPLETED') ? null : previousServing
        }));

        try {
            void queueQueueEntry(await updateQueueStatus(id, status));
        } catch (error) {
            console.error('Failed to update queue entry status:', error);
            set({ queue: previousQueue, currentServing: previousServing });
            toast.error(sayNow('Token not changed. Try again.', 'टोकन बदला नहीं गया। फिर प्रयास करें।', 'टोकन बदलला नाही. पुन्हा प्रयत्न करा.'));
        }
    }
}));
