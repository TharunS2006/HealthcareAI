/**
 * The referral lifecycle — the only place a referral changes state.
 *
 *   CREATED → SENT → DELIVERED → ACKNOWLEDGED → ACCEPTED / REJECTED
 *           → PATIENT_ARRIVED → ADMITTED → DISCHARGED
 *
 * Every screen, the IndexedDB service, the escalation clock and the mesh relay
 * go through these functions, so "can a Medical Officer accept a referral that
 * was never opened?" has one answer, checked in one place, and pinned by
 * scripts/verify-referral-flow.mts.
 *
 * Each function is pure: it takes a referral and returns a new one plus the
 * timeline event that explains the change, or a refusal naming why. Nothing
 * here touches storage, the network or the clock — the caller passes `at` —
 * which is what lets the relay run the same rules on events from other
 * devices, and lets the verify script replay a whole referral in memory.
 *
 * Imports are relative and type-only outside lib/, because server/mesh-server.ts
 * loads this file directly.
 */

import { can, isDistrictWide, type Permission, type StaffRole } from '../auth/permissions';
import type { StaffUser } from '../auth/users';
import type { FacilityType, ReferralRecord, TriagePriority, Vitals } from '../../types/patient';
import type {
    NotificationRecord,
    NotificationType,
    ReferralAction,
    ReferralActor,
    ReferralComment,
    ReferralEvent,
    ReferralReport,
    ReferralStatus,
    RejectReasonCode,
    ReportCode,
    ReportSource,
} from '../../types/referral';
import { REFERRAL_STATUSES, REJECT_REASON_LABELS } from '../../types/referral';
import type { WardType } from '../../types/resources';
import { WARD_LABELS } from '../../types/resources';
import { requirementsFor } from '../capacity/requirements';
import { REFERRALS_ONLY } from '../config/scope';
import { shortFacilityName as short } from '../utils/shortFacilityName';
import { clockTime } from '../utils/time';
import { remapRetiredFacilityIds } from '../data/facilityIds';
import { REFERRAL_TIMING } from './config';

// ── labels ───────────────────────────────────────────────────────────────────

export const STATUS_LABELS: Record<ReferralStatus, string> = {
    CREATED: 'Not sent yet',
    SENT: 'Sent',
    DELIVERED: 'Seen',
    ACKNOWLEDGED: 'Acknowledged',
    ACCEPTED: 'Accepted',
    REJECTED: 'Rejected',
    PATIENT_ARRIVED: 'Patient arrived',
    ADMITTED: 'Admitted',
    DISCHARGED: 'Discharged',
};

export const ACTION_LABELS: Record<ReferralAction, string> = {
    CREATE: 'Referral made',
    SEND: 'Sent',
    OPEN: 'Opened by receiving facility',
    ACKNOWLEDGE: 'Acknowledged',
    ACCEPT: 'Accepted',
    REJECT: 'Rejected',
    REROUTE: 'Re-routed',
    DISPATCH: 'Patient dispatched',
    RESERVE_BED: 'Bed reserved',
    MARK_ARRIVED: 'Patient arrived',
    ADMIT: 'Admitted',
    DISCHARGE: 'Discharged',
    ESCALATE_ONWARD: 'Escalated onward',
    TREATMENT_NOTE: 'Treatment note',
    REPORT: 'Outcome recorded',
    EMERGENCY_ESCALATION: 'Escalated, no acknowledgement',
    RESERVATION_EXPIRED: 'Bed reservation expired',
};

export const REPORT_LABELS: Record<ReportCode, string> = {
    WILL_TAKE: 'Will take the patient',
    CANNOT_TAKE: 'Cannot take the patient',
    ARRIVED: 'Patient arrived',
    ADMITTED: 'Admitted',
    TREATED: 'Treated and sent home',
    ELSEWHERE: 'Went to another hospital',
    NOT_GONE: 'Did not go',
    DIED: 'Died',
};

const REPORT_SOURCE_LABELS: Record<ReportSource, string> = {
    HOSPITAL_PHONE: 'phoned the facility',
    FAMILY: 'told by the patient or family',
    RETURNED_SLIP: 'from the returned slip',
    VISIT: 'found on a visit',
    SLIP_REPLY: 'answered from the slip',
};

const PRIORITY_NAME: Record<TriagePriority, string> = {
    EMERGENCY: 'Emergency',
    URGENT: 'Urgent',
    SEMI_URGENT: 'Semi-urgent',
    ROUTINE: 'Routine',
};

/** The four board columns the statuses fall into. */
export type ReferralPhase = 'AWAITING' | 'ACCEPTED' | 'AT_FACILITY' | 'CLOSED';

export function phaseOf(status: ReferralStatus): ReferralPhase {
    switch (status) {
        case 'CREATED':
        case 'SENT':
        case 'DELIVERED':
        case 'ACKNOWLEDGED':
            return 'AWAITING';
        case 'ACCEPTED':
            return 'ACCEPTED';
        case 'PATIENT_ARRIVED':
        case 'ADMITTED':
            return 'AT_FACILITY';
        default:
            return 'CLOSED';
    }
}

/** Still in motion — not yet admitted, discharged or rejected. */
export function isOpenReferral(status: ReferralStatus): boolean {
    return phaseOf(status) === 'AWAITING' || status === 'ACCEPTED';
}

/** What is known of the patient without the receiving facility's own record: the latest report about the facility they are referred to now. */
export function reportOf(ref: ReferralRecord): { report: ReferralReport; event: ReferralEvent } | null {
    // Back at a facility that declined before: only what was said since counts.
    const back = ref.routeHistory?.some(h => h.facilityId === ref.toFacilityId) ? lastEvent(ref, 'REROUTE') : undefined;
    const since = back ? Date.parse(back.at) : -Infinity;
    let latest: ReferralEvent | null = null;
    for (const e of ref.timeline) {
        if (e.action !== 'REPORT' || e.report?.about !== ref.toFacilityId || Date.parse(e.at) < since) continue;
        if (!latest || Date.parse(e.at) >= Date.parse(latest.at)) latest = e;
    }
    return latest ? { report: latest.report!, event: latest } : null;
}

/** A referral's status, or ENDED: the patient went elsewhere, never went, or died before the facility recorded them. */
export type ReferralStanding = ReferralStatus | 'ENDED';

/**
 * Where the referral stands as far as anyone knows: the facility's own record
 * or, where it keeps none, what the sender was told. Every list and count goes
 * by this; the rules below go by the status. The district service has its own
 * copy (backend/app/district.py).
 */
export function standingOf(ref: ReferralRecord): ReferralStanding {
    const phase = phaseOf(ref.status);
    if (phase === 'AT_FACILITY' || ref.status === 'DISCHARGED') return ref.status;
    switch (reportOf(ref)?.report.code) {
        case 'ARRIVED': return 'PATIENT_ARRIVED';
        case 'ADMITTED': return 'ADMITTED';
        case 'TREATED': return 'DISCHARGED';
        case 'ELSEWHERE':
        case 'NOT_GONE':
        case 'DIED': return 'ENDED';
        case 'WILL_TAKE': return phase === 'AWAITING' ? 'ACCEPTED' : ref.status;
        case 'CANNOT_TAKE': return phase === 'AWAITING' ? 'REJECTED' : ref.status;
        default: return ref.status;
    }
}

/** The report that says more than the facility's own record does. Null where the record stands by itself. */
export const tellingReport = (ref: ReferralRecord): ReturnType<typeof reportOf> => (standingOf(ref) === ref.status ? null : reportOf(ref));

export function stageOf(ref: ReferralRecord): ReferralPhase {
    const standing = standingOf(ref);
    return standing === 'ENDED' ? 'CLOSED' : phaseOf(standing);
}

/** Still in motion: nobody knows yet that the patient reached a hospital, or that they will not. */
export function isOpenCase(ref: ReferralRecord): boolean {
    const stage = stageOf(ref);
    return stage === 'AWAITING' || stage === 'ACCEPTED';
}

/** The facility has said no, in the app or by report, and the patient is waiting for another. */
export const needsAnotherFacility = (ref: ReferralRecord): boolean => standingOf(ref) === 'REJECTED';

/** Whether the patient reached the facility, by its own record or by report. */
export function reachedFacility(ref: ReferralRecord): boolean {
    const standing = standingOf(ref);
    return standing === 'PATIENT_ARRIVED' || standing === 'ADMITTED' || standing === 'DISCHARGED';
}

/** Whether what became of the patient is known. */
export const outcomeKnown = (ref: ReferralRecord): boolean => reachedFacility(ref) || standingOf(ref) === 'ENDED';

// ── rules ────────────────────────────────────────────────────────────────────

type Side = 'SENDER' | 'RECEIVER' | 'SYSTEM';

interface ActionRule {
    permission: Permission | null;
    side: Side;
    from: readonly ReferralStatus[];
    /** 'SAME' for actions that record something without moving the status. */
    to: ReferralStatus | 'SAME';
}

export const ACTION_RULES: Record<ReferralAction, ActionRule> = {
    CREATE: { permission: 'referral:create', side: 'SENDER', from: [], to: 'CREATED' },
    SEND: { permission: 'referral:create', side: 'SENDER', from: ['CREATED'], to: 'SENT' },
    OPEN: { permission: 'referral:receive', side: 'RECEIVER', from: ['SENT'], to: 'DELIVERED' },
    ACKNOWLEDGE: { permission: 'referral:acknowledge', side: 'RECEIVER', from: ['DELIVERED'], to: 'ACKNOWLEDGED' },
    ACCEPT: { permission: 'referral:accept_reject', side: 'RECEIVER', from: ['DELIVERED', 'ACKNOWLEDGED'], to: 'ACCEPTED' },
    REJECT: { permission: 'referral:accept_reject', side: 'RECEIVER', from: ['DELIVERED', 'ACKNOWLEDGED'], to: 'REJECTED' },
    // From a status other than REJECTED only after a CANNOT_TAKE report (checkRule).
    REROUTE: { permission: 'referral:create', side: 'SENDER', from: ['REJECTED', 'CREATED', 'SENT', 'DELIVERED', 'ACKNOWLEDGED'], to: 'CREATED' },
    DISPATCH: { permission: 'referral:create', side: 'SENDER', from: ['ACCEPTED'], to: 'SAME' },
    RESERVE_BED: { permission: 'referral:accept_reject', side: 'RECEIVER', from: ['ACCEPTED'], to: 'SAME' },
    MARK_ARRIVED: { permission: 'referral:arrival', side: 'RECEIVER', from: ['ACCEPTED'], to: 'PATIENT_ARRIVED' },
    ADMIT: { permission: 'referral:arrival', side: 'RECEIVER', from: ['PATIENT_ARRIVED'], to: 'ADMITTED' },
    DISCHARGE: { permission: 'referral:discharge', side: 'RECEIVER', from: ['ADMITTED'], to: 'DISCHARGED' },
    ESCALATE_ONWARD: { permission: 'referral:escalate', side: 'RECEIVER', from: ['ACCEPTED', 'PATIENT_ARRIVED', 'ADMITTED'], to: 'SAME' },
    TREATMENT_NOTE: { permission: 'treatment:notes', side: 'RECEIVER', from: ['PATIENT_ARRIVED', 'ADMITTED'], to: 'SAME' },
    REPORT: { permission: 'referral:create', side: 'SENDER', from: REFERRAL_STATUSES, to: 'SAME' },
    EMERGENCY_ESCALATION: { permission: null, side: 'SYSTEM', from: ['SENT', 'DELIVERED'], to: 'SAME' },
    RESERVATION_EXPIRED: { permission: null, side: 'SYSTEM', from: ['ACCEPTED'], to: 'SAME' },
};

/**
 * The only actions with no named author: the escalation / expiry clock's own.
 * Nothing raises or sends a referral automatically — there is no 108 / 102
 * link — so a CREATE or SEND always belongs to a signed-in user.
 */
const SYSTEM_MAY: readonly ReferralAction[] = ['EMERGENCY_ESCALATION', 'RESERVATION_EXPIRED'];

export type WorkflowErrorCode =
    | 'FORBIDDEN'
    | 'WRONG_FACILITY'
    | 'ILLEGAL_TRANSITION'
    | 'MISSING_REASON'
    | 'NO_CAPACITY'
    | 'INVALID';

export type Refusal = { ok: false; code: WorkflowErrorCode; message: string };

export interface ResourceDelta {
    facilityId: string;
    ward: WardType;
    occupied: 1 | -1;
}

export type WorkflowResult =
    | { ok: true; referral: ReferralRecord; event: ReferralEvent; resourceDelta?: ResourceDelta }
    | Refusal;

const refuse = (code: WorkflowErrorCode, message: string): Refusal => ({ ok: false, code, message });

// ── who may act ──────────────────────────────────────────────────────────────

export function actorFromUser(user: StaffUser, facilityName?: string): ReferralActor {
    return { userId: user.id, name: user.name, role: user.role, facilityId: user.facilityId, facilityName };
}

export const SYSTEM_ACTOR: ReferralActor = {
    userId: 'system',
    name: 'NalamMesh (automatic)',
    role: 'SYSTEM',
    facilityId: null,
};

/** Is the actor on the side of the referral this rule belongs to? */
function onSide(side: Side, actor: ReferralActor, ref: ReferralRecord): boolean {
    if (side === 'SYSTEM') return actor.role === 'SYSTEM';
    if (actor.role === 'SYSTEM' || actor.role === 'SLIP') return false;
    if (!actor.facilityId) return false;
    if (side === 'SENDER') return actor.facilityId === ref.fromFacilityId;
    return actor.facilityId === ref.toFacilityId;
}

/** Permission + facility + status, without action-specific payload checks. */
function checkRule(action: ReferralAction, actor: ReferralActor, ref: ReferralRecord): Refusal | null {
    const rule = ACTION_RULES[action];
    if (actor.role === 'SYSTEM') {
        if (!SYSTEM_MAY.includes(action)) return refuse('FORBIDDEN', `${ACTION_LABELS[action]} needs a signed-in user`);
    } else if (actor.role === 'SLIP') {
        if (action !== 'REPORT') return refuse('FORBIDDEN', `${ACTION_LABELS[action]} needs a signed-in user`);
        if (actor.facilityId !== ref.toFacilityId) return refuse('WRONG_FACILITY', `Only ${ref.toFacilityName} can answer from the slip`);
    } else {
        if (rule.permission === null) return refuse('FORBIDDEN', `${ACTION_LABELS[action]} is automatic and cannot be done by hand`);
        if (!can(actor.role, rule.permission)) {
            return refuse('FORBIDDEN', `${actor.role} may not ${ACTION_LABELS[action].toLowerCase()} (needs ${rule.permission})`);
        }
        if (!onSide(rule.side, actor, ref)) {
            return refuse(
                'WRONG_FACILITY',
                rule.side === 'SENDER'
                    ? `Only ${ref.fromFacilityName} can do this`
                    : `Only ${ref.toFacilityName} can do this`
            );
        }
    }
    const mayReroute = action !== 'REROUTE' || needsAnotherFacility(ref);
    if (!rule.from.includes(ref.status) || !mayReroute) {
        return refuse('ILLEGAL_TRANSITION', `That step is not possible now. This referral is: ${STATUS_LABELS[ref.status].toLowerCase()}`);
    }
    return null;
}

/**
 * May this user see this referral at all?
 *
 * Sender and receiver both see it — the Sub Centre keeps following its patient
 * after the PHC has it. Receivers do not see a referral still CREATED on the
 * sender's device: it has not reached them yet, and showing it would claim a
 * delivery that has not happened. A Specialist sees a referral only once it is
 * accepted ("view accepted patients"). A facility that rejected a referral
 * keeps read access to it after it is re-routed.
 */
export function canViewReferral(
    viewer: { role: StaffRole | null; facilityId: string | null },
    ref: ReferralRecord
): boolean {
    if (!can(viewer.role, 'referral:view')) return false;
    if (isDistrictWide(viewer.role)) return ref.status !== 'CREATED' || ref.fromFacilityId === viewer.facilityId;
    const own = viewer.facilityId;
    if (!own) return false;
    if (ref.fromFacilityId === own) return true;
    if (ref.toFacilityId === own) {
        if (ref.status === 'CREATED') return false;
        if (can(viewer.role, 'referral:receive')) return true;
        return ['ACCEPTED', 'PATIENT_ARRIVED', 'ADMITTED', 'DISCHARGED'].includes(ref.status);
    }
    return Boolean(ref.routeHistory?.some(h => h.facilityId === own) && can(viewer.role, 'referral:receive'));
}

/** Buttons this actor should be offered right now. OPEN and SEND happen on their own. */
export function availableActions(actor: ReferralActor, ref: ReferralRecord, now: number): ReferralAction[] {
    const manual: ReferralAction[] = [
        'ACKNOWLEDGE', 'ACCEPT', 'REJECT', 'REROUTE', 'DISPATCH', 'RESERVE_BED',
        'MARK_ARRIVED', 'ADMIT', 'DISCHARGE', 'ESCALATE_ONWARD', 'TREATMENT_NOTE', 'REPORT',
    ];
    return manual.filter(action => {
        if (checkRule(action, actor, ref)) return false;
        if (action === 'DISPATCH') return !ref.inTransitAt && !outcomeKnown(ref);
        // Once the facility has recorded the patient, its record is the outcome.
        if (action === 'REPORT') return phaseOf(ref.status) !== 'AT_FACILITY' && ref.status !== 'DISCHARGED';
        if (action === 'RESERVE_BED') {
            const bedNeeded = Boolean(requirementsFor(requirementInputOf(ref)).bed);
            const held = ref.reservation?.state === 'HELD' && Date.parse(ref.reservation.expiresAt) > now;
            return bedNeeded && !held;
        }
        if (action === 'ESCALATE_ONWARD') return !ref.onwardReferralId;
        return true;
    });
}

// ── creating ─────────────────────────────────────────────────────────────────

export interface FacilityRef {
    id: string;
    name: string;
    type: FacilityType;
}

export interface NewReferralInput {
    id: string;
    eventId: string;
    at: string;
    patient: { id: string; name: string; age: number; gender: 'M' | 'F' | 'O' };
    from: FacilityRef;
    to: FacilityRef;
    reason: string;
    priority: TriagePriority;
    transportMode: ReferralRecord['transportMode'];
    clinicalSummary?: string;
    vitals?: Vitals;
    parentReferralId?: string;
    replyKey?: string;
}

export function createReferral(input: NewReferralInput, actor: ReferralActor): WorkflowResult {
    if (actor.role === 'SYSTEM' || actor.role === 'SLIP') return refuse('FORBIDDEN', 'A referral is raised by a signed-in user, never automatically');
    if (!can(actor.role, 'referral:create')) return refuse('FORBIDDEN', `${actor.role} may not create referrals`);
    if (actor.facilityId !== input.from.id) return refuse('WRONG_FACILITY', 'A referral is raised from your own facility');
    if (input.to.id === input.from.id) return refuse('INVALID', 'Choose a different facility to refer to');
    if (input.to.type === 'SC') return refuse('INVALID', 'A Sub Centre does not receive referrals');
    if (input.reason.trim().length < 3) return refuse('MISSING_REASON', 'Enter the clinical reason for referral');

    const event: ReferralEvent = {
        id: input.eventId,
        action: 'CREATE',
        fromStatus: null,
        toStatus: 'CREATED',
        at: input.at,
        actor,
        note: `${PRIORITY_NAME[input.priority]} referral to ${input.to.name}`,
    };
    const referral: ReferralRecord = {
        id: input.id,
        patientId: input.patient.id,
        patientName: input.patient.name,
        patientAge: input.patient.age,
        patientGender: input.patient.gender,
        fromFacilityId: input.from.id,
        fromFacilityName: input.from.name,
        fromFacilityType: input.from.type,
        toFacilityId: input.to.id,
        toFacilityName: input.to.name,
        toFacilityType: input.to.type,
        reason: input.reason.trim(),
        priority: input.priority,
        status: 'CREATED',
        referredBy: actor.name,
        referredByUserId: actor.userId,
        referredAt: input.at,
        updatedAt: input.at,
        lastUpdatedAt: input.at,
        transportMode: input.transportMode,
        clinicalSummary: input.clinicalSummary,
        vitalsAtReferral: input.vitals,
        parentReferralId: input.parentReferralId,
        ...(input.replyKey ? { replyKey: input.replyKey } : {}),
        timeline: [event],
        comments: [],
    };
    return { ok: true, referral, event };
}

// ── acting ───────────────────────────────────────────────────────────────────

export interface ActionInput {
    action: Exclude<ReferralAction, 'CREATE'>;
    actor: ReferralActor;
    at: string;
    eventId: string;
    note?: string;
    reject?: { code: RejectReasonCode; detail?: string };
    reroute?: FacilityRef;
    /** ACCEPT / RESERVE_BED: the bed the caller found free. */
    reservation?: { ward: WardType; label: string; handoverInstructions: string };
    /** ACCEPT when no bed is free: accept anyway, on the record, with a reason. */
    override?: { reason: string };
    dispatch?: { vehicleNo?: string; etaMinutes?: number };
    sentVia?: 'RELAY' | 'LOCAL_PEER';
    onward?: { referralId: string; facilityName: string };
    escalationLevel?: number;
    report?: ReferralReport;
    /**
     * ADMIT with no bed held: the ward the caller resolved at this facility
     * (a PHC takes an emergency into its General ward). Ignored when a bed is held.
     */
    admitWard?: WardType;
}

const addHours = (iso: string, hours: number) => new Date(Date.parse(iso) + hours * 3_600_000).toISOString();

export function requirementInputOf(ref: ReferralRecord) {
    return {
        reason: ref.reason,
        priority: ref.priority,
        clinicalSummary: ref.clinicalSummary,
        vitals: ref.vitalsAtReferral,
        patientAge: ref.patientAge,
    };
}

export function applyAction(ref: ReferralRecord, input: ActionInput): WorkflowResult {
    const refused = checkRule(input.action, input.actor, ref);
    if (refused) return refused;

    const rule = ACTION_RULES[input.action];
    const toStatus: ReferralStatus = rule.to === 'SAME' ? ref.status : rule.to;
    const next: ReferralRecord = {
        ...ref,
        timeline: [...ref.timeline],
        comments: [...ref.comments],
        status: toStatus,
        updatedAt: input.at,
        lastUpdatedAt: input.at,
    };
    let note = input.note?.trim() || undefined;
    let report: ReferralReport | undefined;
    let resourceDelta: ResourceDelta | undefined;

    switch (input.action) {
        case 'SEND':
            next.sentVia = input.sentVia ?? 'RELAY';
            note = note ?? (next.sentVia === 'RELAY'
                ? 'Sent through the referral network'
                : `Delivered to ${ref.toFacilityName} on this device`);
            break;

        case 'OPEN':
            next.deliveredAt = input.at;
            break;

        case 'ACKNOWLEDGE':
            next.acknowledgedAt = input.at;
            break;

        case 'ACCEPT': {
            const bedNeeded = Boolean(requirementsFor(requirementInputOf(ref)).bed);
            const overrideReason = input.override?.reason.trim() ?? '';
            if (bedNeeded && !input.reservation && overrideReason.length < 5) {
                return refuse('NO_CAPACITY', 'No bed is available for this patient. Reserve a bed, or enter the reason for accepting without one');
            }
            next.acceptedAt = input.at;
            const parts: string[] = [];
            if (input.reservation) {
                next.reservation = {
                    facilityId: ref.toFacilityId,
                    ward: input.reservation.ward,
                    label: input.reservation.label,
                    reservedAt: input.at,
                    expiresAt: addHours(input.at, REFERRAL_TIMING.RESERVATION_HOLD_HOURS),
                    state: 'HELD',
                    handoverInstructions: input.reservation.handoverInstructions,
                };
                parts.push(`${input.reservation.label} reserved for ${REFERRAL_TIMING.RESERVATION_HOLD_HOURS} hours`);
            } else if (!bedNeeded && !REFERRALS_ONLY) {
                parts.push('Bed not required');
            }
            // An override is recorded whenever one was given — with a held bed
            // too, when what fell short was equipment or a specialist.
            if (overrideReason) {
                next.capacityOverride = { reason: overrideReason, byName: input.actor.name, at: input.at };
                parts.push(input.reservation ? `Accepted with a shortage: ${overrideReason}` : `Accepted without a reserved bed: ${overrideReason}`);
            }
            note = [note, ...parts].filter(Boolean).join('. ');
            break;
        }

        case 'REJECT': {
            if (!input.reject) return refuse('MISSING_REASON', 'Select the reason for rejection');
            const detail = input.reject.detail?.trim();
            if (input.reject.code === 'OTHER' && !detail) return refuse('MISSING_REASON', 'Enter the reason for rejection');
            next.rejectedAt = input.at;
            next.rejection = {
                code: input.reject.code,
                detail,
                at: input.at,
                byName: input.actor.name,
                facilityId: ref.toFacilityId,
                facilityName: ref.toFacilityName,
            };
            note = `${REJECT_REASON_LABELS[input.reject.code]}${detail ? `: ${detail}` : ''}`;
            break;
        }

        case 'REROUTE': {
            const target = input.reroute;
            if (!target) return refuse('INVALID', 'Select the facility to refer to');
            if (target.id === ref.toFacilityId) return refuse('INVALID', `${ref.toFacilityName} has already rejected this referral`);
            if (target.id === ref.fromFacilityId) return refuse('INVALID', 'Choose a different facility to refer to');
            if (target.type === 'SC') return refuse('INVALID', 'A Sub Centre does not receive referrals');
            // Declined by phone or from the slip, where the facility has no app.
            const told = ref.rejection ? null : reportOf(ref);
            next.routeHistory = [
                ...(ref.routeHistory ?? []),
                {
                    facilityId: ref.toFacilityId,
                    facilityName: ref.toFacilityName,
                    rejectedAt: ref.rejection?.at ?? ref.rejectedAt ?? told?.event.at ?? input.at,
                    code: ref.rejection?.code ?? told?.report.reason ?? 'OTHER',
                    detail: ref.rejection?.detail ?? told?.report.text,
                },
            ];
            next.toFacilityId = target.id;
            next.toFacilityName = target.name;
            next.toFacilityType = target.type;
            // A new receiver starts a new conversation: its own delivery, its
            // own acknowledgement clock.
            next.rejection = undefined;
            next.rejectedAt = undefined;
            next.deliveredAt = undefined;
            next.acknowledgedAt = undefined;
            next.escalation = undefined;
            next.sentVia = undefined;
            note = `From ${ref.toFacilityName} to ${target.name}`;
            break;
        }

        case 'DISPATCH': {
            if (ref.inTransitAt) return refuse('ILLEGAL_TRANSITION', 'The patient has already been dispatched');
            const vehicle = input.dispatch?.vehicleNo?.trim();
            const byAmbulance = ref.transportMode === 'AMBULANCE_108' || ref.transportMode === 'AMBULANCE_102';
            if (byAmbulance && !vehicle) return refuse('INVALID', 'Enter the ambulance number');
            const eta = input.dispatch?.etaMinutes;
            if (eta !== undefined && (!Number.isFinite(eta) || eta < 0)) return refuse('INVALID', 'Enter the travel time in minutes');
            next.inTransitAt = input.at;
            if (vehicle) next.ambulanceVehicleNo = vehicle;
            if (eta !== undefined) next.etaMinutes = eta;
            note = [vehicle ? `Vehicle ${vehicle}` : 'Own transport', eta !== undefined ? `travel time about ${eta} min` : null]
                .filter(Boolean)
                .join(', ');
            break;
        }

        case 'RESERVE_BED': {
            if (!input.reservation) return refuse('NO_CAPACITY', 'No bed is available to reserve');
            const held = ref.reservation?.state === 'HELD' && Date.parse(ref.reservation.expiresAt) > Date.parse(input.at);
            if (held) return refuse('ILLEGAL_TRANSITION', 'A bed is already reserved for this patient');
            next.reservation = {
                facilityId: ref.toFacilityId,
                ward: input.reservation.ward,
                label: input.reservation.label,
                reservedAt: input.at,
                expiresAt: addHours(input.at, REFERRAL_TIMING.RESERVATION_HOLD_HOURS),
                state: 'HELD',
                handoverInstructions: input.reservation.handoverInstructions,
            };
            note = input.reservation.label;
            break;
        }

        case 'MARK_ARRIVED':
            next.arrivedAt = input.at;
            break;

        case 'ADMIT': {
            next.admittedAt = input.at;
            // Nobody keeps the wards here, so none is named.
            if (REFERRALS_ONLY) break;
            const heldWard = ref.reservation && ref.reservation.state === 'HELD' && ref.reservation.facilityId === ref.toFacilityId
                ? ref.reservation.ward
                : undefined;
            const ward = heldWard ?? input.admitWard ?? requirementsFor(requirementInputOf(ref)).bed?.ward ?? 'GENERAL';
            next.admittedWard = ward;
            if (heldWard && next.reservation) next.reservation = { ...next.reservation, state: 'OCCUPIED' };
            resourceDelta = { facilityId: ref.toFacilityId, ward, occupied: 1 };
            note = note ?? `${WARD_LABELS[ward]} ward${heldWard ? ', reserved bed' : ''}`;
            break;
        }

        case 'DISCHARGE':
            next.dischargedAt = input.at;
            next.completedAt = input.at;
            if (next.reservation && next.reservation.state !== 'RELEASED') {
                next.reservation = { ...next.reservation, state: 'RELEASED', releasedAt: input.at, releaseReason: 'DISCHARGED' };
            }
            if (ref.admittedWard) resourceDelta = { facilityId: ref.toFacilityId, ward: ref.admittedWard, occupied: -1 };
            break;

        case 'ESCALATE_ONWARD':
            if (!input.onward) return refuse('INVALID', 'Enter the details of the onward referral');
            if (ref.onwardReferralId) return refuse('ILLEGAL_TRANSITION', 'Already referred onward');
            next.onwardReferralId = input.onward.referralId;
            note = `Onward referral to ${input.onward.facilityName}`;
            break;

        case 'TREATMENT_NOTE':
            if (!note) return refuse('INVALID', 'Enter the treatment note');
            next.treatmentNotes = [
                ...(ref.treatmentNotes ?? []),
                { id: input.eventId, at: input.at, actor: input.actor, text: note },
            ];
            break;

        case 'REPORT': {
            const problem = reportProblem(input.report, input.actor);
            if (problem) return refuse('INVALID', problem);
            const { code, source, reason } = input.report!;
            const text = input.report!.text?.trim();
            report = { code, source, about: ref.toFacilityId, ...(code === 'CANNOT_TAKE' ? { reason: reason ?? 'OTHER' } : {}), ...(text ? { text } : {}) };
            note = reportText(report);
            break;
        }

        case 'EMERGENCY_ESCALATION': {
            const sendEvent = lastEvent(ref, 'SEND');
            if (!sendEvent) return refuse('ILLEGAL_TRANSITION', 'Never sent, so nothing to escalate');
            const level = input.escalationLevel ?? (ref.escalation?.level ?? 0) + 1;
            next.escalation = {
                level,
                firstAt: ref.escalation?.sendEventId === sendEvent.id ? ref.escalation.firstAt : input.at,
                lastAt: input.at,
                sendEventId: sendEvent.id,
            };
            const waited = formatElapsed(Date.parse(input.at) - Date.parse(sendEvent.at));
            const extra = input.note?.trim();
            note = `Not acknowledged for ${waited}. Escalated to the District Health Officer${level === 1 ? '' : ` (${level} times)`}${extra ? `. ${extra}` : ''}`;
            break;
        }

        case 'RESERVATION_EXPIRED':
            if (!ref.reservation || ref.reservation.state !== 'HELD') return refuse('ILLEGAL_TRANSITION', 'No bed is held');
            next.reservation = { ...ref.reservation, state: 'RELEASED', releasedAt: input.at, releaseReason: 'EXPIRED' };
            note = `${ref.reservation.label} released, patient not arrived within ${REFERRAL_TIMING.RESERVATION_HOLD_HOURS} hours`;
            break;
    }

    const event: ReferralEvent = {
        id: input.eventId,
        action: input.action,
        fromStatus: ref.status,
        toStatus,
        at: input.at,
        actor: input.actor,
        ...(note ? { note } : {}),
        ...(report ? { report } : {}),
    };
    next.timeline.push(event);
    return { ok: true, referral: next, event, resourceDelta };
}

export const REPORT_TEXT_MAX = 600;

/** A report in English, as it stands in the history and the audit trail. */
export const reportText = ({ code, source, reason, text }: ReferralReport): string =>
    `${REPORT_LABELS[code]}${reason ? `: ${REJECT_REASON_LABELS[reason]}` : ''} (${REPORT_SOURCE_LABELS[source]})${text ? `. ${text}` : ''}`;

/** What is wrong with a report, from this device or another. Null when it can stand. */
function reportProblem(report: ReferralReport | undefined, actor: ReferralActor): string | null {
    if (!report || !Object.hasOwn(REPORT_LABELS, report.code)) return 'Select what happened to the patient';
    if (!Object.hasOwn(REPORT_SOURCE_LABELS, report.source)) return 'Select how this is known';
    if ((report.source === 'SLIP_REPLY') !== (actor.role === 'SLIP')) return 'Only a reply from the slip is recorded as one';
    if (report.reason !== undefined && !Object.hasOwn(REJECT_REASON_LABELS, report.reason)) return 'Select the reason';
    if (report.text !== undefined && (typeof report.text !== 'string' || report.text.length > REPORT_TEXT_MAX)) return `The details can have at most ${REPORT_TEXT_MAX} characters`;
    return null;
}

/** When the patient should reach the facility: the sender's estimate, counted from the departure. Null where none was given. */
export function expectedAt(ref: ReferralRecord): number | null {
    return ref.inTransitAt && typeof ref.etaMinutes === 'number' ? Date.parse(String(ref.inTransitAt)) + ref.etaMinutes * 60_000 : null;
}

export function lastEvent(ref: ReferralRecord, action: ReferralAction): ReferralEvent | undefined {
    for (let i = ref.timeline.length - 1; i >= 0; i--) {
        if (ref.timeline[i].action === action) return ref.timeline[i];
    }
    return undefined;
}

// ── comments ─────────────────────────────────────────────────────────────────

export function addComment(
    ref: ReferralRecord,
    actor: ReferralActor,
    text: string,
    at: string,
    id: string
): { ok: true; referral: ReferralRecord; comment: ReferralComment } | Refusal {
    if (actor.role === 'SYSTEM' || actor.role === 'SLIP' || !can(actor.role, 'referral:comment')) return refuse('FORBIDDEN', 'Messages on referrals are not permitted for this role');
    if (!canViewReferral({ role: actor.role, facilityId: actor.facilityId }, ref)) {
        return refuse('WRONG_FACILITY', 'Only the two facilities on this referral can send messages');
    }
    const body = text.trim();
    if (!body) return refuse('INVALID', 'Enter a message');
    if (body.length > 1000) return refuse('INVALID', 'The message can have at most 1000 characters');
    const comment: ReferralComment = { id, at, actor, text: body };
    return {
        ok: true,
        comment,
        referral: { ...ref, comments: [...ref.comments, comment], updatedAt: at },
    };
}

// ── notifications ────────────────────────────────────────────────────────────

/** Active users posted at a facility whose role holds the permission. */
export function usersAt(directory: readonly StaffUser[], facilityId: string, permission: Permission): StaffUser[] {
    return directory.filter(u => u.active && u.facilityId === facilityId && can(u.role, permission));
}

/** "12 min", or "20 s" under a minute, because the simulation's fast clock escalates in seconds. */
export function formatElapsed(ms: number): string {
    const seconds = Math.max(0, Math.round(ms / 1000));
    return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function notify(
    users: readonly StaffUser[],
    event: ReferralEvent,
    ref: ReferralRecord,
    type: NotificationType,
    message: string,
    except: string
): NotificationRecord[] {
    const seen = new Set<string>();
    return users
        .filter(u => u.id !== except && !seen.has(u.id) && seen.add(u.id))
        .map(u => ({
            // Deterministic per event and recipient, so the same event arriving
            // from two devices becomes one row, not two bells.
            id: `${event.id}:${type}:${u.id}`,
            recipient_user_id: u.id,
            facility_id: u.facilityId,
            referral_id: ref.id,
            type,
            message,
            is_read: false,
            created_at: event.at,
            priority: ref.priority,
        }));
}

/** Who hears about this event, and what they are told. */
export function notificationsFor(ref: ReferralRecord, event: ReferralEvent, directory: readonly StaffUser[]): NotificationRecord[] {
    const senders = usersAt(directory, ref.fromFacilityId, 'referral:create');
    const receivers = usersAt(directory, ref.toFacilityId, 'referral:receive');
    // Specialists see accepted patients; they hear about them from acceptance on.
    const clinicians = usersAt(directory, ref.toFacilityId, 'treatment:notes').filter(u => !can(u.role, 'referral:receive'));
    const dho = directory.filter(u => u.active && u.role === 'DHO');
    const who = ref.patientName;
    const [from, to] = [short(ref.fromFacilityName), short(ref.toFacilityName)];
    const me = event.actor.userId;

    switch (event.action) {
        case 'SEND': {
            const rerouted = (ref.routeHistory?.length ?? 0) > 0;
            return notify(receivers, event, ref, 'REFERRAL_RECEIVED',
                `${who}, from ${from}${rerouted ? ', rejected by another facility' : ''}. ${clip(ref.reason)}`, me);
        }
        case 'OPEN':
            return notify(senders, event, ref, 'REFERRAL_SEEN', `${who}. Seen by ${to} at ${clockTime(event.at)}`, me);
        case 'ACKNOWLEDGE':
            return notify(senders, event, ref, 'REFERRAL_ACKNOWLEDGED', `${who}. Acknowledged by ${to}`, me);
        case 'ACCEPT': {
            const r = ref.reservation;
            const bed = r && r.state === 'HELD'
                ? `${r.label} reserved until ${clockTime(r.expiresAt)}. Instructions: ${r.handoverInstructions}`
                : ref.capacityOverride
                ? 'No bed reserved.'
                : 'Bed not required.';
            const detail = ref.capacityOverride ? `${bed} Remarks: ${ref.capacityOverride.reason}` : bed;
            return [
                ...notify(senders, event, ref, 'REFERRAL_ACCEPTED', `${who}. Accepted by ${to}. ${detail}`, me),
                ...notify(clinicians, event, ref, 'REFERRAL_ACCEPTED', `${who}, expected from ${from}. ${clip(ref.reason, 60)}`, me),
            ];
        }
        case 'REJECT': {
            const rj = ref.rejection;
            const why = rj ? `${REJECT_REASON_LABELS[rj.code]}${rj.detail ? `, ${rj.detail}` : ''}` : 'reason not recorded';
            return notify(senders, event, ref, 'REFERRAL_REJECTED', `${who}. Rejected by ${to}: ${why}. Refer to another facility.`, me);
        }
        case 'DISPATCH':
            return notify([...receivers, ...clinicians], event, ref, 'PATIENT_DISPATCHED',
                `${who}. Departed from ${from}${ref.ambulanceVehicleNo ? `, vehicle ${ref.ambulanceVehicleNo}` : ''}${typeof ref.etaMinutes === 'number' ? `, travel time about ${ref.etaMinutes} min` : ''}`, me);
        case 'RESERVE_BED':
            return notify(senders, event, ref, 'BED_RESERVED', `${who}. Bed reserved at ${to}: ${ref.reservation?.label ?? ''}`, me);
        case 'MARK_ARRIVED':
            return notify(senders, event, ref, 'PATIENT_ARRIVED', `${who}. Arrived at ${to} at ${clockTime(event.at)}`, me);
        case 'ADMIT':
            return notify(senders, event, ref, 'PATIENT_ADMITTED',
                `${who}. Admitted at ${to}${ref.admittedWard ? `, ${WARD_LABELS[ref.admittedWard]} ward` : ''}`, me);
        case 'DISCHARGE':
            return notify(senders, event, ref, 'PATIENT_DISCHARGED', `${who}. Discharged from ${to}`, me);
        case 'ESCALATE_ONWARD':
            return notify(senders, event, ref, 'ONWARD_REFERRAL', `${who}. Referred onward by ${to}. ${event.note ?? ''}`, me);
        case 'REPORT': {
            if (!event.report) return [];
            const { code, reason, text } = event.report;
            const said = `${REPORT_LABELS[code]}${reason ? `: ${REJECT_REASON_LABELS[reason]}` : ''}.${text ? ` ${clip(text)}` : ''}`;
            if (event.actor.role === 'SLIP') return notify(senders, event, ref, 'REFERRAL_REPORT', `${who}. Reply from ${to}: ${said}`, me);
            // The receiving facility stops preparing for a patient who is not coming.
            return code === 'ELSEWHERE' || code === 'NOT_GONE' || code === 'DIED'
                ? notify([...receivers, ...clinicians], event, ref, 'REFERRAL_REPORT', `${who}, from ${from}. Will not come. ${said}`, me)
                : [];
        }
        case 'EMERGENCY_ESCALATION': {
            const waited = formatElapsed(Date.parse(event.at) - Date.parse(lastEvent(ref, 'SEND')?.at ?? event.at));
            return [
                ...notify(receivers, event, ref, 'EMERGENCY_REMINDER',
                    `${who}, from ${from}. Not acknowledged for ${waited}. Acknowledge now.`, me),
                ...notify(dho, event, ref, 'EMERGENCY_ESCALATION',
                    `${who}, ${from} to ${to}. Not acknowledged for ${waited}.`, me),
                ...notify(senders, event, ref, 'EMERGENCY_ESCALATION',
                    `${who}. Not acknowledged by ${to} for ${waited}. Escalated to the District Health Officer.`, me),
            ];
        }
        case 'RESERVATION_EXPIRED': {
            const holders = [...receivers, ...usersAt(directory, ref.toFacilityId, 'capacity:manage')];
            const msg = `${who}. Bed reservation at ${to} ended, patient not arrived.`;
            return [
                ...notify(senders, event, ref, 'RESERVATION_EXPIRED', msg, me),
                ...notify(holders, event, ref, 'RESERVATION_EXPIRED', msg, me),
            ];
        }
        default:
            return [];
    }
}

/** A comment goes to the other side of the referral. */
export function notificationsForComment(ref: ReferralRecord, comment: ReferralComment, directory: readonly StaffUser[]): NotificationRecord[] {
    const fakeEvent: ReferralEvent = {
        id: comment.id,
        action: 'CREATE',
        fromStatus: ref.status,
        toStatus: ref.status,
        at: comment.at,
        actor: comment.actor,
    };
    const senders = usersAt(directory, ref.fromFacilityId, 'referral:view');
    const receivers = directory.filter(
        u => u.active && u.facilityId === ref.toFacilityId && canViewReferral({ role: u.role, facilityId: u.facilityId }, ref)
    );
    const fromSender = comment.actor.facilityId === ref.fromFacilityId;
    const fromReceiver = comment.actor.facilityId === ref.toFacilityId;
    const audience = fromSender ? receivers : fromReceiver ? senders : [...senders, ...receivers];
    const place = comment.actor.facilityName ?? (fromSender ? ref.fromFacilityName : fromReceiver ? ref.toFacilityName : 'District');
    return notify(audience, fakeEvent, ref, 'COMMENT', `${comment.actor.name}, ${short(place)}, about ${ref.patientName}: ${clip(comment.text, 80)}`, comment.actor.userId);
}

/**
 * The "sent" step of a referral that reached its destination: the relay, or the
 * receiving facility. Null when nothing in it was ever to be sent.
 */
export function markDelivered(ref: ReferralRecord, at: string, via: 'RELAY' | 'LOCAL_PEER', receivedBy?: string): WorkflowResult | null {
    // The send belongs to whoever raised (or re-routed) the referral.
    const trigger = [...ref.timeline].reverse().find(e => e.action === 'CREATE' || e.action === 'REROUTE');
    return trigger ? applyAction(ref, {
        action: 'SEND',
        actor: trigger.actor,
        at,
        // One id per send, whichever device records it first.
        eventId: `${ref.id}:send:${trigger.id}`,
        sentVia: via,
        ...(receivedBy ? { note: `Received by ${receivedBy} at ${ref.toFacilityName}` } : {}),
    }) : null;
}

// ── the clock ────────────────────────────────────────────────────────────────

export interface SweepUpdate {
    referral: ReferralRecord;
    event: ReferralEvent;
    notifications: NotificationRecord[];
}

/**
 * Escalate unanswered Emergencies and release expired reservations. One the
 * facility has answered by phone or from the slip (reportOf) is not unanswered.
 *
 * Run by every open app on an interval, and by the relay (server/relay/clock.ts)
 * so that it happens with no app open. Event ids are derived from the referral
 * and the moment being escalated, not random, so two running the sweep at the
 * same time produce the same event and the merge keeps one.
 */
export function sweepReferrals(
    referrals: readonly ReferralRecord[],
    now: number,
    directory: readonly StaffUser[],
    timing: { EMERGENCY_ACK_MINUTES: number; EMERGENCY_REALERT_MINUTES: number } = REFERRAL_TIMING,
    /** Appended to the timeline note — the simulation marks its fast clock this way. */
    timingNote?: string
): SweepUpdate[] {
    const at = new Date(now).toISOString();
    const updates: SweepUpdate[] = [];

    for (const ref of referrals) {
        if (ref.priority === 'EMERGENCY' && (ref.status === 'SENT' || ref.status === 'DELIVERED') && !reportOf(ref)) {
            const sent = lastEvent(ref, 'SEND');
            if (sent) {
                const minutes = (now - Date.parse(sent.at)) / 60_000;
                if (minutes >= timing.EMERGENCY_ACK_MINUTES) {
                    const due = Math.floor((minutes - timing.EMERGENCY_ACK_MINUTES) / timing.EMERGENCY_REALERT_MINUTES) + 1;
                    const current = ref.escalation?.sendEventId === sent.id ? ref.escalation.level : 0;
                    if (due > current) {
                        const result = applyAction(ref, {
                            action: 'EMERGENCY_ESCALATION',
                            actor: SYSTEM_ACTOR,
                            at,
                            eventId: `${ref.id}:escalate:${sent.id}:${due}`,
                            escalationLevel: due,
                            note: timingNote,
                        });
                        if (result.ok) {
                            updates.push({ referral: result.referral, event: result.event, notifications: notificationsFor(result.referral, result.event, directory) });
                            continue;
                        }
                    }
                }
            }
        }

        const r = ref.reservation;
        if (ref.status === 'ACCEPTED' && r && r.state === 'HELD' && Date.parse(r.expiresAt) <= now) {
            const result = applyAction(ref, {
                action: 'RESERVATION_EXPIRED',
                actor: SYSTEM_ACTOR,
                at,
                eventId: `${ref.id}:reservation-expired:${r.reservedAt}`,
            });
            if (result.ok) {
                updates.push({ referral: result.referral, event: result.event, notifications: notificationsFor(result.referral, result.event, directory) });
            }
        }
    }
    return updates;
}

// ── sync ─────────────────────────────────────────────────────────────────────

function unionById<T extends { id: string; at: string }>(a: readonly T[], b: readonly T[]): T[] {
    const map = new Map<string, T>();
    for (const item of [...a, ...b]) if (!map.has(item.id)) map.set(item.id, item);
    return [...map.values()].sort((x, y) => Date.parse(x.at) - Date.parse(y.at));
}

/** A REPORT lives in the timeline alone, so it says nothing about whose copy of the rest is newer. */
const latestEventAt = (r: ReferralRecord) =>
    r.timeline.reduce((max, e) => (e.action === 'REPORT' ? max : Math.max(max, Date.parse(e.at) || 0)), 0);

/** `a` with each step `b` holds too at the earlier of the two times. */
function atEarlierTimes(a: ReferralRecord, b: ReferralRecord): ReferralRecord {
    const other = new Map(b.timeline.map(e => [e.id, e.at] as const));
    if (!a.timeline.some(e => Date.parse(other.get(e.id) ?? e.at) < Date.parse(e.at))) return a;
    return { ...a, timeline: a.timeline.map(e => (Date.parse(other.get(e.id) ?? e.at) < Date.parse(e.at) ? { ...e, at: other.get(e.id)! } : e)) };
}

/**
 * A copy read from the patient's slip, with everything the slip may have cut
 * put back from the sender's own copy. The steps taken here stay.
 */
export function completeSlipCopy(slip: ReferralRecord, senders: ReferralRecord): ReferralRecord {
    const { toFacilityId, toFacilityName, toFacilityType, routeHistory, referredBy, referredAt } = senders;
    const fixed = Object.fromEntries(FIXED_AT_CREATION.map(field => [field, senders[field]]));
    const { fromSlip: _read, ...rest } = slip;
    return { ...rest, ...fixed, fromFacilityType: senders.fromFacilityType, toFacilityId, toFacilityName, toFacilityType, routeHistory, referredBy, referredAt };
}

/**
 * Combine two copies of one referral — this device's and one from the mesh.
 *
 * Status and everything the status carries come from whichever copy has seen
 * the most recent lifecycle event. Timeline, comments and notes are unioned by
 * id, so a comment typed offline on one side is never lost to a status change
 * made on the other.
 *
 * A step both hold counts once, at the earlier of its two times. A referral
 * opened from the patient's slip was delivered then, not when the sender's
 * phone found signal an hour later; otherwise that later "sent" would count as
 * the latest step and undo the receiver's answer.
 */
export function mergeReferral(local: ReferralRecord | undefined, incoming: ReferralRecord): ReferralRecord {
    let theirs = normalizeReferral(incoming);
    if (!local) return theirs;
    let mine = normalizeReferral(local);
    if (mine.fromSlip && !theirs.fromSlip) mine = completeSlipCopy(mine, theirs);
    else if (theirs.fromSlip && !mine.fromSlip) theirs = completeSlipCopy(theirs, mine);
    [mine, theirs] = [atEarlierTimes(mine, theirs), atEarlierTimes(theirs, mine)];
    const tl = latestEventAt(theirs), ml = latestEventAt(mine);
    const base = tl > ml || (tl === ml && theirs.timeline.length > mine.timeline.length) ? theirs : mine;
    const updatedAt = Date.parse(theirs.updatedAt) > Date.parse(mine.updatedAt) ? theirs.updatedAt : mine.updatedAt;
    return {
        ...base,
        updatedAt,
        timeline: unionById(mine.timeline, theirs.timeline),
        comments: unionById(mine.comments, theirs.comments),
        treatmentNotes: unionById(mine.treatmentNotes ?? [], theirs.treatmentNotes ?? []),
    };
}

/** Has the incoming copy anything this device does not already hold? */
export function isNewer(local: ReferralRecord | undefined, incoming: ReferralRecord): boolean {
    if (!local) return true;
    // The sender's own copy completes one read from the patient's slip.
    if (local.fromSlip && !incoming.fromSlip) return true;
    const ids = new Set([...local.timeline.map(e => e.id), ...local.comments.map(c => c.id), ...(local.treatmentNotes ?? []).map(n => n.id)]);
    return [...(incoming.timeline ?? []), ...(incoming.comments ?? []), ...(incoming.treatmentNotes ?? [])].some(x => !ids.has(x.id));
}

// ── records from before this lifecycle existed ───────────────────────────────

const LEGACY_STATUS: Record<string, ReferralStatus> = {
    INITIATED: 'SENT',
    ACCEPTED: 'ACCEPTED',
    IN_TRANSIT: 'ACCEPTED',
    COMPLETED: 'ADMITTED',
    REJECTED: 'REJECTED',
};

/** The step a rebuilt timeline ends on, for each status past SENT. */
const REBUILT_LAST_STEP: Partial<Record<ReferralStatus, ReferralAction>> = {
    DELIVERED: 'OPEN',
    ACKNOWLEDGED: 'ACKNOWLEDGE',
    ACCEPTED: 'ACCEPT',
    REJECTED: 'REJECT',
    PATIENT_ARRIVED: 'MARK_ARRIVED',
    ADMITTED: 'ADMIT',
    DISCHARGED: 'DISCHARGE',
};

// An abandoned development build stored events and comments in another shape
// (flat actorId / authorId, no actor object). Screens read `actor` directly, so
// such entries are recognised here rather than allowed through.
function isCurrentEvent(e: unknown): boolean {
    const ev = e as Partial<ReferralEvent> | null;
    return !!ev && typeof ev.id === 'string' && typeof ev.action === 'string' && typeof ev.toStatus === 'string'
        && typeof ev.at === 'string' && typeof ev.actor === 'object' && ev.actor !== null;
}
function isCurrentComment(c: unknown): boolean {
    const cm = c as Partial<ReferralComment> | null;
    return !!cm && typeof cm.id === 'string' && typeof cm.text === 'string' && typeof cm.actor === 'object' && cm.actor !== null;
}

/**
 * Bring any referral — one written before the lifecycle rework, or one from an
 * older device on the mesh — into the current shape.
 *
 * Old statuses map to the nearest new one (IN_TRANSIT becomes ACCEPTED with a
 * dispatch time; COMPLETED, which the old board labelled "Completed &
 * Admitted", becomes ADMITTED). The timeline is reconstructed from the
 * timestamps the old record did keep, and says so: the steps between were
 * never captured, and the timeline must not pretend they were.
 */
export function normalizeReferral(raw: ReferralRecord): ReferralRecord {
    // A device that has not upgraded yet may still name a retired facility id.
    const r = remapRetiredFacilityIds(raw);
    // Read as a plain string: records from older devices carry statuses this
    // build's type no longer has (INITIATED, IN_TRANSIT, COMPLETED).
    const rawStatus = String((r as { status: unknown }).status);
    const status: ReferralStatus = (LEGACY_STATUS[rawStatus] && !['ACCEPTED', 'REJECTED'].includes(rawStatus))
        ? LEGACY_STATUS[rawStatus]
        : (rawStatus as ReferralStatus);
    const referredAt = new Date(r.referredAt ?? Date.now()).toISOString();
    const updatedAt = r.updatedAt ?? (r.lastUpdatedAt ? new Date(r.lastUpdatedAt).toISOString() : referredAt);
    const storedTimeline: unknown[] = Array.isArray(r.timeline) ? r.timeline : [];
    const storedComments: unknown[] = Array.isArray(r.comments) ? r.comments : [];
    const comments = storedComments.filter(isCurrentComment) as ReferralComment[];
    const unreadable = !storedTimeline.every(isCurrentEvent) || comments.length < storedComments.length;

    if (storedTimeline.length > 0 && !unreadable && status === rawStatus) {
        return { ...r, status, updatedAt, comments };
    }

    const legacyActor: ReferralActor = {
        userId: 'legacy',
        name: r.referredBy || 'Unknown',
        role: 'SYSTEM',
        facilityId: r.fromFacilityId,
        facilityName: r.fromFacilityName,
    };
    const timeline: ReferralEvent[] = [
        { id: `${r.id}:legacy:create`, action: 'CREATE', fromStatus: null, toStatus: 'CREATED', at: referredAt, actor: legacyActor },
    ];
    // A referral still CREATED was never sent; its timeline must not say it was.
    if (status !== 'CREATED') {
        timeline.push({ id: `${r.id}:legacy:send`, action: 'SEND', fromStatus: 'CREATED', toStatus: 'SENT', at: referredAt, actor: legacyActor });
    }
    const action = REBUILT_LAST_STEP[status];
    if (action) {
        const at = new Date(r.completedAt ?? r.lastUpdatedAt ?? r.inTransitAt ?? referredAt).toISOString();
        timeline.push({
            id: `${r.id}:legacy:${action.toLowerCase()}`,
            action,
            fromStatus: 'SENT',
            toStatus: status,
            at,
            actor: { ...legacyActor, facilityId: r.toFacilityId, facilityName: r.toFacilityName },
            note: 'From before the history was kept, so the steps in between were not captured.',
        });
    }
    if (unreadable) {
        const last = timeline.length - 1;
        timeline[last] = {
            ...timeline[last],
            note: 'Rebuilt from a record in another format. Its earlier steps and messages could not be read.',
        };
    }

    return {
        ...r,
        status,
        updatedAt,
        timeline,
        comments,
        ...(rawStatus === 'IN_TRANSIT' && !r.inTransitAt ? { inTransitAt: updatedAt } : {}),
        ...(status === 'REJECTED' && !r.rejection
            ? {
                rejection: {
                    code: 'OTHER' as const,
                    detail: 'Recorded before rejection reasons were required',
                    at: updatedAt,
                    byName: 'Unknown',
                    facilityId: r.toFacilityId,
                    facilityName: r.toFacilityName,
                },
            }
            : {}),
    };
}

/**
 * A step normalizeReferral rebuilt for a pre-lifecycle record (no real author)
 * — exactly as it builds one: its id, action, statuses and facility. Anything
 * else that merely looks rebuilt (a `:legacy:` id, a "legacy" actor) is judged
 * like any other event, and fails as an automatic step the clock never takes.
 */
export function isRebuiltLegacyEvent(ref: ReferralRecord, event: ReferralEvent): boolean {
    if (event.actor.userId !== 'legacy' || event.actor.role !== 'SYSTEM') return false;
    const base = `${ref.id}:legacy:`;
    if (event.id === `${base}create`) {
        return event.action === 'CREATE' && event.fromStatus === null && event.toStatus === 'CREATED' && event.actor.facilityId === ref.fromFacilityId;
    }
    if (event.id === `${base}send`) {
        return event.action === 'SEND' && event.fromStatus === 'CREATED' && event.toStatus === 'SENT' && event.actor.facilityId === ref.fromFacilityId;
    }
    const last = REBUILT_LAST_STEP[event.toStatus];
    return Boolean(last) && event.id === `${base}${last!.toLowerCase()}` && event.action === last
        && event.fromStatus === 'SENT' && event.actor.facilityId === ref.toFacilityId;
}

/** Steps that move the status (not the ones that record something at the same status). */
const movesStatus = (e: ReferralEvent) => Boolean(ACTION_RULES[e.action]) && ACTION_RULES[e.action].to !== 'SAME';

/**
 * The status a timeline's steps lead to: the longest run of status-changing
 * steps from the CREATE, each starting at the status the one before ended on.
 * Followed by status, not by time — each step's time is its own device's clock,
 * so a receiving phone a few minutes slow would otherwise put its "opened"
 * before the "sent". Two answers made at once from the same status (an accept
 * on one phone, a reject on another) leave a branch; the longer run wins, then
 * the one whose last step is later. Null when no run starts (no CREATE).
 */
export function statusFromTimeline(timeline: readonly ReferralEvent[]): ReferralStatus | null {
    const moves = timeline.filter(movesStatus).filter(e => e.toStatus === ACTION_RULES[e.action].to);
    const used = new Set<number>();
    let best: { length: number; end: ReferralStatus | null; lastAt: number } = { length: 0, end: null, lastAt: -Infinity };
    // Histories are a few dozen steps; the budget only stops a crafted tangle.
    let budget = 20_000;
    const walk = (status: ReferralStatus | null, length: number, lastAt: number) => {
        if (--budget < 0) return;
        let extended = false;
        const tried = new Set<string>();
        for (let i = 0; i < moves.length; i++) {
            const e = moves[i];
            // Two steps making the same move (a SEND recorded on both sides) are one choice.
            if (used.has(i) || e.fromStatus !== status || tried.has(`${e.action}>${e.toStatus}`)) continue;
            tried.add(`${e.action}>${e.toStatus}`);
            extended = true;
            used.add(i);
            walk(e.toStatus, length + 1, Date.parse(e.at) || 0);
            used.delete(i);
        }
        if (!extended && (length > best.length || (length === best.length && lastAt > best.lastAt))) best = { length, end: status, lastAt };
    };
    walk(null, 0, -Infinity);
    return best.length > 0 ? best.end : null;
}

/** Fields fixed when a referral is raised: no later step changes them (createReferral sets them, applyAction never does). */
const FIXED_AT_CREATION = [
    'patientId', 'patientName', 'patientAge', 'patientGender', 'fromFacilityId', 'fromFacilityName',
    'priority', 'reason', 'clinicalSummary', 'vitalsAtReferral', 'transportMode', 'parentReferralId', 'referredByUserId', 'replyKey',
] as const;

/** JSON with sorted keys, so two copies of the same vitals compare equal whatever order their keys arrived in. */
function stable(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map(v => stable(v) ?? 'null').join(',')}]`;
    const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
}

// ── relay-side checking ──────────────────────────────────────────────────────

/**
 * Check lifecycle events another device published. Used by the mesh relay,
 * so an event forged with a role that lacks the right — an ANM "accepting" her
 * own referral — is refused at the network rather than landing on every peer.
 *
 * `known` is the relay's last copy, or undefined if it has none. Every event
 * the relay has not seen is judged — for a new referral that is all of them,
 * so a forged CREATE cannot hide behind a legitimate last step.
 *
 * Every step must also follow from the history: a referral starts with one
 * CREATE; any other step starts at a status an earlier status-changing step
 * reached and ends where its rule says; and the referral's own status must be
 * one its steps reached. So a clock step cannot stand in for a referral that
 * was never raised, nor carry it to a status nobody moved it to.
 *
 * For a referral the relay holds, what was fixed at raising (patient, sending
 * facility, priority, reason) cannot change, and the receiving facility
 * changes only through a re-routing in the same publish. Receiving-side steps
 * are judged against the relay's receiver, not the one the publisher wrote.
 *
 * Steps normalizeReferral rebuilt for a pre-lifecycle record have no real
 * author, so their roles are not judged here; whether the relay takes them at
 * all is its own rule (server/relay/app.ts).
 */
export function verifyPublishedReferral(known: ReferralRecord | undefined, published: ReferralRecord): { ok: true } | Refusal {
    const ref = normalizeReferral(published);
    if (!ref.timeline.length) return refuse('INVALID', 'Referral has no timeline');
    const held = known ? normalizeReferral(known) : undefined;
    const knownById = new Map((held?.timeline ?? []).map(e => [e.id, e] as const));
    const fresh = ref.timeline.filter(e => !knownById.has(e.id));
    // The relay keeps its own copy of a step it already has.
    const timeline = [...knownById.values(), ...fresh];

    if (held) {
        for (const field of FIXED_AT_CREATION) {
            if (stable(ref[field]) !== stable(held[field])) {
                return refuse('INVALID', `The referral's ${field} is fixed when it is raised and cannot be changed`);
            }
        }
    }

    // Who has been the receiver. For a referral the relay holds, its own record
    // decides, unless this publish re-routes it.
    const reroutes = fresh.filter(e => e.action === 'REROUTE');
    const historyIds = (r: ReferralRecord) => (r.routeHistory ?? []).map(h => h.facilityId);
    let sides: Pick<ReferralRecord, 'fromFacilityId' | 'toFacilityId' | 'routeHistory'> = ref;
    if (held && reroutes.length === 0) {
        sides = held;
        // A copy that predates a re-routing the relay holds is only behind; one
        // that has every re-routing and still names another receiver is not.
        const behind = held.timeline.some(e => e.action === 'REROUTE' && !ref.timeline.some(x => x.id === e.id));
        if (!behind && (ref.toFacilityId !== held.toFacilityId || JSON.stringify(historyIds(ref)) !== JSON.stringify(historyIds(held)))) {
            return refuse('INVALID', 'The receiving facility changes only by re-routing the referral');
        }
    } else if (held) {
        const before = historyIds(held), after = historyIds(ref);
        const extends_ = after.length === before.length + reroutes.length && before.every((id, i) => after[i] === id) && after[before.length] === held.toFacilityId;
        if (!extends_ || ref.toFacilityId === ref.fromFacilityId) return refuse('INVALID', 'The re-routing history does not follow from the referral\'s');
    } else if (historyIds(ref).length !== ref.timeline.filter(e => e.action === 'REROUTE').length) {
        return refuse('INVALID', 'The re-routing history does not match the referral\'s steps');
    }

    const creates = timeline.filter(e => e.action === 'CREATE');
    if (!held && creates.length !== 1) return refuse('INVALID', creates.length ? 'A referral is raised only once' : 'A referral the network has not seen must start with its CREATE');
    if (held && fresh.some(e => e.action === 'CREATE')) return refuse('INVALID', 'A referral is raised only once');
    // Statuses some status-changing step reached. A step that records something
    // without moving the status (an escalation, say) reaches nothing new.
    const reached = new Set(timeline.filter(movesStatus).map(e => e.toStatus));

    for (const event of fresh) {
        const rule = ACTION_RULES[event.action];
        if (!rule) return refuse('INVALID', `Unknown action ${event.action}`);
        if (event.action === 'CREATE') {
            if (event.fromStatus !== null || event.toStatus !== 'CREATED') return refuse('ILLEGAL_TRANSITION', 'A CREATE starts the referral at CREATED');
        } else {
            if (event.fromStatus === null || !reached.has(event.fromStatus)) {
                return refuse('ILLEGAL_TRANSITION', `${event.action} from ${event.fromStatus ?? 'nothing'} does not follow from the referral's steps`);
            }
            const to = rule.to === 'SAME' ? event.fromStatus : rule.to;
            if (event.toStatus !== to) return refuse('ILLEGAL_TRANSITION', `${event.action} ends at ${to}, not ${event.toStatus}`);
        }
        if (isRebuiltLegacyEvent(ref, event)) continue;
        if (event.fromStatus !== null && !rule.from.includes(event.fromStatus)) {
            return refuse('ILLEGAL_TRANSITION', `${event.action} from ${event.fromStatus} is not allowed`);
        }
        if (event.action === 'REPORT') {
            const problem = reportProblem(event.report, event.actor);
            if (problem) return refuse('INVALID', problem);
            if (typeof event.report!.about !== 'string') return refuse('INVALID', 'A report names the facility it is about');
        } else if (event.report !== undefined) {
            return refuse('INVALID', `${event.action} carries no report`);
        }
        if (event.action === 'REROUTE' && event.fromStatus !== 'REJECTED' && !timeline.some(e => e.action === 'REPORT' && e.report?.code === 'CANNOT_TAKE')) {
            return refuse('ILLEGAL_TRANSITION', 'A referral is re-routed after the receiving facility declines it');
        }
        if (event.actor.role === 'SLIP') {
            if (event.action !== 'REPORT') return refuse('FORBIDDEN', `${event.action} cannot be done from the slip`);
            continue;
        }
        if (event.actor.role === 'SYSTEM') {
            if (!SYSTEM_MAY.includes(event.action) || rule.side !== 'SYSTEM') return refuse('FORBIDDEN', `${event.action} cannot be automatic`);
            continue;
        }
        if (!rule.permission || !can(event.actor.role as StaffRole, rule.permission)) {
            return refuse('FORBIDDEN', `${event.actor.role} may not ${ACTION_LABELS[event.action].toLowerCase()}`);
        }
        const fid = event.actor.facilityId;
        const receiverSide = fid === sides.toFacilityId || Boolean(sides.routeHistory?.some(h => h.facilityId === fid));
        const sideOk = rule.side === 'SENDER' ? fid === sides.fromFacilityId : receiverSide;
        if (!sideOk) return refuse('WRONG_FACILITY', `${event.actor.name} is not at the facility that may ${ACTION_LABELS[event.action].toLowerCase()}`);
    }
    if (!reached.has(ref.status)) return refuse('INVALID', `No step in the referral's history moved it to ${ref.status}`);

    const knownComments = new Set(known?.comments.map(c => c.id) ?? []);
    for (const c of ref.comments.filter(c => !knownComments.has(c.id))) {
        if (c.actor.role === 'SYSTEM' || c.actor.role === 'SLIP' || !can(c.actor.role, 'referral:comment')) {
            return refuse('FORBIDDEN', `${c.actor.role} may not comment on referrals`);
        }
    }
    return { ok: true };
}
