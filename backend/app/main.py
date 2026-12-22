"""
NalamMesh — District Record Service (FastAPI)

WHY THIS EXISTS
---------------
The clinical platform is device-first: every facility's records live in that
device's own IndexedDB, and the mesh relay forwards referrals between peers.
That design is what lets a sub-centre keep working when it is cut off for days.

Two things have no home in that design, and this service is that home:

  - The pre-arrival hand-off. Every patient a device registers or updates, and
    every referral, is queued on the device and uploaded here when it has a
    connection. A receiving facility reads its Pre-Arrival Board from here, so
    the record reaches the hospital before the ambulance does. These are
    identified records: every route that touches them needs a relay-signed
    session token, is scoped by role and posting, and is written to the access
    log, which the District Health Officer reads.
  - A replacement device. A facility's OPD queue tokens, medicine stock and
    appointments are uploaded too, so a phone that replaces a lost or broken
    one restores them along with the facility's patients. Every device also
    checks in with how many records it is still holding back, so a device that
    goes quiet with unsent records is seen while they can still be rebuilt.
  - District oversight: the district totals on the command centre (computed
    here, from every uploaded record — /api/v1/district/overview), the Data
    Inspector, the access log, and the older aggregates over de-identified
    encounters (/api/v1/district/summary), which the app does not feed.

WHAT IT IS NOT
--------------
It is not the clinical source of truth. If this service is down, care
continues: devices keep working, uploads wait in their outbox, and every screen
that reads from here says it could not be reached rather than showing nothing.
"""

import hashlib
import hmac
import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from sqlmodel import Session, SQLModel, create_engine, func, select
from starlette.concurrency import run_in_threadpool

# Imported for its side effect — see app/env.py. Must precede the first
# os.environ.get below, which is DATABASE_URL.
from . import env  # noqa: F401
from .access import DISTRICT_WIDE, Identity, identity_from_request, require
from .chat_engine import _chat_completion, _resolve_provider, chat_hosting
from .chat_guard import ChatCaller, chat_access, client_address, redact_identifiers
from . import district
from .hardening import BodySizeLimit, api_docs_enabled, security_headers
from .models import (AccessLog, AppointmentRecord, CareReferral, DeviceStatus,
                     Encounter, Facility, FacilityTier, PatientRecord, QueueRecord,
                     Referral, ReferralStatus, StockRecord, TriagePriority)
from .schemas import (AccessLogEntry, AccessLogPage, CareReferralIn, ChatIn,
                      ChatOut, DeviceHeartbeatIn, DeviceList, DeviceStatusOut,
                      DistrictOverview, DistrictSummary, EncounterIn, FacilityIn,
                      FacilityPatients, FacilityRecordIn, FacilityRecordsPage,
                      FacilityScorecard, IncomingCase, IncomingList,
                      IngestReceipt, PatientRecordIn, ReferralIn, StoreDump, StoreRecordsPage,
                      StoredPatient, StoredReferral, TierBreakdown,
                      TriageBreakdown)


# Cloud deploy note: point DATABASE_URL at a managed Postgres instance (Neon,
# Supabase, Render Postgres, ...) and SQLModel handles the rest — the table
# definitions in models.py are database-agnostic. SQLite remains the default
# so local dev and the offline demo need no external service.
DATABASE_URL = os.environ.get("DATABASE_URL", "sqlite:///./district.db")
_connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=_connect_args)



def _aware(value: Optional[datetime]) -> Optional[datetime]:
    """
    Coerce a naive datetime to UTC.

    Clients legitimately send local ISO strings without an offset
    ("2026-09-22T09:30:00"). SQLModel stores only timezone-aware values, so
    anything naive is treated as UTC rather than rejected at the boundary.
    """
    if value is None or value.tzinfo is not None:
        return value
    return value.replace(tzinfo=timezone.utc)


# How far ahead of this service's clock a device's change time may be before it
# is taken for a wrong clock. Last-write-wins trusts device times: one phone
# dated a day ahead would otherwise win over every real change until that day
# came, and a replacement phone would restore its copy over newer work.
CLOCK_SKEW = timedelta(minutes=5)


def _change_time(value: Optional[datetime]) -> Optional[datetime]:
    """A device's change time as last-write-wins compares it: one dated past now (beyond CLOCK_SKEW) counts as now."""
    value = _aware(value)
    if value is None:
        return None
    now = datetime.now(timezone.utc)
    return now if value > now + CLOCK_SKEW else value


def _record_columns(payload) -> dict:
    """
    Column projection for a patient upload.

    The payload is stored verbatim; these columns only exist so the service can
    filter and sort without parsing every JSON blob. Where the two disagree the
    payload is the record — nothing clinical is ever read back out of a column.
    """
    return {
        "facility_id": payload.facility_id,
        "name": payload.name,
        "age": payload.age,
        "gender": payload.gender,
        "triage_priority": payload.triage_priority,
        "updated_at": _change_time(payload.updated_at),
        "payload": json.dumps(payload.payload),
    }


def _referral_columns(payload) -> dict:
    """Column projection for a referral upload. Same contract as above."""
    return {
        "patient_id": payload.patient_id,
        "from_facility_id": payload.from_facility_id,
        "to_facility_id": payload.to_facility_id,
        "status": payload.status,
        "priority": payload.priority,
        "reason": payload.reason,
        "clinical_summary": payload.clinical_summary,
        "transport_mode": payload.transport_mode,
        "eta_minutes": payload.eta_minutes,
        "raised_at": _aware(payload.raised_at),
        "updated_at": _change_time(payload.updated_at),
        "payload": json.dumps(payload.payload),
    }


def _normalise(payload_dict: dict) -> dict:
    """Apply _aware to every datetime field in an ingest payload."""
    return {k: _aware(v) if isinstance(v, datetime) else v for k, v in payload_dict.items()}


def get_session():
    with Session(engine) as session:
        yield session


@asynccontextmanager
async def lifespan(app: FastAPI):
    SQLModel.metadata.create_all(engine)
    yield


_DOCS = api_docs_enabled()
app = FastAPI(
    title="NalamMesh — District Record Service",
    description=__doc__,
    version="1.0.0",
    lifespan=lifespan,
    contact={"name": "District Health Office"},
    # API_DOCS=off hides /docs, /redoc and /openapi.json on a deployment that
    # does not want its routes described to whoever can reach it.
    docs_url="/docs" if _DOCS else None,
    redoc_url="/redoc" if _DOCS else None,
    openapi_url="/openapi.json" if _DOCS else None,
)

# The clinical app and the relay run on other origins.
# "*" suits the LAN demo, where the client's origin is whatever laptop or phone is
# on the network. Once this runs on a public cloud host, set CORS_ORIGINS to the
# comma-separated list of deployed frontend origins so the chat endpoint (which
# spends a metered API key) is not callable from any page on the internet.
CORS_ORIGINS = [o.strip() for o in os.environ.get("CORS_ORIGINS", "*").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)
# An oversized body is refused before any route reads it.
app.add_middleware(BodySizeLimit)
app.middleware("http")(security_headers)


# ─────────────────────────── access log ───────────────────────────
#
# The assistant and the health probe carry no records; everything else under
# /api/v1 is logged, refused requests included (models.AccessLog).
_UNLOGGED = {"/api/v1/chat"}


def _write_access(entry: AccessLog) -> None:
    with Session(engine) as session:
        session.add(entry)
        session.commit()


@app.middleware("http")
async def access_log(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/api/v1/") and path not in _UNLOGGED:
        # The token's claims, without asking the relay: the log records who a
        # request said it was, refused or not, and must not block the loop.
        who = identity_from_request(request, check_relay=False)
        entry = AccessLog(
            user_id=who.user_id if who else None,
            role=who.role if who else None,
            facility_id=who.facility_id if who else None,
            method=request.method,
            path=path,
            query=str(request.url.query)[:300] or None,
            status=response.status_code,
            detail=getattr(request.state, "audit_detail", None),
            client=client_address(request),
        )
        try:
            await run_in_threadpool(_write_access, entry)
        except Exception as exc:  # the log must never take the request down with it
            print(f"WARNING: access log write failed: {exc}", flush=True)
    return response


def _note(request: Optional[Request], detail: str) -> None:
    """Attach what a request carried to its access-log row (no-op when called directly)."""
    if request is not None:
        request.state.audit_detail = detail


# ────────────────────────────── health ──────────────────────────────

@app.get("/", tags=["service"], summary="What this service is and where to look")
def root():
    # Opening the service's address in a browser used to answer {"detail":"Not Found"},
    # which reads as "the service is broken". It is an API, so say so and point on.
    return {
        "service": "NalamMesh District Record Service",
        "status": "running",
        "health": "/health",
        "api_docs": "/docs",
        "note": "An API for the NalamMesh app, not a web page. Open the app itself to use NalamMesh.",
    }


@app.get("/health", tags=["service"], summary="Liveness and store depth")
def health(session: Session = Depends(get_session)):
    chat = _resolve_provider()
    return {
        "status": "healthy",
        "facilities": session.exec(select(func.count()).select_from(Facility)).one(),
        "encounters": session.exec(select(func.count()).select_from(Encounter)).one(),
        "referrals": session.exec(select(func.count()).select_from(Referral)).one(),
        # The three counts above are the analytics tables. These two are the
        # record-sync store behind the pre-arrival board, and they are the ones
        # a monitor actually cares about: without them /health reported
        # "referrals: 0" while eight uploaded cases were sitting in the store.
        "patient_records": session.exec(select(func.count()).select_from(PatientRecord)).one(),
        "care_referrals": session.exec(select(func.count()).select_from(CareReferral)).one(),
        # What a replacement device restores besides patients, and the devices
        # that have checked in (backend/app/models.py).
        "queue_records": session.exec(select(func.count()).select_from(QueueRecord)).one(),
        "stock_records": session.exec(select(func.count()).select_from(StockRecord)).one(),
        "appointment_records": session.exec(select(func.count()).select_from(AppointmentRecord)).one(),
        "devices": session.exec(select(func.count()).select_from(DeviceStatus)).one(),
        # Named so an operator can see, from one URL, whether the cloud
        # assistant will answer at all and which provider is going to answer —
        # the question that "the chatbot says it is unavailable" always turns
        # out to be. Never the key itself, only which variable was found.
        "chat_provider": chat[0] if chat else None,
        "chat_model": chat[1] if chat else None,
        # "self-hosted" or "external": whether a question leaves the department's
        # own infrastructure — the first thing a data-protection review asks.
        "chat_hosting": chat_hosting(chat[0] if chat else None),
        "note": "Pre-arrival hand-off and district oversight. Clinical care does not depend on this service: devices keep working and their uploads wait.",
    }


# ────────────────────────────── chat assistant ──────────────────────────────

@app.post(
    "/api/v1/chat",
    response_model=ChatOut,
    tags=["chat"],
    summary="Layer 2 of the chat assistant — cloud LLM, grounded in client-supplied context",
)
def chat(payload: ChatIn, caller: ChatCaller = Depends(chat_access)):
    # chat_access has already applied the sign-in policy and the rate limit.
    # A signed-in caller's role comes from their token, never from the body.
    question, _ = redact_identifiers(payload.question)
    who = caller.identity
    answer, model = _chat_completion(
        question, payload.context, who.role if who else payload.role, payload.language,
        role_verified=who is not None,
    )
    return ChatOut(answer=answer, model=model)


# ────────────────────────────── ingest ──────────────────────────────

@app.post(
    "/api/v1/facilities",
    dependencies=[Depends(require("staff:workspace"))],
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["ingest"],
    summary="Register or update a reporting facility",
)
def upsert_facility(payload: FacilityIn, session: Session = Depends(get_session)):
    existing = session.get(Facility, payload.id)
    if existing:
        for k, v in _normalise(payload.model_dump()).items():
            setattr(existing, k, v)
        existing.last_reported_at = datetime.now(timezone.utc)
        record = existing
    else:
        record = Facility(**_normalise(payload.model_dump()), last_reported_at=datetime.now(timezone.utc))
    session.add(record)
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind="facility")


@app.post(
    "/api/v1/encounters",
    dependencies=[Depends(require("staff:workspace"))],
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["ingest"],
    summary="Report a de-identified clinical encounter",
)
def ingest_encounter(payload: EncounterIn, session: Session = Depends(get_session)):
    if not session.get(Facility, payload.facility_id):
        raise HTTPException(404, f"Unknown facility '{payload.facility_id}' — register it first")
    # Idempotent: a device replaying its queue must not double-count.
    if session.get(Encounter, payload.id):
        return IngestReceipt(accepted=True, id=payload.id, kind="encounter", duplicate=True)
    session.add(Encounter(**_normalise(payload.model_dump())))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind="encounter")


@app.post(
    "/api/v1/referrals",
    dependencies=[Depends(require("staff:workspace"))],
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["ingest"],
    summary="Report a tier-to-tier referral",
)
def ingest_referral(payload: ReferralIn, session: Session = Depends(get_session)):
    for fid in (payload.from_facility_id, payload.to_facility_id):
        if not session.get(Facility, fid):
            raise HTTPException(404, f"Unknown facility '{fid}' — register it first")
    existing = session.get(Referral, payload.id)
    if existing:
        # Referrals progress; a later report supersedes an earlier one.
        for k, v in _normalise(payload.model_dump()).items():
            setattr(existing, k, v)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind="referral", updated=True)
    session.add(Referral(**_normalise(payload.model_dump())))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind="referral")


# ─────────────────── clinical records (pre-arrival hand-off) ───────────────────
#
# These three carry identifiable health data, unlike everything in the ingest
# section above. They exist so a receiving facility can see who is coming and
# ready the right equipment before the ambulance arrives.

@app.post(
    "/api/v1/records/patients",
    dependencies=[Depends(require("staff:workspace"))],
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["records"],
    summary="Upload a full patient record",
)
def upload_patient_record(payload: PatientRecordIn, session: Session = Depends(get_session),
                          request: Request = None):  # type: ignore[assignment]  # injected by FastAPI
    _note(request, f"patient {payload.id}")
    incoming = _change_time(payload.updated_at)
    existing = session.get(PatientRecord, payload.id)
    if existing:
        stored = _aware(existing.updated_at)
        # A device that was offline for a day can reconnect and replay an old
        # copy. Accept the upload, but do not let it overwrite a newer one.
        if stored and incoming and incoming < stored:
            return IngestReceipt(accepted=True, id=payload.id, kind="patient", duplicate=True)
        for field, value in _record_columns(payload).items():
            setattr(existing, field, value)
        # This copy was accepted, so it arrived now. Only an applied update
        # moves this: a stale replay returned above without touching it, so
        # replaying old data cannot push a record back to the top of the
        # Data verification page as though something just happened.
        existing.received_at = datetime.now(timezone.utc)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind="patient", updated=True)
    session.add(PatientRecord(id=payload.id, **_record_columns(payload)))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind="patient")


@app.post(
    "/api/v1/records/referrals",
    dependencies=[Depends(require("staff:workspace"))],
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["records"],
    summary="Upload a referral with its clinical payload",
)
def upload_care_referral(payload: CareReferralIn, session: Session = Depends(get_session),
                         request: Request = None):  # type: ignore[assignment]  # injected by FastAPI
    _note(request, f"referral {payload.id} for patient {payload.patient_id}")
    incoming = _change_time(payload.updated_at)
    existing = session.get(CareReferral, payload.id)
    if existing:
        stored = _aware(existing.updated_at)
        if stored and incoming and incoming < stored:
            return IngestReceipt(accepted=True, id=payload.id, kind="referral", duplicate=True)
        for field, value in _referral_columns(payload).items():
            setattr(existing, field, value)
        # This copy was accepted, so it arrived now. Only an applied update
        # moves this: a stale replay returned above without touching it, so
        # replaying old data cannot push a record back to the top of the
        # Data verification page as though something just happened.
        existing.received_at = datetime.now(timezone.utc)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind="referral", updated=True)
    session.add(CareReferral(id=payload.id, **_referral_columns(payload)))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind="referral")


@app.get(
    "/api/v1/records/incoming",
    dependencies=[Depends(require("referral:receive", facility_query="facility_id"))],
    response_model=IncomingList,
    tags=["records"],
    summary="Patients en route to a facility, for pre-arrival preparation",
)
def incoming_cases(
    facility_id: str = Query(..., description="The receiving facility"),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    # COMPLETED and CANCELLED are excluded: the point of this board is what is
    # still coming. A patient who has arrived belongs on the ward list instead.
    en_route = (
        session.exec(
            select(CareReferral)
            .where(CareReferral.to_facility_id == facility_id)
            .where(CareReferral.status.in_([
                ReferralStatus.INITIATED,
                ReferralStatus.ACCEPTED,
                ReferralStatus.IN_TRANSIT,
            ]))
        ).all()
    )
    # Most urgent first, then longest-waiting — the order a charge nurse reads in.
    priority_rank = {TriagePriority.RED: 0, TriagePriority.YELLOW: 1, TriagePriority.GREEN: 2}
    en_route.sort(key=lambda r: (priority_rank.get(r.priority, 3), _aware(r.raised_at) or datetime.min.replace(tzinfo=timezone.utc)))

    cases = []
    for ref in en_route:
        record = session.get(PatientRecord, ref.patient_id)
        cases.append(
            IncomingCase(
                referral=json.loads(ref.payload),
                patient=json.loads(record.payload) if record else None,
                eta_minutes=ref.eta_minutes,
                raised_at=ref.raised_at,
                priority=ref.priority,
                status=ref.status,
            )
        )
    _note(request, f"{len(cases)} incoming case(s): " + ", ".join(c.referral.get("patientId", "?") for c in cases)[:500])
    return IncomingList(facility_id=facility_id, count=len(cases), cases=cases)


@app.get(
    "/api/v1/records/patients",
    dependencies=[Depends(require("patient:view", facility_query="facility_id"))],
    response_model=FacilityPatients,
    tags=["records"],
    summary="A facility's patient records, to restore a replacement device",
)
def facility_patients(
    facility_id: str = Query(..., description="The facility whose patients to return"),
    ids_only: bool = Query(False, description="Only the ids: what a device is missing, before it downloads"),
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    """
    The patient records filed under one facility, as its devices uploaded them.

    A phone that replaces a lost or broken one starts empty. Its predecessor
    uploaded every patient it registered or changed, so the facility's history
    is here; the app fetches the ids first, then only the records it lacks.
    Ordered by id, so pages hold still while a device walks them. Scoped like
    the pre-arrival board — the facility's own staff, or the district-wide
    roles — and every call is in the access log.
    """
    base = select(PatientRecord).where(PatientRecord.facility_id == facility_id)
    total = session.exec(select(func.count()).select_from(base.subquery())).one()
    rows = session.exec(base.order_by(PatientRecord.id).offset(offset).limit(limit)).all()
    _note(request, f"{len(rows)} patient record(s) of {facility_id}{' (ids only)' if ids_only else ''}")
    return FacilityPatients(
        facility_id=facility_id,
        total=total,
        offset=offset,
        count=len(rows),
        ids=[r.id for r in rows],
        patients=[] if ids_only else [json.loads(r.payload) for r in rows],
    )


@app.get(
    "/api/v1/store/records",
    dependencies=[Depends(require("data:inspect"))],
    response_model=StoreRecordsPage,
    tags=["records"],
    summary="Every stored patient record or referral, a page at a time (pilot measures)",
)
def store_records(
    table: Literal["patient_records", "care_referrals"] = Query(..., description="Which table to page through"),
    limit: int = Query(1000, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    """
    The device payloads in one table, ordered by id so pages hold still while
    the District Health Officer's device walks them. The pilot measures on the
    Data verification page (lib/pilot/metrics.ts) are computed from every record here,
    merged with the device's own, so they do not depend on which records one
    device happened to receive through the relay.

    Identified records: data:inspect only (the DHO and the Super Admin), and
    every page is written to the access log.
    """
    model = PatientRecord if table == "patient_records" else CareReferral
    total = session.exec(select(func.count()).select_from(model)).one()
    rows = session.exec(select(model).order_by(model.id).offset(offset).limit(limit)).all()
    _note(request, f"{len(rows)} {table} row(s) from offset {offset} (pilot measures)")
    return StoreRecordsPage(
        table=table,
        total=total,
        offset=offset,
        count=len(rows),
        records=[json.loads(r.payload) for r in rows],
    )


@app.get(
    "/api/v1/store",
    dependencies=[Depends(require("data:inspect"))],
    response_model=StoreDump,
    tags=["records"],
    summary="Everything the record-sync store is holding, newest first",
)
def store_dump(
    limit: int = Query(50, ge=1, le=500, description="Rows per table"),
    session: Session = Depends(get_session),
):
    """
    A read-only window onto patient_records and care_referrals.

    This exists for the Data verification screen, whose job is to make the
    offline-to-cloud claim checkable rather than asserted: capture a patient
    with the network off, reconnect, and watch the same id appear here. A count
    on /health cannot do that — it proves a number changed, not that the record
    survived the trip intact — so the device's own payload is returned beside
    the projection columns the service indexes on.

    Newest first, by arrival at this service rather than by the device clock:
    the question this screen answers is "did what I just did land?", and device
    clocks in the field are not reliably set.

    SECURITY. This returns identified patient records, so it admits only the
    roles that hold data:inspect (the DHO and the Super Admin), and every call
    is written to the access log. The service still belongs on the facility or
    district network, behind TLS.
    """
    patient_total = session.exec(select(func.count()).select_from(PatientRecord)).one()
    referral_total = session.exec(select(func.count()).select_from(CareReferral)).one()

    patients = session.exec(
        select(PatientRecord).order_by(PatientRecord.received_at.desc()).limit(limit)
    ).all()
    referrals = session.exec(
        select(CareReferral).order_by(CareReferral.received_at.desc()).limit(limit)
    ).all()

    return StoreDump(
        generated_at=datetime.now(timezone.utc),
        limit=limit,
        patient_records_total=patient_total,
        patient_records_shown=len(patients),
        care_referrals_total=referral_total,
        care_referrals_shown=len(referrals),
        patient_records=[
            StoredPatient(
                id=r.id,
                name=r.name,
                age=r.age,
                gender=r.gender,
                facility_id=r.facility_id,
                triage_priority=r.triage_priority,
                updated_at=r.updated_at,
                received_at=r.received_at,
                payload=json.loads(r.payload),
            )
            for r in patients
        ],
        care_referrals=[
            StoredReferral(
                id=r.id,
                patient_id=r.patient_id,
                from_facility_id=r.from_facility_id,
                to_facility_id=r.to_facility_id,
                status=r.status,
                priority=r.priority,
                reason=r.reason,
                eta_minutes=r.eta_minutes,
                raised_at=r.raised_at,
                updated_at=r.updated_at,
                received_at=r.received_at,
                payload=json.loads(r.payload),
            )
            for r in referrals
        ],
    )

# ──────────────── facility records: queue, stock, appointments ────────────────
#
# What a replacement device restores besides its patients. Uploaded through
# the device's outbox like patients and referrals; filed under the facility
# that holds them; restored by that facility's own staff.

_FACILITY_KINDS = {
    # kind: (table, permission to restore, what one record is called)
    "queue": (QueueRecord, "queue:manage", "queue token"),
    "stock": (StockRecord, "stock:manage", "stock line"),
    "appointments": (AppointmentRecord, "appointments:manage", "appointment"),
}


def _caller(request: Optional[Request]) -> Optional[Identity]:
    """
    Who the request's token names. The route's require() dependency has already
    verified it (and asked the relay); None only when an endpoint function is
    called directly, as the verify scripts do.
    """
    return identity_from_request(request, check_relay=False) if request is not None else None


def _upload_facility_record(kind: str, payload: FacilityRecordIn, session: Session,
                            request: Optional[Request]) -> IngestReceipt:
    model, _, label = _FACILITY_KINDS[kind]
    who = _caller(request)
    # A facility's queue, stock and bookings are its own: only its own staff,
    # or a district-wide role, may file one under it.
    if who is not None and who.role not in DISTRICT_WIDE and who.facility_id != payload.facility_id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"Only staff of {payload.facility_id} may upload its {label}s")
    record_id = payload.payload.get("id")
    if record_id is not None and record_id != payload.id:
        raise HTTPException(422, f"The {label}'s payload names id {record_id!r}, not {payload.id!r}")
    # The record itself says whose it is; it must say the same as the column a
    # replacement device restores by, or one facility's device would be handed
    # a record that names another.
    record_facility = payload.payload.get("facilityId")
    if record_facility is not None and record_facility != payload.facility_id:
        raise HTTPException(422, f"The {label}'s payload is filed under {record_facility!r}, not {payload.facility_id!r}")
    _note(request, f"{label} {payload.id} of {payload.facility_id}")
    incoming = _change_time(payload.updated_at)
    columns = {
        "facility_id": payload.facility_id,
        "status": payload.status,
        "updated_at": incoming,
        "payload": json.dumps(payload.payload),
    }
    existing = session.get(model, payload.id)
    if existing:
        # A record does not move to another facility by being sent again with one.
        if existing.facility_id != payload.facility_id:
            raise HTTPException(status.HTTP_409_CONFLICT, f"{label.capitalize()} {payload.id} is filed under {existing.facility_id}")
        stored = _aware(existing.updated_at)
        # An offline device's old copy is acknowledged but does not overwrite a newer one.
        if stored and incoming and incoming < stored:
            return IngestReceipt(accepted=True, id=payload.id, kind=kind, duplicate=True)
        for field, value in columns.items():
            setattr(existing, field, value)
        existing.received_at = datetime.now(timezone.utc)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind=kind, updated=True)
    session.add(model(id=payload.id, **columns))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind=kind)


def _facility_records_page(kind: str, facility_id: str, ids_only: bool, limit: int, offset: int,
                           session: Session, request: Optional[Request]) -> FacilityRecordsPage:
    model, _, label = _FACILITY_KINDS[kind]
    base = select(model).where(model.facility_id == facility_id)
    total = session.exec(select(func.count()).select_from(base.subquery())).one()
    rows = session.exec(base.order_by(model.id).offset(offset).limit(limit)).all()
    _note(request, f"{len(rows)} {label}(s) of {facility_id}{' (ids only)' if ids_only else ''}")
    return FacilityRecordsPage(
        kind=kind,
        facility_id=facility_id,
        total=total,
        offset=offset,
        count=len(rows),
        ids=[r.id for r in rows],
        updated_at=[_aware(r.updated_at) for r in rows],
        records=[] if ids_only else [json.loads(r.payload) for r in rows],
    )


@app.post("/api/v1/records/queue", dependencies=[Depends(require("staff:workspace"))],
          response_model=IngestReceipt, status_code=status.HTTP_202_ACCEPTED, tags=["records"],
          summary="Upload an OPD queue token")
def upload_queue_record(payload: FacilityRecordIn, session: Session = Depends(get_session),
                        request: Request = None):  # type: ignore[assignment]  # injected by FastAPI
    return _upload_facility_record("queue", payload, session, request)


@app.post("/api/v1/records/stock", dependencies=[Depends(require("staff:workspace"))],
          response_model=IngestReceipt, status_code=status.HTTP_202_ACCEPTED, tags=["records"],
          summary="Upload a medicine stock line")
def upload_stock_record(payload: FacilityRecordIn, session: Session = Depends(get_session),
                        request: Request = None):  # type: ignore[assignment]  # injected by FastAPI
    return _upload_facility_record("stock", payload, session, request)


@app.post("/api/v1/records/appointments", dependencies=[Depends(require("staff:workspace"))],
          response_model=IngestReceipt, status_code=status.HTTP_202_ACCEPTED, tags=["records"],
          summary="Upload an appointment")
def upload_appointment_record(payload: FacilityRecordIn, session: Session = Depends(get_session),
                              request: Request = None):  # type: ignore[assignment]  # injected by FastAPI
    return _upload_facility_record("appointments", payload, session, request)


@app.get("/api/v1/records/queue", dependencies=[Depends(require("queue:manage", facility_query="facility_id"))],
         response_model=FacilityRecordsPage, tags=["records"],
         summary="A facility's OPD queue tokens, to restore a replacement device")
def facility_queue_records(
    facility_id: str = Query(..., description="The facility whose tokens to return"),
    ids_only: bool = Query(False, description="Only the ids: what a device is missing, before it downloads"),
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    return _facility_records_page("queue", facility_id, ids_only, limit, offset, session, request)


@app.get("/api/v1/records/stock", dependencies=[Depends(require("stock:manage", facility_query="facility_id"))],
         response_model=FacilityRecordsPage, tags=["records"],
         summary="A facility's medicine stock lines, to restore a replacement device")
def facility_stock_records(
    facility_id: str = Query(..., description="The facility whose stock lines to return"),
    ids_only: bool = Query(False),
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    return _facility_records_page("stock", facility_id, ids_only, limit, offset, session, request)


@app.get("/api/v1/records/appointments", dependencies=[Depends(require("appointments:manage", facility_query="facility_id"))],
         response_model=FacilityRecordsPage, tags=["records"],
         summary="A facility's appointments, to restore a replacement device")
def facility_appointment_records(
    facility_id: str = Query(..., description="The facility whose appointments to return"),
    ids_only: bool = Query(False),
    limit: int = Query(500, ge=1, le=2000),
    offset: int = Query(0, ge=0),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    return _facility_records_page("appointments", facility_id, ids_only, limit, offset, session, request)


# ─────────────────────────────── device check-ins ───────────────────────────────


def _quiet_hours() -> int:
    """NALAMMESH_DEVICE_QUIET_HOURS: how long without a check-in before a device counts as quiet (default 24)."""
    try:
        value = int(os.environ.get("NALAMMESH_DEVICE_QUIET_HOURS", "").strip() or 24)
    except ValueError:
        return 24
    return value if value > 0 else 24


@app.post("/api/v1/devices/heartbeat", dependencies=[Depends(require("staff:workspace"))],
          response_model=IngestReceipt, status_code=status.HTTP_202_ACCEPTED, tags=["devices"],
          summary="A device reports how many records it is still holding back")
def device_heartbeat(payload: DeviceHeartbeatIn, session: Session = Depends(get_session),
                     request: Request = None):  # type: ignore[assignment]  # injected by FastAPI
    who = _caller(request)
    row = session.get(DeviceStatus, payload.device_id)
    presented = hashlib.sha256(payload.device_secret.encode()).hexdigest()
    # Anyone signed in can see a device's id on the devices panel; only the
    # device holds its secret. A check-in that cannot show it would let
    # someone else make a quiet phone holding unsent records look fine. The
    # device answers a conflict by checking in afresh under a new id
    # (lib/sync/heartbeat.ts), so it is never shut out.
    if row is not None:
        if row.secret_hash:
            claimed = not hmac.compare_digest(row.secret_hash, presented)
        else:
            # A row from before check-ins carried a secret is claimed by the
            # first that does, but only from its own facility or a district
            # role; a district office's row (no facility) by a district role.
            may_claim = who is not None and (
                who.role in DISTRICT_WIDE
                or (row.facility_id is not None and row.facility_id == who.facility_id))
            claimed = not may_claim
        if claimed:
            _note(request, f"device {payload.device_id}: check-in refused, not from that device")
            raise HTTPException(status.HTTP_409_CONFLICT, "This device id belongs to another device")
    _note(request, f"device {payload.device_id}: {payload.pending} waiting, {payload.blocked} refused")
    fresh = row is None
    if row is None:
        row = DeviceStatus(device_id=payload.device_id)
    if not row.secret_hash:
        row.secret_hash = presented
    # Filed under whoever is signed in on it now: a phone handed to another
    # facility shows up there, not where it used to be.
    row.facility_id = who.facility_id if who else None
    row.user_id = who.user_id if who else None
    row.role = who.role if who else None
    row.pending = payload.pending
    row.blocked = payload.blocked
    row.oldest_pending_at = _aware(payload.oldest_pending_at)
    row.last_upload_at = _aware(payload.last_upload_at)
    row.encrypted = payload.encrypted
    row.recoverable = payload.recoverable
    row.app_version = payload.app_version
    row.reported_at = datetime.now(timezone.utc)
    session.add(row)
    session.commit()
    return IngestReceipt(accepted=True, id=payload.device_id, kind="device", updated=not fresh)


@app.get("/api/v1/devices", dependencies=[Depends(require("resources:view", facility_query="facility_id"))],
         response_model=DeviceList, tags=["devices"],
         summary="Each device's last check-in, quietest first")
def list_devices(
    facility_id: Optional[str] = Query(None, description="One facility; the district-wide roles may leave it out"),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    who = _caller(request)
    scope = facility_id
    # A facility's staff see their own devices, whatever they ask for.
    if who is not None and who.role not in DISTRICT_WIDE:
        scope = who.facility_id
        if scope is None:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "Your posting names no facility")
    query = select(DeviceStatus)
    if scope:
        query = query.where(DeviceStatus.facility_id == scope)
    now = datetime.now(timezone.utc)
    quiet_hours = _quiet_hours()
    # Quiet devices still holding records first (the ones to go and find), then quietest first.
    rows = sorted(
        session.exec(query).all(),
        key=lambda d: (
            0 if district.is_quiet(_aware(d.reported_at), now, quiet_hours) and district.held_back(d) > 0 else 1,
            _aware(d.reported_at) or now,
        ),
    )
    _note(request, f"{len(rows)} device(s){f' of {scope}' if scope else ''}")
    return DeviceList(
        generated_at=now,
        quiet_hours=quiet_hours,
        facility_id=scope,
        count=len(rows),
        devices=[
            DeviceStatusOut(**row.model_dump(exclude={"secret_hash"}), quiet=district.is_quiet(_aware(row.reported_at), now, quiet_hours))
            for row in rows
        ],
    )


# ────────────────────────────── reporting ──────────────────────────────

@app.get(
    "/api/v1/access-log",
    dependencies=[Depends(require("audit:view"))],
    response_model=AccessLogPage,
    tags=["records"],
    summary="Who read or uploaded identified records, newest first",
)
def access_log_page(
    limit: int = Query(100, ge=1, le=1000),
    user_id: Optional[str] = Query(None, description="Only this user's requests"),
    session: Session = Depends(get_session),
):
    query = select(AccessLog).order_by(AccessLog.id.desc()).limit(limit)
    if user_id:
        query = query.where(AccessLog.user_id == user_id)
    rows = session.exec(query).all()
    return AccessLogPage(
        count=len(rows),
        entries=[AccessLogEntry(**row.model_dump(exclude={"id"})) for row in rows],
    )


@app.get(
    "/api/v1/district/summary",
    dependencies=[Depends(require("analytics:view"))],
    response_model=DistrictSummary,
    tags=["reporting"],
    summary="District-wide totals for a rolling window",
)
def district_summary(
    days: int = Query(7, ge=1, le=365, description="Rolling window in days"),
    session: Session = Depends(get_session),
):
    since = datetime.now(timezone.utc) - timedelta(days=days)

    encounters = session.exec(select(Encounter).where(Encounter.occurred_at >= since)).all()
    referrals = session.exec(select(Referral).where(Referral.raised_at >= since)).all()
    facilities = session.exec(select(Facility)).all()

    beds_total = sum(f.beds_total for f in facilities)
    beds_occupied = sum(f.beds_occupied for f in facilities)

    transit = [r.transit_minutes for r in referrals if r.transit_minutes is not None]

    return DistrictSummary(
        window_days=days,
        facilities_reporting=len(facilities),
        encounters=len(encounters),
        triage=TriageBreakdown(
            red=sum(1 for e in encounters if e.priority == TriagePriority.RED),
            yellow=sum(1 for e in encounters if e.priority == TriagePriority.YELLOW),
            green=sum(1 for e in encounters if e.priority == TriagePriority.GREEN),
        ),
        maternal_encounters=sum(1 for e in encounters if e.is_maternal),
        under_five_encounters=sum(1 for e in encounters if e.is_under_five),
        referrals_raised=len(referrals),
        referrals_completed=sum(1 for r in referrals if r.status == ReferralStatus.COMPLETED),
        # None, not zero, when nothing was dispatched — the same rule the app follows.
        median_transit_minutes=(sorted(transit)[len(transit) // 2] if transit else None),
        bed_occupancy_pct=(round(beds_occupied / beds_total * 100, 1) if beds_total else None),
        tiers=[
            TierBreakdown(
                tier=t,
                facilities=sum(1 for f in facilities if f.tier == t),
                encounters=sum(
                    1 for e in encounters
                    if any(f.id == e.facility_id and f.tier == t for f in facilities)
                ),
            )
            for t in FacilityTier
        ],
    )


@app.get(
    "/api/v1/district/overview",
    dependencies=[Depends(require("analytics:view"))],
    response_model=DistrictOverview,
    tags=["reporting"],
    summary="District totals, computed here from every record the devices uploaded",
)
def district_overview(
    days: int = Query(7, ge=1, le=365, description="Window for the activity counts, in days"),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    """
    What the District Health Officer's command centre shows, computed from the
    whole district store instead of from what one device holds. The rules are
    the app's own (backend/app/district.py). Identified records are read to
    compute it, but only counts leave: no name, id or record is in the answer.
    """
    now = datetime.now(timezone.utc)
    quiet_hours = _quiet_hours()
    patient_rows = session.exec(select(PatientRecord)).all()
    referral_rows = session.exec(select(CareReferral)).all()
    queue_rows = session.exec(select(QueueRecord)).all()
    stock_rows = session.exec(select(StockRecord)).all()
    appointment_count = session.exec(select(func.count()).select_from(AppointmentRecord)).one()
    devices = session.exec(select(DeviceStatus)).all()

    patients = [json.loads(r.payload) for r in patient_rows]
    referrals = [json.loads(r.payload) for r in referral_rows]
    tokens = [json.loads(r.payload) for r in queue_rows]
    lines = [json.loads(r.payload) for r in stock_rows]

    # When each facility's newest record arrived here, and the newest overall.
    received: dict = {}
    for fid, at in ([(r.facility_id, r.received_at) for r in patient_rows]
                    + [(r.from_facility_id, r.received_at) for r in referral_rows]
                    + [(r.facility_id, r.received_at) for r in queue_rows]
                    + [(r.facility_id, r.received_at) for r in stock_rows]):
        at = _aware(at)
        if fid and at and (fid not in received or at > received[fid]):
            received[fid] = at
    newest = [a for a in received.values() if a]

    figures = district.figures(patients, referrals, tokens, lines)
    completion, maternal = figures["completion"], figures["maternal"]
    _note(request, f"district overview over {len(patients)} patient(s), {len(referrals)} referral(s)")
    return DistrictOverview(
        generated_at=now,
        window_days=days,
        records_through=max(newest) if newest else None,
        records={
            "patients": len(patients),
            "referrals": len(referrals),
            "queue_tokens": len(tokens),
            "stock_lines": len(lines),
            "appointments": appointment_count,
        },
        triage=figures["triage"],
        high_risk_patients=figures["high_risk_patients"],
        maternal_high_risk=maternal["flagged"],
        maternal_followup_on_schedule=maternal["on_schedule"],
        maternal_followup_on_schedule_pct=maternal["pct"],
        open_referrals=figures["open_referrals"],
        in_transit=figures["in_transit"],
        referrals_decided=completion["decided"],
        referrals_completed=completion["completed"],
        referral_completion_pct=completion["pct"],
        danger_signs=figures["danger_signs"],
        queue=figures["queue"],
        medicines=figures["medicines"],
        activity=district.activity(patients, referrals, now - timedelta(days=days)),
        devices=district.device_summary(devices, now, quiet_hours),
        facilities=district.facility_rows(
            patients, {r.id: r.facility_id for r in patient_rows}, referrals, tokens, lines,
            list(devices), received, now, quiet_hours,
        ),
    )


@app.get(
    "/api/v1/facilities/{facility_id}/scorecard",
    dependencies=[Depends(require("analytics:view"))],
    response_model=FacilityScorecard,
    tags=["reporting"],
    summary="Per-facility scorecard",
)
def facility_scorecard(
    facility_id: str,
    days: int = Query(30, ge=1, le=365),
    session: Session = Depends(get_session),
):
    facility = session.get(Facility, facility_id)
    if not facility:
        raise HTTPException(404, f"No facility '{facility_id}'")

    since = datetime.now(timezone.utc) - timedelta(days=days)
    encounters = session.exec(
        select(Encounter).where(
            Encounter.facility_id == facility_id, Encounter.occurred_at >= since
        )
    ).all()
    outbound = session.exec(
        select(Referral).where(
            Referral.from_facility_id == facility_id, Referral.raised_at >= since
        )
    ).all()

    return FacilityScorecard(
        facility_id=facility.id,
        name=facility.name,
        tier=facility.tier,
        window_days=days,
        encounters=len(encounters),
        red_cases=sum(1 for e in encounters if e.priority == TriagePriority.RED),
        referrals_out=len(outbound),
        # A facility handling more locally refers less — the useful signal here.
        referral_rate_pct=(
            round(len(outbound) / len(encounters) * 100, 1) if encounters else None
        ),
        bed_occupancy_pct=(
            round(facility.beds_occupied / facility.beds_total * 100, 1)
            if facility.beds_total else None
        ),
        last_reported_at=facility.last_reported_at,
    )


@app.get(
    "/api/v1/facilities",
    dependencies=[Depends(require("staff:workspace"))],
    tags=["reporting"],
    summary="All reporting facilities",
)
def list_facilities(
    tier: Optional[FacilityTier] = None,
    session: Session = Depends(get_session),
):
    stmt = select(Facility)
    if tier:
        stmt = stmt.where(Facility.tier == tier)
    facilities = session.exec(stmt).all()
    return {"count": len(facilities), "facilities": facilities}
