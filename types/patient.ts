/**
 * NalamMesh Data Models — Rural Public Healthcare
 * ABDM/FHIR-compliant patient & clinical structures for tiered care */

import type {
    ReferralStatus,
    ReferralEvent,
    ReferralComment,
    TreatmentNote,
    ReferralRejection,
    RouteHistoryEntry,
    BedReservation,
    CapacityOverride,
    EmergencyEscalation,
} from './referral';
import type { WardType } from './resources';
import type { DataConsent } from '../lib/consent/dataConsent';
import type { TriageReview } from '../lib/pilot/triageReview';

export type TriageStatus = 'RED' | 'YELLOW' | 'GREEN';
export type TriagePriority = 'EMERGENCY' | 'URGENT' | 'SEMI_URGENT' | 'ROUTINE';

export type FacilityType = 'SC' | 'PHC' | 'CHC' | 'SDH' | 'DH';

export interface Vitals {
    spo2: number;            // Oxygen saturation (%)
    heartRate: number;       // BPM (Pulse)
    bloodPressure?: {
        systolic: number;
        diastolic: number;
    };
    temperature?: number;    // °F (Normal: 98.6)
    respiratoryRate?: number;// Breaths/min (Normal: 12-20)
    bloodGlucose?: number;   // mg/dL (Normal Fasting: 70-100, Random: <140)
    weight?: number;         // kg
    consciousness?: 'ALERT' | 'VOICE' | 'PAIN' | 'UNRESPONSIVE';
    injuryType: string;      // Chief complaint / symptoms / notes
    isPregnant?: boolean;
    gestationalWeeks?: number;
    /** Delivered in the last 42 days. */
    recentDelivery?: boolean;
    childAgeMonths?: number;
    /**
     * Age in completed years, so pulse, breathing and blood pressure are judged
     * against limits for the patient's age (lib/triage/readings.ts vitalLimits).
     */
    ageYears?: number;
    /**
     * Readings the worker could not take (no working oximeter, no cuff that
     * fits). Such a reading is absent — `spo2` is 0, the others are left out —
     * and triage can then never come out GREEN on the vitals alone.
     */
    notMeasured?: Array<'spo2' | 'bloodPressure' | 'respiratoryRate'>;
    /** Danger signs the worker ticked (lib/triage/dangerSigns.ts). */
    dangerSigns?: import('@/lib/triage/dangerSigns').DangerSignId[];
}

export interface GPSLocation {
    lat: number;
    lng: number;
    accuracy?: number;
}

export interface PrescriptionItem {
    id: string;
    medicine: string;
    dosage: string;          // e.g. "500mg"
    frequency: string;       // e.g. "1-0-1 (Twice daily)"
    duration: string;        // e.g. "5 days"
    instructions?: string;   // e.g. "After food"
    dispensed: boolean;
}

export interface HighRiskFlag {
    type: 'MATERNAL' | 'CHILD_U5' | 'NCD_DIABETES' | 'NCD_HYPERTENSION' | 'TB' | 'MALNUTRITION' | 'OTHER';
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    identifiedDate: Date | string;
    nextFollowUpDate: Date | string;
    notes?: string;
    overdueDays?: number;
    /** When a health worker last recorded a follow-up visit for this flag (lib/followup/recall.ts). */
    lastVisitAt?: Date | string;
}

export interface VisitRecord {
    visitId: string;
    patientId: string;
    facilityId: string;
    facilityName: string;
    facilityType: FacilityType;
    date: Date | string;
    chiefComplaint: string;
    vitals: Vitals;
    triageStatus: TriageStatus;
    diagnosis?: string;
    prescription?: PrescriptionItem[];
    referralId?: string;
    teleconsultId?: string;
    attendingStaff: string;
    followUpDate?: Date | string;
    notes?: string;
}

export interface ReferralRecord {
    id: string;
    patientId: string;
    patientName: string;
    patientAge: number;
    patientGender: 'M' | 'F' | 'O';
    fromFacilityId: string;
    fromFacilityName: string;
    fromFacilityType: FacilityType;
    toFacilityId: string;
    toFacilityName: string;
    toFacilityType: FacilityType;
    reason: string;
    /** Urgency as the spec names it: Routine / Urgent / Emergency. */
    priority: TriagePriority;
    status: ReferralStatus;
    referredBy: string;
    referredByUserId?: string;
    referredAt: Date | string;
    /** Last change of any kind; the merge rule and the relay cache order by it. */
    updatedAt: string;
    transportMode: 'AMBULANCE_108' | 'AMBULANCE_102' | 'SELF' | 'PUBLIC_TRANSPORT';
    ambulanceVehicleNo?: string;
    clinicalSummary?: string;
    notes?: string;
    /** Vitals as recorded on the referral form, so the receiver is not reading today's values as the referral's. */
    vitalsAtReferral?: Vitals;

    // Lifecycle — every status change is an event, with who and when.
    timeline: ReferralEvent[];
    comments: ReferralComment[];
    treatmentNotes?: TreatmentNote[];
    sentVia?: 'RELAY' | 'LOCAL_PEER';
    /**
     * Made with the referral and printed on its slip: whoever holds the slip
     * may answer it without an account (lib/referrals/replyLink.ts). Absent on
     * referrals raised before December 2026.
     */
    replyKey?: string;
    /**
     * Read from the QR code on the patient's slip (lib/referrals/slip.ts), and
     * the sender's own copy has not arrived yet: long text may be cut short.
     */
    fromSlip?: boolean;
    deliveredAt?: string;       // "Seen by PHC at [time]"
    acknowledgedAt?: string;
    acceptedAt?: string;
    rejectedAt?: string;
    arrivedAt?: string;
    admittedAt?: string;
    dischargedAt?: string;
    /** Kept from before the lifecycle rework; set on discharge so older readers still see a close. */
    completedAt?: Date | string;

    rejection?: ReferralRejection;
    routeHistory?: RouteHistoryEntry[];
    reservation?: BedReservation;
    /** The ward the patient was admitted to, so discharge frees the same one. */
    admittedWard?: WardType;
    capacityOverride?: CapacityOverride;
    escalation?: EmergencyEscalation;
    /** Set on a PHC referral the MO escalated onward, and on the onward one. */
    onwardReferralId?: string;
    parentReferralId?: string;

    // Transport telemetry — set when the sender dispatches the patient, so the
    // receiver sees real elapsed time rather than a static "in transit" label.
    inTransitAt?: Date | string;
    lastUpdatedAt?: Date | string;
    etaMinutes?: number;
}

export interface Patient {
    id: string;              // UUID
    abhaId?: string;         // ABDM Health ID e.g. 14-digit ABHA
    aadhaarLast4?: string;
    name: string;
    age: number;
    gender: 'M' | 'F' | 'O';
    phone?: string;
    village: string;
    tehsil: string;
    district: string;
    state?: string;
    languagePreference?: 'en' | 'hi' | 'mr';

    // Current State & Vitals
    vitals: Vitals;
    triageStatus: TriageStatus;
    triagePriority?: TriagePriority;
    /** The clinician's own acuity beside the tool's, one per triage reviewed (lib/pilot/triageReview.ts). */
    triageReviews?: TriageReview[];
    transportStatus?: 'PENDING' | 'IN_TRANSIT' | 'COMPLETED';

    // Longitudinal History
    visits?: VisitRecord[];
    activeReferral?: ReferralRecord;
    highRiskFlags?: HighRiskFlag[];

    // Sync & Audit
    gps: GPSLocation;
    isSynced: boolean;
    /**
     * When the patient was registered, or last registered again: OPD, the
     * referral form and the Emergency screen reset it when a returning patient
     * is seen for a new episode. Other edits (consent, a clinician's triage, a
     * follow-up visit) leave it alone. Which copy is newer is decided by
     * `updatedAt`, never by this.
     */
    timestamp: Date | string;
    /** When the record last changed on any device (lib/sync/patientVersion.ts). Absent on records from older builds. */
    updatedAt?: string;
    chw_id?: string;         // ASHA / ANM Worker ID
    chw_name?: string;
    /** The facility whose worker registered this patient — the basis of facility scoping. */
    registeredAtFacilityId?: string;
    /** The data notice given and the basis for processing (lib/consent/dataConsent.ts). Absent on records made before this step. */
    dataConsent?: DataConsent;
    notes?: string;
    arScanUrl?: string;
}

export interface MeshNode {
    nodeId: string;
    name: string;
    gps: GPSLocation;
    isOnline: boolean;
    lastSeen: Date;
    signalStrength: number;  // 0-100
}

export interface SyncQueueItem {
    id: string;
    patientId: string;
    entityType?: 'PATIENT' | 'VISIT' | 'REFERRAL' | 'QUEUE' | 'APPOINTMENT' | 'MEDICINE' | 'DIAGNOSTIC' | 'MAINTENANCE' | 'RESOURCES';
    data: any;
    retryCount: number;
    /**
     * When the change was made on this device — not when it was uploaded.
     *
     * The cloud resolves conflicts last-write-wins on this value, so it has to be
     * the moment the worker recorded the change. A device that was offline for a
     * day and reconnects then carries an honestly old timestamp, and the cloud
     * keeps the newer copy instead of being overwritten by the replay.
     */
    createdAt: Date | string;
    /**
     * Names this one change. The outbox settles an item (removes it once
     * uploaded, or stores its retry count) only while the queued change is still
     * this one: an edit queued while the upload was on its way replaces it.
     * Absent on items queued by older builds, which are compared by createdAt.
     */
    changeId?: string;
    /** Earliest time the outbox may retry this item (exponential backoff). */
    nextAttemptAt?: string;
    /** Last failure reason, kept so a stuck item can be explained rather than guessed at. */
    lastError?: string;
    /**
     * Set when the cloud refused the record outright (a schema mismatch, say).
     * Such an item is skipped so it cannot block the records behind it, but it
     * is never deleted: a refusal is usually a bug in this app, and deleting
     * the record would destroy the evidence and the patient's hand-off with it.
     * Cleared on app start, so a fixed build retries it.
     */
    blockedReason?: string;
    /** True while blockedReason is set: the reason stays sealed, this stays readable for the counts. */
    blocked?: boolean;
    /**
     * When this record first had a change waiting here. Kept as later changes
     * replace the queued one (createdAt is the latest change's time), so the
     * unsent warning and the device check-in measure how long the record has
     * been on this device only.
     */
    waitingSince?: string;
}
