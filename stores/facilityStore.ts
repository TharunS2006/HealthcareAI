/**
 * Facility & Inventory State Store
 * Manages Maharashtra facilities, essential medicine stock, and diagnostic orders
 *
 * The facility directory is the relay's, like the staff directory
 * (stores/directoryStore.ts): a Super Admin's change goes to the relay first
 * and is applied here only once the relay has accepted it, so a facility
 * added, renamed or retired on one phone is never shown as done while every
 * other device routes referrals on the old list. Screens read the list through
 * lib/facilities/directory.ts.
 */

import { create } from 'zustand';
import { Facility, MedicineStockItem, DiagnosticOrder } from '@/types/facility';
import {
    getAllFacilities,
    getAllMedicines,
    getAllDiagnostics,
    saveMedicine,
    saveDiagnostic,
    saveFacility as persistFacility,
    storeFromMesh,
} from '@/lib/db';
import { directoryNotTaken, publishFacility as toRelay, type DirectoryWrite, type WireActor } from '@/lib/referrals/transport';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';
import { applyMovement, type StockMovementKind } from '@/lib/stock/movement';
import { VaultLockedError } from '@/lib/security/vault';
import { changeStamp } from '@/lib/sync/clock';
import { firstFacilityId } from '@/lib/data/facilities';

interface FacilityStore {
    facilities: Facility[];
    medicines: MedicineStockItem[];
    diagnostics: DiagnosticOrder[];
    selectedFacilityId: string;
    isLoading: boolean;

    // Actions
    loadAll: () => Promise<void>;
    setSelectedFacilityId: (id: string) => void;
    /**
     * Record a counted receipt or issue. Resolves to an error message when the
     * movement is refused (no quantity, or more issued than held), else null.
     */
    recordStockMovement: (
        id: string,
        kind: StockMovementKind,
        quantity: number,
        details?: { batchNumber?: string; expiryDate?: string },
    ) => Promise<string | null>;
    /**
     * Super Admin: add (`create`) or change a facility — on the relay first, then
     * here with the relay's stamp. Never throws; nothing changes here unless the
     * relay accepted it.
     */
    publishFacility: (facility: Facility, create: boolean, actor: WireActor) => Promise<DirectoryWrite>;
    /** This device's copy of an entry the relay accepted from this device. Throws on a failed write. */
    saveFacility: (facility: Facility) => Promise<void>;
    /** An entry from the network (catch-up, another device, another tab). False when it could not be stored here. */
    ingest: (facility: Facility) => Promise<boolean>;
    updateDiagnosticResult: (id: string, result: string, isAbnormal: boolean) => Promise<void>;
    /** Save a new lab order. Throws on a failed write, so the screen never claims an unsaved order. */
    addDiagnosticOrder: (order: DiagnosticOrder) => Promise<void>;
    /** Move an order along the sample pipeline: ordered → sample collected → at the lab. */
    setDiagnosticStatus: (id: string, status: 'SAMPLE_COLLECTED' | 'IN_PROGRESS' | 'CANCELLED') => Promise<void>;
}

/** Keep an entry where it was in the list; a new one goes last. */
const byNetworkOrder = (before: Facility[]) => {
    const at = new Map(before.map((f, i) => [f.id, i] as const));
    return (a: Facility, b: Facility) => (at.get(a.id) ?? before.length) - (at.get(b.id) ?? before.length);
};

export const useFacilityStore = create<FacilityStore>((set, get) => ({
    facilities: [],
    medicines: [],
    diagnostics: [],
    // This build's first PHC, not a demo id another district's list lacks.
    selectedFacilityId: firstFacilityId('PHC'),
    isLoading: false,

    setSelectedFacilityId: (id) => set({ selectedFacilityId: id }),

    saveFacility: async (facility) => {
        await persistFacility(facility);
        // The whole list read back: patching a list that had not loaded yet
        // would leave every screen routing against this one facility.
        set({ facilities: await getAllFacilities() });
    },

    publishFacility: async (facility, create, actor) => {
        // A session signed in offline has no token, so the relay is never asked.
        if (!actor.token) return { ok: false, kind: 'NEEDS_SIGN_IN' };
        const sent = await toRelay(facility, create, actor);
        const notTaken = directoryNotTaken(sent.outcome, actor);
        if (notTaken) return notTaken;
        try {
            await get().saveFacility(sent.facility);
        } catch (error) {
            console.error('The relay accepted a facility change this device could not store:', error);
            return { ok: true, storedHere: false };
        }
        return { ok: true, storedHere: true };
    },

    ingest: async (incoming) => {
        const onScreen = get().facilities;
        // Before the list has loaded, compare with the device's copy instead: every
        // catch-up carries the whole list, and an unchanged entry is not rewritten.
        const held = onScreen.find(f => f.id === incoming.id)
            ?? (onScreen.length ? undefined : (await getAllFacilities().catch(() => [] as Facility[])).find(f => f.id === incoming.id));
        if (held && JSON.stringify(held) === JSON.stringify(incoming)) return true;
        try {
            await storeFromMesh('facilities', incoming);
        } catch (error) {
            console.error('Failed to store a facility change from the mesh:', error);
            return false;
        }
        // Merged into the list on screen. With none yet, the whole list is read
        // back — a list of this one facility would route every referral against it.
        const all = get().facilities.length ? null : await getAllFacilities();
        set(state => ({
            facilities: state.facilities.length
                ? [...state.facilities.filter(f => f.id !== incoming.id), incoming].sort(byNetworkOrder(state.facilities))
                : all ?? [incoming],
        }));
        return true;
    },

    loadAll: async () => {
        set({ isLoading: true });
        try {
            const [facs, meds, diags] = await Promise.all([
                getAllFacilities(),
                getAllMedicines(),
                // Lab orders name patients and are sealed: while this device's
                // records are locked, the facility list and stock still load
                // (the public pages read them), and the orders come with the PIN.
                getAllDiagnostics().catch((error: unknown) => {
                    if (error instanceof VaultLockedError) return get().diagnostics;
                    throw error;
                }),
            ]);
            set({
                facilities: facs,
                medicines: meds,
                diagnostics: diags,
                isLoading: false
            });
        } catch (error) {
            console.error('Failed to load facility data:', error);
            set({ isLoading: false });
        }
    },

    recordStockMovement: async (id, kind, quantity, details) => {
        const med = get().medicines.find(m => m.id === id);
        if (!med) return sayNow('Medicine not found on this device. Reload the page.', 'यह दवा इस डिवाइस पर नहीं मिली। पृष्ठ फिर से लोड करें।', 'हे औषध या उपकरणावर आढळले नाही. पान पुन्हा लोड करा.');
        const result = applyMovement(med, kind, quantity, details);
        if (!result.ok) return result.message;
        // Stamped, so the district service and a restoring device keep the newest count.
        const item: MedicineStockItem = { ...result.item, updatedAt: changeStamp() };
        // Written before it is shown: a balance on screen that was never saved
        // is a count the next person will trust and should not.
        try {
            await saveMedicine(item);
        } catch (error) {
            console.error('Failed to save stock movement:', error);
            return sayNow('Change not saved on this device. Stock unchanged.', 'बदलाव इस डिवाइस पर सहेजा नहीं गया। स्टॉक में कोई बदलाव नहीं।', 'बदल या उपकरणावर जतन झाला नाही. साठ्यात बदल नाही.');
        }
        set(state => ({ medicines: state.medicines.map(m => (m.id === id ? item : m)) }));
        toast.success(sayNow(`${kind === 'RECEIVED' ? 'Received' : 'Issued'}: ${med.name}, ${quantity} ${med.unit}. Stock in hand: ${item.currentStock}.`, `${kind === 'RECEIVED' ? 'प्राप्त' : 'वितरित'}: ${med.name}, ${quantity} ${med.unit}। उपलब्ध स्टॉक: ${item.currentStock}।`, `${kind === 'RECEIVED' ? 'प्राप्त' : 'वितरित'}: ${med.name}, ${quantity} ${med.unit}. शिल्लक साठा: ${item.currentStock}.`));
        return null;
    },

    addDiagnosticOrder: async (placed) => {
        const order: DiagnosticOrder = { ...placed, updatedAt: changeStamp() };
        await saveDiagnostic(order);
        set(state => ({ diagnostics: [order, ...state.diagnostics.filter(d => d.id !== order.id)] }));
    },

    setDiagnosticStatus: async (id, status) => {
        const diag = get().diagnostics.find(d => d.id === id);
        if (!diag) return;
        const updated: DiagnosticOrder = { ...diag, status, updatedAt: changeStamp() };
        await saveDiagnostic(updated);
        set(state => ({ diagnostics: state.diagnostics.map(d => (d.id === id ? updated : d)) }));
    },

    updateDiagnosticResult: async (id: string, result: string, isAbnormal: boolean) => {
        const diag = get().diagnostics.find(d => d.id === id);
        if (!diag) return;

        const updated: DiagnosticOrder = {
            ...diag,
            status: 'COMPLETED',
            resultSummary: result,
            isAbnormal,
            completedAt: new Date().toISOString(),
            updatedAt: changeStamp(),
        };

        await saveDiagnostic(updated);
        set(state => ({
            diagnostics: state.diagnostics.map(d => d.id === id ? updated : d)
        }));
        toast.success(sayNow(`Result saved: ${diag.patientName}`, `परिणाम सहेजा गया: ${diag.patientName}`, `निकाल जतन झाला: ${diag.patientName}`));
    }
}));
