"""
Request and response contracts.

Kept separate from the table models so the wire format can evolve without
forcing a schema migration, and so FastAPI's generated OpenAPI docs describe
exactly what a caller should send.
"""

import os
from datetime import datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

# Imported for its side effect: backend/.env is loaded before the read below.
from . import env  # noqa: F401
from .models import FacilityTier, ReferralStatus, TriagePriority


def _positive_int_env(name: str, default: int) -> int:
    try:
        value = int(os.environ.get(name, "").strip() or default)
    except ValueError:
        return default
    return value if value > 0 else default


MAX_CONTEXT_CHARS = _positive_int_env("CHAT_MAX_CONTEXT_CHARS", 32_000)


# ───────────────────────────── ingest ─────────────────────────────

class FacilityIn(BaseModel):
    id: str = Field(examples=["phc-block-a"])
    name: str = Field(examples=["Primary Health Centre, Dhandarphal"])
    tier: FacilityTier = Field(examples=["PHC"])
    block: Optional[str] = Field(default=None, examples=["Dhandarphal"])
    beds_total: int = Field(default=0, ge=0, examples=[10])
    beds_occupied: int = Field(default=0, ge=0, examples=[6])


class EncounterIn(BaseModel):
    """
    A reportable encounter. Note the absence of identifying fields — the district
    receives counts and categories, never who the patient was.
    """

    id: str = Field(examples=["enc-2026-09-22-0001"])
    facility_id: str = Field(examples=["phc-block-a"])
    occurred_at: datetime = Field(examples=["2026-09-22T09:30:00"])
    priority: TriagePriority = Field(examples=["RED"])
    age_band: Optional[str] = Field(default=None, examples=["18-45"])
    is_maternal: bool = Field(default=False, examples=[True])
    is_under_five: bool = Field(default=False, examples=[False])


class ReferralIn(BaseModel):
    id: str = Field(examples=["ref-2026-0891"])
    from_facility_id: str = Field(examples=["phc-block-a"])
    to_facility_id: str = Field(examples=["dh-district"])
    status: ReferralStatus = Field(examples=["IN_TRANSIT"])
    priority: TriagePriority = Field(examples=["RED"])
    raised_at: datetime = Field(examples=["2026-09-22T09:35:00"])
    dispatched_at: Optional[datetime] = Field(default=None, examples=["2026-09-22T09:50:00"])
    completed_at: Optional[datetime] = None


class IngestReceipt(BaseModel):
    accepted: bool
    id: str
    kind: str
    duplicate: bool = False
    updated: bool = False


# ───────────────────────────── reporting ─────────────────────────────

class TriageBreakdown(BaseModel):
    red: int
    yellow: int
    green: int


class TierBreakdown(BaseModel):
    tier: FacilityTier
    facilities: int
    encounters: int


class DistrictSummary(BaseModel):
    window_days: int
    facilities_reporting: int
    encounters: int
    triage: TriageBreakdown
    maternal_encounters: int
    under_five_encounters: int
    referrals_raised: int
    referrals_completed: int
    median_transit_minutes: Optional[float] = Field(
        default=None,
        description="None when no referral in the window recorded a real dispatch time.",
    )
    bed_occupancy_pct: Optional[float] = Field(
        default=None, description="None when no facility has reported bed capacity."
    )
    tiers: List[TierBreakdown]


# ───────────────────────────── chat assistant ─────────────────────────────

class ChatIn(BaseModel):
    """
    A health worker's question, plus the grounding brief the client rendered
    from its own facility/threshold/scheme data. The backend never has its own
    copy of that data — it only relays it to the model — so the brief is what
    keeps the cloud answer from drifting away from what the app itself says.
    """

    # The caps are what keep this endpoint from being a free model proxy: every
    # character here is a token billed to the department's key. The question
    # box in the widget stops at the same 1000; the brief the app renders is
    # about 8,300 characters for the seven-facility district, so 32,000 leaves
    # room for a larger facility list (CHAT_MAX_CONTEXT_CHARS raises it).
    question: str = Field(
        min_length=1, max_length=1000,
        examples=["Where do I refer a RED case if the CHC has no beds free?"],
    )
    context: str = Field(
        max_length=MAX_CONTEXT_CHARS,
        examples=["REFERRAL PATHWAY: SC → PHC → CHC → SDH → DH\n..."],
    )
    role: Optional[str] = Field(default=None, max_length=40, examples=["ASHA"])
    language: str = Field(default="en", pattern=r"^(en|hi|mr)$", examples=["en"])


class ChatOut(BaseModel):
    answer: str
    model: str


class FacilityScorecard(BaseModel):
    facility_id: str
    name: str
    tier: FacilityTier
    window_days: int
    encounters: int
    red_cases: int
    referrals_out: int
    referral_rate_pct: Optional[float] = Field(
        default=None, description="None when the facility reported no encounters."
    )
    bed_occupancy_pct: Optional[float] = None
    last_reported_at: Optional[datetime] = None


# ───────────────────────── clinical records (pre-arrival) ─────────────────────

class PatientRecordIn(BaseModel):
    """
    A full patient record, uploaded so a receiving facility can prepare.

    `payload` is the record verbatim from the device. The named fields beside it
    are a projection the service queries on — they are not a second source of
    truth, and on conflict the payload wins.
    """

    id: str = Field(examples=["pat-7f3a"])
    name: str = Field(examples=["Sunita Wakchaure"])
    # Float, not int: an infant's age is recorded in fractions of a year on the
    # device ("1.5y"), and paediatric emergencies are exactly the referrals this
    # service must not refuse. The value is a projection for querying — the
    # payload carries whatever the device holds.
    age: float = Field(ge=0, le=130, examples=[27, 1.5])
    gender: str = Field(examples=["F"])
    facility_id: Optional[str] = Field(default=None, examples=["phc-bhamragad"])
    triage_priority: Optional[TriagePriority] = Field(default=None, examples=["RED"])
    updated_at: datetime = Field(examples=["2026-09-23T09:30:00"])
    payload: dict = Field(description="The record as the device holds it")


class CareReferralIn(BaseModel):
    """A referral with enough clinical context for the receiving team to act on."""

    id: str = Field(examples=["ref-2026-0891"])
    patient_id: str = Field(examples=["pat-7f3a"])
    from_facility_id: str = Field(examples=["phc-bhamragad"])
    to_facility_id: str = Field(examples=["dh-district"])
    status: ReferralStatus = Field(examples=["IN_TRANSIT"])
    priority: TriagePriority = Field(examples=["RED"])
    reason: Optional[str] = Field(default=None, examples=["Severe pre-eclampsia"])
    clinical_summary: Optional[str] = Field(default=None)
    transport_mode: Optional[str] = Field(default=None, examples=["AMBULANCE_102"])
    eta_minutes: Optional[int] = Field(default=None, ge=0, examples=[14])
    raised_at: datetime = Field(examples=["2026-09-23T09:35:00"])
    updated_at: datetime = Field(examples=["2026-09-23T09:41:00"])
    payload: dict = Field(description="The referral as the device holds it")


class IncomingCase(BaseModel):
    """
    One patient en route to the querying facility.

    `patient` is None when the referral arrived before the record did — the two
    upload independently, and a half-arrived pair must still show the receiving
    team that someone is coming rather than being hidden until both land.
    """

    referral: dict
    patient: Optional[dict] = None
    eta_minutes: Optional[int] = None
    raised_at: datetime
    priority: TriagePriority
    status: ReferralStatus


class IncomingList(BaseModel):
    facility_id: str
    count: int
    cases: List[IncomingCase]


# ───────────────────────── store inspection ─────────────────────────
# Read-only views of the record-sync tables, for the Data verification screen.
#
# Every other reporting response is a rollup: counts, rates, a board filtered to
# one facility. This one is deliberately raw. Its whole job is to let somebody
# standing in front of the app confirm that the row they captured on a device
# with the network off is now sitting in the district store, byte for byte — a
# claim that a summary figure can never actually settle.


class StoredPatient(BaseModel):
    """One row of patient_records, with the device's own JSON alongside it."""

    id: str
    name: str
    age: float
    gender: str
    facility_id: Optional[str] = None
    triage_priority: Optional[TriagePriority] = None
    updated_at: datetime
    received_at: datetime
    # The projection columns above are what the service queries on; this is what
    # the device actually sent. Showing both is the point: it demonstrates that
    # nothing was reshaped in transit.
    payload: dict


class StoredReferral(BaseModel):
    """One row of care_referrals, with the device's own JSON alongside it."""

    id: str
    patient_id: str
    from_facility_id: str
    to_facility_id: str
    status: ReferralStatus
    priority: TriagePriority
    reason: Optional[str] = None
    eta_minutes: Optional[int] = None
    raised_at: datetime
    updated_at: datetime
    received_at: datetime
    payload: dict


class StoreDump(BaseModel):
    """
    What the district store is holding right now.

    `*_total` is the true table depth and `*_shown` is how many rows came back,
    so a truncated view reports itself instead of quietly looking like an empty
    or half-full store.
    """

    generated_at: datetime
    limit: int
    patient_records_total: int
    patient_records_shown: int
    care_referrals_total: int
    care_referrals_shown: int
    patient_records: List[StoredPatient]
    care_referrals: List[StoredReferral]


# ───────────────────────────── accountability ─────────────────────────────

class AccessLogEntry(BaseModel):
    at: datetime
    user_id: Optional[str] = None
    role: Optional[str] = None
    facility_id: Optional[str] = None
    method: str
    path: str
    query: Optional[str] = None
    status: int
    detail: Optional[str] = None
    client: Optional[str] = None


class AccessLogPage(BaseModel):
    count: int
    entries: List[AccessLogEntry]


class StoreRecordsPage(BaseModel):
    """
    One page of every stored patient record or care referral, as the devices
    sent them — what the pilot measures are computed from, so they cover the
    whole district store rather than what one device happened to receive.
    """

    table: Literal["patient_records", "care_referrals"]
    total: int
    offset: int
    count: int
    records: List[dict]


class FacilityPatients(BaseModel):
    """One page of a facility's patient records, to restore a replacement device."""

    facility_id: str
    total: int
    offset: int
    count: int
    ids: List[str]
    # Empty when ids_only was asked for.
    patients: List[dict]


# ─────────────────── a facility's working records ───────────────────

# The kinds of facility working record the service holds. "resource" is a
# facility's bed and equipment report: one per facility, keyed by its id.
FacilityRecordKind = Literal["queue", "appointment", "stock", "diagnostic", "ticket", "resource"]


class FacilityRecordIn(BaseModel):
    """
    A facility working record, as the device holds it: a queue token, an
    appointment, a medicine stock line, a diagnostic order, a maintenance ticket,
    or the facility's bed and equipment report.

    Same contract as PatientRecordIn: `payload` is the record verbatim, the
    fields beside it are what the service files and orders it by, and
    `updated_at` is when the change was made on the device, which decides
    whether an arriving copy replaces the stored one.
    """

    kind: FacilityRecordKind
    id: str = Field(min_length=1, max_length=200, examples=["tok-7f3a"])
    facility_id: str = Field(min_length=1, max_length=100, examples=["phc-bhamragad"])
    updated_at: datetime = Field(examples=["2026-12-21T09:30:00"])
    payload: dict = Field(description="The record as the device holds it")

    @model_validator(mode="after")
    def _says_whose_it_is(self):
        # A bed report is the facility's own: keyed by it, so "resource:phc-a"
        # can never be filed under phc-b, which would let phc-b's staff write it.
        if self.kind == "resource" and self.id != self.facility_id:
            raise ValueError("a bed and equipment report's id is its facility's id")
        # The record itself says which it is and whose, and must say the same as
        # the fields a replacement device restores by, or one facility's device
        # would be handed a record that names another.
        named_id = self.payload.get("id")
        if named_id is not None and named_id != self.id:
            raise ValueError("payload.id does not match id")
        named_facility = self.payload.get("facilityId")
        if named_facility is not None and named_facility != self.facility_id:
            raise ValueError("payload.facilityId does not match facility_id")
        return self


class FacilityRecordsPage(BaseModel):
    """One page of a facility's working records of one kind, to restore a replacement device."""

    kind: FacilityRecordKind
    facility_id: str
    total: int
    offset: int
    count: int
    ids: List[str]
    # When each of `ids` last changed on a device, in the same order: a device
    # restores a record it already holds only when the copy here is newer.
    updated_at: List[datetime]
    # Empty when ids_only was asked for.
    records: List[dict]


# ───────────────────────────── device check-ins ─────────────────────────────

class DeviceHeartbeatIn(BaseModel):
    """
    What a device reports about itself: counts and times, never records.

    The facility and user are taken from the session token, not from here.
    """

    device_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9-]+$")
    pending: int = Field(ge=0, le=1_000_000, description="Records waiting to upload")
    blocked: int = Field(default=0, ge=0, le=1_000_000, description="Records the service refused, kept on the device")
    oldest_pending_at: Optional[datetime] = Field(default=None, description="When the oldest waiting record was made")
    last_upload_at: Optional[datetime] = Field(default=None, description="When this device last uploaded a record")
    encrypted: Optional[bool] = Field(default=None, description="Records encrypted at rest with the app's own key")
    recoverable: Optional[bool] = Field(default=None, description="The relay holds a recovery copy of the device's records key")
    app_version: Optional[str] = Field(default=None, max_length=40)
    device_secret: str = Field(min_length=32, max_length=128, pattern=r"^[0-9a-f]+$",
                               description="Proves the check-in comes from the device that first used this id")


class DeviceStatusOut(BaseModel):
    device_id: str
    facility_id: Optional[str] = None
    user_id: Optional[str] = None
    role: Optional[str] = None
    pending: int
    blocked: int
    oldest_pending_at: Optional[datetime] = None
    last_upload_at: Optional[datetime] = None
    encrypted: Optional[bool] = None
    recoverable: Optional[bool] = None
    app_version: Optional[str] = None
    reported_at: datetime
    # Not heard from within quiet_hours: lost, broken, switched off or out of signal.
    quiet: bool


class DeviceList(BaseModel):
    generated_at: datetime
    quiet_hours: int
    facility_id: Optional[str] = None
    count: int
    devices: List[DeviceStatusOut]


# ───────────────────────── district totals, from the records ─────────────────────────

class DistrictTriage(BaseModel):
    red: int
    yellow: int
    green: int
    unrecorded: int


class DistrictDangerSigns(BaseModel):
    """Mirrors computeDangerSignTelemetry in lib/analytics/facilityMetrics.ts."""

    detected: int
    escalated: int
    reached_definitive_care: int
    awaiting_escalation: int
    in_transit: int
    escalation_rate: int
    completion_rate: int


class DistrictQueue(BaseModel):
    waiting: int
    consulted: int
    avg_wait_minutes: Optional[int] = Field(default=None, description="None when no consulted token has both times")


class DistrictMedicines(BaseModel):
    essential_lines: int
    adequate: int
    availability_pct: Optional[int] = Field(default=None, description="None when no essential line is held")


class DistrictActivity(BaseModel):
    registrations: int
    visits: int
    referrals_raised: int


class DistrictDevices(BaseModel):
    reporting: int
    quiet: int
    unsent_records: int
    unsent_on_quiet_devices: int
    oldest_unsent_at: Optional[datetime] = None
    unencrypted: int


class DistrictRecordCounts(BaseModel):
    patients: int
    referrals: int
    queue_tokens: int
    stock_lines: int
    appointments: int


class FacilityOverviewRow(BaseModel):
    facility_id: str
    patients: int
    red: int
    high_risk: int
    referrals_out: int
    referrals_in: int
    open_referrals_in: int
    queue_waiting: int
    avg_wait_minutes: Optional[int] = None
    essential_medicines_pct: Optional[int] = None
    devices: int
    quiet_devices: int
    unsent_records: int
    last_received_at: Optional[datetime] = None


class DistrictOverview(BaseModel):
    """
    District totals computed by the district service from every record the
    devices uploaded — not from what one device happened to receive. The
    figures follow the same rules as the command centre's own (see
    backend/app/district.py, checked against the app's code by
    scripts/verify-district-overview.mts).
    """

    generated_at: datetime
    window_days: int
    records_through: Optional[datetime] = Field(default=None, description="When the newest record here arrived")
    records: DistrictRecordCounts
    triage: DistrictTriage
    high_risk_patients: int
    maternal_high_risk: int
    maternal_followup_on_schedule: int = 0
    maternal_followup_on_schedule_pct: Optional[int] = None
    open_referrals: int
    in_transit: int
    referrals_decided: int
    referrals_completed: int
    referral_completion_pct: Optional[int] = None
    danger_signs: DistrictDangerSigns
    queue: DistrictQueue
    medicines: DistrictMedicines
    activity: DistrictActivity
    devices: DistrictDevices
    facilities: List[FacilityOverviewRow]
