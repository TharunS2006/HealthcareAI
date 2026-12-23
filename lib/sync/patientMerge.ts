/**
 * Two copies of one patient record, made into one.
 *
 * Sync used to keep whichever whole record was stamped later. Two facilities
 * editing the same patient while out of touch — a PHC recording a clinician's
 * triage, a sub-centre marking a follow-up visit — then lost one of the two
 * edits without anyone being told.
 *
 * Now:
 *   - the lists that only ever grow (visits, clinicians' triage reviews,
 *     high-risk flags) are combined: an entry either side has is kept;
 *   - everything else (name, vitals, consent, the active referral…) is taken
 *     from the later copy, as before — two edits to the same field still
 *     resolve to the later one;
 *   - urgency is never lowered by a merge: a clinician's review that arrives
 *     from the other copy raises the record to their acuity, as recording it
 *     here would have (lib/pilot/triageReview.ts).
 *
 * The result of combining is the same whichever device does it (ties are
 * broken by content, lists are ordered by time), and it is stamped one
 * millisecond after the later copy, so every holder of either copy takes it.
 * The relay does the same merge (server/relay/app.ts).
 */

import { patientVersion } from './patientVersion';

type Stamp = Date | string;
/** The parts of a patient record the merge reads; the rest is carried from the later copy. */
export interface Mergeable {
    id: string;
    timestamp: Stamp;
    updatedAt?: string;
    triageStatus?: string;
    triagePriority?: string;
    visits?: Array<{ visitId: string; date: Stamp }>;
    triageReviews?: Array<{ at: string; reviewerId: string; clinician: string }>;
    highRiskFlags?: Array<{ type: string; identifiedDate: Stamp }>;
    isSynced?: boolean;
}

const RANK: Record<string, number> = { GREEN: 0, YELLOW: 1, RED: 2 };
const PRIORITY: Record<string, string> = { RED: 'EMERGENCY', YELLOW: 'URGENT', GREEN: 'ROUTINE' };
const iso = (value: Stamp | undefined): string => {
    const t = new Date(value ?? '').getTime();
    return Number.isFinite(t) ? new Date(t).toISOString() : String(value ?? '');
};

/** One list from two: the later copy's entries, plus the other copy's that it lacks, in time order. */
function union<T>(later: T[] | undefined, other: T[] | undefined, key: (item: T) => string, when: (item: T) => string): { list: T[] | undefined; added: T[] } {
    const have = new Set((later ?? []).map(key));
    const added = (other ?? []).filter(item => !have.has(key(item)));
    if (added.length === 0) return { list: later, added };
    const list = [...(later ?? []), ...added].sort((a, b) => when(a).localeCompare(when(b)) || key(a).localeCompare(key(b)));
    return { list, added };
}

export interface Merged<T> {
    patient: T;
    /** True when each copy had something the other lacked: `patient` is a new version, to be saved and sent on. */
    combined: boolean;
    /** True when `patient` is not the `held` copy unchanged — the holder should store it. */
    changed: boolean;
}

/**
 * `held` is the copy already here; `incoming` the one that arrived.
 * Not combined and not changed: the incoming copy is old news.
 */
export function mergePatients<T extends Mergeable>(held: T | undefined, incoming: T): Merged<T> {
    if (!held) return { patient: incoming, combined: false, changed: true };
    const vHeld = patientVersion(held);
    const vIncoming = patientVersion(incoming);
    // The same instant with different contents: pick by content, so both devices pick the same one.
    const incomingLater = vIncoming > vHeld || (vIncoming === vHeld && JSON.stringify(incoming) > JSON.stringify(held) && !sameIgnoringLocal(held, incoming));
    const later = incomingLater ? incoming : held;
    const other = incomingLater ? held : incoming;

    const visits = union(later.visits, other.visits, v => v.visitId, v => iso(v.date));
    const reviews = union(later.triageReviews, other.triageReviews, r => `${r.at}|${r.reviewerId}|${r.clinician}`, r => iso(r.at));
    const flags = union(later.highRiskFlags, other.highRiskFlags, f => `${f.type}|${iso(f.identifiedDate)}`, f => iso(f.identifiedDate));

    if (visits.added.length + reviews.added.length + flags.added.length === 0) {
        return { patient: later, combined: false, changed: incomingLater };
    }

    const patient: T = { ...later, updatedAt: new Date(Math.max(vHeld, vIncoming) + 1).toISOString() };
    if (visits.list) patient.visits = visits.list as T['visits'];
    if (reviews.list) patient.triageReviews = reviews.list as T['triageReviews'];
    if (flags.list) patient.highRiskFlags = flags.list as T['highRiskFlags'];
    // Raise only: a clinician's acuity the later copy never saw.
    const highest = reviews.added.reduce((top, r) => ((RANK[r.clinician] ?? -1) > (RANK[top] ?? -1) ? r.clinician : top), later.triageStatus ?? '');
    if (highest && highest !== later.triageStatus && (RANK[highest] ?? -1) > (RANK[later.triageStatus ?? ''] ?? -1)) {
        patient.triageStatus = highest as T['triageStatus'];
        patient.triagePriority = PRIORITY[highest] as T['triagePriority'];
    }
    return { patient, combined: true, changed: true };
}

/** `isSynced` is each device's own bookkeeping, not part of the record. */
function sameIgnoringLocal(a: Mergeable, b: Mergeable): boolean {
    return JSON.stringify({ ...a, isSynced: undefined }) === JSON.stringify({ ...b, isSynced: undefined });
}
