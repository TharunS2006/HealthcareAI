/**
 * Facility & Inventory State Store
 * Manages Maharashtra facilities, essential medicine stock, and diagnostic orders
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
} from '@/lib/db';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';
import { applyMovement, type StockMovementKind } from '@/lib/stock/movement';
import { queueStockLine } from '@/lib/sync/outbox';
import { VaultLockedError } from '@/lib/security/vault';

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
    /** Super Admin edits to the facility directory. Throws on a failed write. */
    saveFacility: (facility: Facility) => Promise<void>;
    updateDiagnosticResult: (id: string, result: string, isAbnormal: boolean) => Promise<void>;
    /** Save a new lab order. Throws on a failed write, so the screen never claims an unsaved order. */
    addDiagnosticOrder: (order: DiagnosticOrder) => Promise<void>;
    /** Move an order along the sample pipeline: ordered → sample collected → at the lab. */
    setDiagnosticStatus: (id: string, status: 'SAMPLE_COLLECTED' | 'IN_PROGRESS' | 'CANCELLED') => Promise<void>;
}

export const useFacilityStore = create<FacilityStore>((set, get) => ({
    facilities: [],
    medicines: [],
    diagnostics: [],
    selectedFacilityId: 'phc-bhamragad',
    isLoading: false,

    setSelectedFacilityId: (id) => set({ selectedFacilityId: id }),

    saveFacility: async (facility) => {
        await persistFacility(facility);
        set(state => ({
            facilities: state.facilities.some(f => f.id === facility.id)
                ? state.facilities.map(f => (f.id === facility.id ? facility : f))
                : [...state.facilities, facility],
        }));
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
        const item: MedicineStockItem = { ...result.item, updatedAt: new Date().toISOString() };
        // Written before it is shown: a balance on screen that was never saved
        // is a count the next person will trust and should not.
        try {
            await saveMedicine(item);
        } catch (error) {
            console.error('Failed to save stock movement:', error);
            return sayNow('Change not saved on this device. Stock unchanged.', 'बदलाव इस डिवाइस पर सहेजा नहीं गया। स्टॉक में कोई बदलाव नहीं।', 'बदल या उपकरणावर जतन झाला नाही. साठ्यात बदल नाही.');
        }
        void queueStockLine(item);
        set(state => ({ medicines: state.medicines.map(m => (m.id === id ? item : m)) }));
        toast.success(sayNow(`${kind === 'RECEIVED' ? 'Received' : 'Issued'}: ${med.name}, ${quantity} ${med.unit}. Stock in hand: ${item.currentStock}.`, `${kind === 'RECEIVED' ? 'प्राप्त' : 'वितरित'}: ${med.name}, ${quantity} ${med.unit}। उपलब्ध स्टॉक: ${item.currentStock}।`, `${kind === 'RECEIVED' ? 'प्राप्त' : 'वितरित'}: ${med.name}, ${quantity} ${med.unit}. शिल्लक साठा: ${item.currentStock}.`));
        return null;
    },

    addDiagnosticOrder: async (order) => {
        await saveDiagnostic(order);
        set(state => ({ diagnostics: [order, ...state.diagnostics.filter(d => d.id !== order.id)] }));
    },

    setDiagnosticStatus: async (id, status) => {
        const diag = get().diagnostics.find(d => d.id === id);
        if (!diag) return;
        const updated: DiagnosticOrder = { ...diag, status };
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
            completedAt: new Date().toISOString()
        };

        await saveDiagnostic(updated);
        set(state => ({
            diagnostics: state.diagnostics.map(d => d.id === id ? updated : d)
        }));
        toast.success(sayNow(`Result saved: ${diag.patientName}`, `परिणाम सहेजा गया: ${diag.patientName}`, `निकाल जतन झाला: ${diag.patientName}`));
    }
}));
