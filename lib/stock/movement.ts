/**
 * Medicine stock: what was received, what was issued, and what to reorder.
 *
 * The stock screen used to change balances with no quantity anyone had
 * counted: "+ Restock" added a fixed 50, "Auto-Restock All" set every empty
 * line to 100, and "Emergency Supply Request" announced a requisition "sent to
 * the District Warehouse" when nothing was sent anywhere. A stock register is
 * only worth reading if every change in it is something a pharmacist counted,
 * so the balance now moves only by a quantity entered as received (with the
 * challan or batch it came under) or issued — never below zero — and the
 * reorder list is something to hand to the district drug store, not a claim
 * that it was handed over. scripts/verify-stock.mts checks this module.
 */

import { sayNow } from '@/lib/hooks/useSay';
import type { MedicineStockItem } from '@/types/facility';

export type StockMovementKind = 'RECEIVED' | 'ISSUED';

/** Days before expiry at which a line is flagged for use-first. */
export const NEAR_EXPIRY_DAYS = 90;

/**
 * The status a line should carry. Empty first, then below the minimum (both
 * mean reorder), then expiring within NEAR_EXPIRY_DAYS (use first).
 */
export function stockStatus(
    currentStock: number,
    minimumRequiredStock: number,
    expiryDate: string | undefined,
    now: Date = new Date(),
): MedicineStockItem['status'] {
    if (currentStock <= 0) return 'OUT_OF_STOCK';
    if (currentStock < minimumRequiredStock) return 'LOW';
    return nearExpiry({ currentStock, expiryDate }, now) ? 'NEAR_EXPIRY' : 'ADEQUATE';
}

/**
 * Whether stock in hand expires within NEAR_EXPIRY_DAYS or already has. A line
 * below its minimum has to be reordered first, and can be this as well.
 */
export function nearExpiry(item: { currentStock: number; expiryDate?: string }, now: Date = new Date()): boolean {
    if (item.currentStock <= 0 || !item.expiryDate) return false;
    const days = (new Date(`${item.expiryDate}T00:00:00`).getTime() - now.getTime()) / 86_400_000;
    return Number.isFinite(days) && days <= NEAR_EXPIRY_DAYS;
}

/** What to do about a line today, the most pressing first. */
export type StockNeed = 'OUT' | 'EXPIRED' | 'LOW' | 'USE_FIRST' | 'ENOUGH';
export const STOCK_NEEDS: readonly StockNeed[] = ['OUT', 'EXPIRED', 'LOW', 'USE_FIRST', 'ENOUGH'];

/**
 * Worked out from the count and the date on the pack each time it is shown.
 * The status saved with a line is from its last movement: a batch that has
 * expired since then would still read as in stock.
 */
export function stockNeed(item: Pick<MedicineStockItem, 'currentStock' | 'minimumRequiredStock' | 'expiryDate'>, now: Date = new Date()): StockNeed {
    if (item.currentStock <= 0) return 'OUT';
    if (item.expiryDate && item.expiryDate < localDate(now)) return 'EXPIRED';
    const status = stockStatus(item.currentStock, item.minimumRequiredStock, item.expiryDate, now);
    return status === 'LOW' ? 'LOW' : status === 'NEAR_EXPIRY' ? 'USE_FIRST' : 'ENOUGH';
}

export type MovementResult =
    | { ok: true; item: MedicineStockItem }
    | { ok: false; message: string };

/** Apply a counted receipt or issue to a stock line. */
export function applyMovement(
    item: MedicineStockItem,
    kind: StockMovementKind,
    quantity: number,
    details: { batchNumber?: string; expiryDate?: string } = {},
    now: Date = new Date(),
): MovementResult {
    if (!Number.isInteger(quantity) || quantity <= 0) {
        return { ok: false, message: sayNow('Quantity must be a whole number', 'मात्रा पूर्ण संख्या में लिखें', 'प्रमाण पूर्ण संख्येत लिहा') };
    }
    if (kind === 'ISSUED' && quantity > item.currentStock) {
        return { ok: false, message: sayNow(`Stock in hand is only ${item.currentStock} ${item.unit}`, `उपलब्ध स्टॉक केवल ${item.currentStock} ${item.unit} है`, `शिल्लक साठा फक्त ${item.currentStock} ${item.unit} आहे`) };
    }
    const currentStock = kind === 'RECEIVED' ? item.currentStock + quantity : item.currentStock - quantity;
    // A receipt may come with a new batch and expiry; an issue never changes them.
    const batchNumber = kind === 'RECEIVED' && details.batchNumber?.trim() ? details.batchNumber.trim() : item.batchNumber;
    const expiryDate = kind === 'RECEIVED' && details.expiryDate?.trim() ? details.expiryDate.trim() : item.expiryDate;
    return {
        ok: true,
        item: {
            ...item,
            currentStock,
            batchNumber,
            expiryDate,
            status: stockStatus(currentStock, item.minimumRequiredStock, expiryDate, now),
            ...(kind === 'RECEIVED' ? { lastRestocked: localDate(now) } : {}),
        },
    };
}

export interface RequisitionLine {
    name: string;
    dosageForm: MedicineStockItem['dosageForm'];
    facilityId: string;
    facilityName: string;
    unit: string;
    currentStock: number;
    minimumRequiredStock: number;
    /** What it takes to reach the minimum level again — the pharmacist adjusts it. */
    quantityToMinimum: number;
}

/** Lines that are empty or below their minimum, emptiest first. */
export function requisitionLines(items: readonly MedicineStockItem[]): RequisitionLine[] {
    return items
        .filter(m => m.currentStock < m.minimumRequiredStock || m.currentStock <= 0)
        .map(m => ({
            name: m.name,
            dosageForm: m.dosageForm,
            facilityId: m.facilityId,
            facilityName: m.facilityName,
            unit: m.unit,
            currentStock: m.currentStock,
            minimumRequiredStock: m.minimumRequiredStock,
            quantityToMinimum: Math.max(0, m.minimumRequiredStock - m.currentStock),
        }))
        .sort((a, b) => a.currentStock / Math.max(1, a.minimumRequiredStock) - b.currentStock / Math.max(1, b.minimumRequiredStock));
}

/** The list as CSV, for the district drug store's indent or a print-out. */
export function requisitionCsv(lines: readonly RequisitionLine[]): string {
    const cell = (v: string | number) => {
        const s = String(v);
        // Quote every text cell; neutralise a leading formula character so a
        // spreadsheet opening this file never evaluates it.
        const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
        return typeof v === 'number' ? s : `"${safe.replace(/"/g, '""')}"`;
    };
    const header = ['Medicine', 'Form', 'Facility', 'Unit', 'In stock', 'Minimum', 'Needed to reach minimum'];
    return [header.map(cell).join(','), ...lines.map(l => [
        l.name, l.dosageForm, l.facilityName, l.unit, l.currentStock, l.minimumRequiredStock, l.quantityToMinimum,
    ].map(cell).join(','))].join('\r\n') + '\r\n';
}

function localDate(d: Date): string {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
