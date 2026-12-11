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
  - District oversight: the Data Inspector, the access log, and aggregates over
    de-identified encounters (which the app does not send yet).

WHAT IT IS NOT
--------------
It is not the clinical source of truth. If this service is down, care
continues: devices keep working, uploads wait in their outbox, and every screen
that reads from here says it could not be reached rather than showing nothing.
"""

import json
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlmodel import Session, create_engine, delete, func, select
from starlette.concurrency import run_in_threadpool

# Imported for its side effect — see app/env.py. Must precede the first
# os.environ.get below, which is DATABASE_URL.
from . import env  # noqa: F401
from . import deployment, migrate, vault
from .access import DISTRICT_WIDE, Identity, identity_from_request, require
from .chat_engine import _chat_completion, _resolve_provider, chat_hosting
from .chat_guard import ChatCaller, chat_access, client_address, redact_identifiers
from .hardening import BodySizeLimit, api_docs_enabled, security_headers
from .models import (AccessLog, CareReferral, Encounter, Facility, FacilityRecord, FacilityTier,
                     PatientRecord, Referral, ReferralStatus, TriagePriority)
from .schemas import (AccessLogEntry, AccessLogPage, CareReferralIn, ChatIn, FacilityLoad, FacilityRecordIn, FacilityRecordKind, FacilityRecords, RecordsSummary,
                      ChatOut, DistrictSummary, EncounterIn, FacilityIn,
                      FacilityPatients, FacilityScorecard, IncomingCase, IncomingList,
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


# A device whose clock is set ahead used to win every later comparison: its
# "updated_at" was in the future, so each correct edit that followed looked stale
# and was discarded, for as long as the clock was wrong by. A timestamp further
# ahead of this server than the tolerance is not believed; the upload is stamped
# with the time it arrived instead. Ten minutes covers ordinary drift.
def _clock_tolerance() -> timedelta:
    try:
        seconds = float(os.environ.get("NALAMMESH_CLOCK_TOLERANCE_SECONDS", "").strip() or 600)
    except ValueError:
        seconds = 600.0
    return timedelta(seconds=max(0.0, seconds))


def _believable(stamp: Optional[datetime]) -> Optional[datetime]:
    """`stamp` as UTC-aware, or the present moment when it claims to be from the future."""
    stamp = _aware(stamp)
    now = datetime.now(timezone.utc)
    if stamp is not None and stamp > now + _clock_tolerance():
        return now
    return stamp


def _record_columns(payload) -> dict:
    """
    Column projection for a patient upload.

    The payload is stored verbatim; these columns only exist so the service can
    filter and sort without parsing every JSON blob. Where the two disagree the
    payload is the record — nothing clinical is ever read back out of a column.

    The name and the payload identify a person, so they are sealed at rest when
    NALAMMESH_RECORD_KEY is set (app/vault.py). Age, sex, triage colour and
    facility stay readable: they are what the service filters and counts on.
    """
    return {
        "facility_id": payload.facility_id,
        "name": vault.seal(payload.name),
        "age": payload.age,
        "gender": payload.gender,
        "triage_priority": payload.triage_priority,
        "updated_at": _believable(payload.updated_at),
        "payload": vault.seal(json.dumps(payload.payload)),
    }


def _referral_columns(payload) -> dict:
    """Column projection for a referral upload. Same contract as above."""
    return {
        "patient_id": payload.patient_id,
        "from_facility_id": payload.from_facility_id,
        "to_facility_id": payload.to_facility_id,
        "status": payload.status,
        "priority": payload.priority,
        "reason": vault.seal(payload.reason),
        "clinical_summary": vault.seal(payload.clinical_summary),
        "transport_mode": payload.transport_mode,
        "eta_minutes": payload.eta_minutes,
        "raised_at": _aware(payload.raised_at),
        "updated_at": _believable(payload.updated_at),
        "payload": vault.seal(json.dumps(payload.payload)),
    }


def _columns_or_422(project, payload) -> dict:
    try:
        return project(payload)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _stored_json(sealed: str) -> dict:
    """A stored payload column back as the record it holds."""
    return json.loads(vault.unseal(sealed))


def _normalise(payload_dict: dict) -> dict:
    """Apply _aware to every datetime field in an ingest payload."""
    return {k: _aware(v) if isinstance(v, datetime) else v for k, v in payload_dict.items()}


def get_session():
    with Session(engine) as session:
        yield session


@asynccontextmanager
async def lifespan(app: FastAPI):
    # A deployment that declares itself production does not start half-configured:
    # each line names one setting and what it protects (app/deployment.py).
    problems = deployment.production_problems()
    if problems:
        raise RuntimeError(
            "NALAMMESH_DEPLOYMENT_MODE=production, but this deployment is not ready:\n  - "
            + "\n  - ".join(problems)
        )
    # Migrations, not create_all: an existing database is brought forward to the
    # newest revision, and one made before migrations is adopted (app/migrate.py).
    migrate.upgrade(engine)
    try:
        removed = prune_access_log()
        if removed:
            print(f"access log: removed {removed} row(s) older than {access_log_retention_days()} days", flush=True)
    except Exception as exc:  # housekeeping must not stop the service starting
        print(f"WARNING: access log pruning failed: {exc}", flush=True)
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


@app.exception_handler(vault.RecordKeyError)
async def record_key_problem(request: Request, exc: vault.RecordKeyError):
    # Sealed records and no key that opens them: a configuration fault, not a
    # bug and not the caller's doing. Say which, without echoing any data.
    print(f"ERROR: {exc}", flush=True)
    return JSONResponse(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": "Stored records cannot be read: the record encryption key is missing or is not the one they were sealed with."},
    )


# ─────────────────────────── access log ───────────────────────────
#
# The assistant and the health probe carry no records; everything else under
# /api/v1 is logged, refused requests included (models.AccessLog).
_UNLOGGED = {"/api/v1/chat"}

# The log names who read whose record, so it is personal data too, and it grew
# without limit. Rows older than ACCESS_LOG_RETENTION_DAYS (default 365) are
# removed at startup and at most hourly. CERT-In's 2022 directions ask for 180
# days of logs, so a shorter setting is raised to 180; 0 keeps everything.
_MIN_RETENTION_DAYS = 180
_PRUNE_EVERY_SECONDS = 3600.0
_last_prune = 0.0


def access_log_retention_days() -> int:
    try:
        days = int(os.environ.get("ACCESS_LOG_RETENTION_DAYS", "").strip() or 365)
    except ValueError:
        return 365
    if days <= 0:
        return 0
    return max(days, _MIN_RETENTION_DAYS)


def prune_access_log(now: Optional[datetime] = None) -> int:
    """Delete access-log rows older than the retention period. Returns how many went."""
    global _last_prune
    _last_prune = time.monotonic()
    days = access_log_retention_days()
    if days == 0:
        return 0
    cutoff = (now or datetime.now(timezone.utc)) - timedelta(days=days)
    with Session(engine) as session:
        result = session.exec(delete(AccessLog).where(AccessLog.at < cutoff))
        session.commit()
        return int(result.rowcount or 0)


def _write_access(entry: AccessLog) -> None:
    with Session(engine) as session:
        session.add(entry)
        session.commit()
    if time.monotonic() - _last_prune > _PRUNE_EVERY_SECONDS:
        prune_access_log()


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
        # Named so an operator can see, from one URL, whether the cloud
        # assistant will answer at all and which provider is going to answer —
        # the question that "the chatbot says it is unavailable" always turns
        # out to be. Never the key itself, only which variable was found.
        "chat_provider": chat[0] if chat else None,
        "chat_model": chat[1] if chat else None,
        # "self-hosted" or "external": whether a question leaves the department's
        # own infrastructure — the first thing a data-protection review asks.
        "chat_hosting": chat_hosting(chat[0] if chat else None),
        # What a monitor and a reviewer check first: is this the production
        # configuration, are identified columns sealed, is the schema current.
        "deployment_mode": "production" if deployment.is_production() else "development",
        "records_encrypted": vault.configured(),
        "schema_revision": migrate.current(engine),
        "database": engine.dialect.name,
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

# Who may write a record. Any signed-in member of staff used to be able to
# overwrite any patient or referral in the district by sending its id. A record
# is now written only by a facility with a stake in it:
#
#   - a patient record: the facility it is filed under, or a facility named on a
#     stored referral for that patient (the hospital it was sent to edits it too);
#   - a referral: the two facilities it names; a new one is raised by the
#     referring facility, for a patient that facility may write.
#
# The district-wide roles may write any. A refusal is 403, which the app keeps
# queued and retries: the usual cause is order — the receiving hospital's edit
# reaching here before the referral that entitles it — and it clears by itself
# when the referring facility's upload lands.
def _caller(who) -> Optional[Identity]:
    """The signed-in caller, or None when a script calls the route function directly."""
    return who if isinstance(who, Identity) else None


def _on_a_referral(session: Session, patient_id: str, facility_id: str) -> bool:
    return session.exec(
        select(CareReferral.id)
        .where(CareReferral.patient_id == patient_id)
        .where((CareReferral.from_facility_id == facility_id) | (CareReferral.to_facility_id == facility_id))
        .limit(1)
    ).first() is not None


def _refuse(request: Optional[Request], reason: str) -> None:
    _note(request, f"REFUSED: {reason}"[:500])
    raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=reason)


def _may_write_patient(session: Session, who: Identity, patient_id: str,
                       stored_facility: Optional[str], claimed_facility: Optional[str]) -> bool:
    """`stored_facility` is the existing record's; `claimed_facility` the upload's, for a new one."""
    if who.role in DISTRICT_WIDE:
        return True
    if not who.facility_id:
        return False
    owner = stored_facility if stored_facility is not None else claimed_facility
    if owner is None or owner == who.facility_id:
        return True
    return _on_a_referral(session, patient_id, who.facility_id)


@app.post(
    "/api/v1/records/patients",
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["records"],
    summary="Upload a full patient record",
)
def upload_patient_record(payload: PatientRecordIn, session: Session = Depends(get_session),
                          request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
                          who: Identity = Depends(require("staff:workspace"))):
    _note(request, f"patient {payload.id}")
    caller = _caller(who)
    incoming = _believable(payload.updated_at)
    existing = session.get(PatientRecord, payload.id)
    if caller and not _may_write_patient(session, caller, payload.id,
                                         existing.facility_id if existing else None, payload.facility_id):
        _refuse(request, f"patient {payload.id} is filed under another facility, and yours is not on a referral for it")
    columns = _columns_or_422(_record_columns, payload)
    if existing:
        # Which facility a record is filed under is not something an edit moves:
        # only the district-wide roles re-file one. An unfiled record takes the
        # facility of whoever writes it next.
        if existing.facility_id and not (caller is None or caller.role in DISTRICT_WIDE):
            columns["facility_id"] = existing.facility_id
        elif not columns["facility_id"]:
            columns["facility_id"] = existing.facility_id or (caller.facility_id if caller else None)
    elif not columns["facility_id"] and caller:
        columns["facility_id"] = caller.facility_id
    if existing:
        stored = _aware(existing.updated_at)
        # A device that was offline for a day can reconnect and replay an old
        # copy. Accept the upload, but do not let it overwrite a newer one.
        if stored and incoming and incoming < stored:
            return IngestReceipt(accepted=True, id=payload.id, kind="patient", duplicate=True)
        for field, value in columns.items():
            setattr(existing, field, value)
        # This copy was accepted, so it arrived now. Only an applied update
        # moves this: a stale replay returned above without touching it, so
        # replaying old data cannot push a record back to the top of the
        # Data Inspector as though something just happened.
        existing.received_at = datetime.now(timezone.utc)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind="patient", updated=True)
    session.add(PatientRecord(id=payload.id, **columns))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind="patient")


@app.post(
    "/api/v1/records/referrals",
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["records"],
    summary="Upload a referral with its clinical payload",
)
def upload_care_referral(payload: CareReferralIn, session: Session = Depends(get_session),
                         request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
                         who: Identity = Depends(require("staff:workspace"))):
    _note(request, f"referral {payload.id} for patient {payload.patient_id}")
    caller = _caller(who)
    incoming = _believable(payload.updated_at)
    existing = session.get(CareReferral, payload.id)
    columns = _columns_or_422(_referral_columns, payload)
    if caller and caller.role not in DISTRICT_WIDE:
        mine = caller.facility_id
        if existing:
            if not mine or mine not in (existing.from_facility_id, existing.to_facility_id):
                _refuse(request, f"referral {payload.id} is between two other facilities")
        else:
            # A new referral is raised by the facility sending the patient, for
            # a patient that facility may write. Without the second half, naming
            # yourself on a made-up referral would open any patient's record.
            if not mine or mine != payload.from_facility_id:
                _refuse(request, f"referral {payload.id} is not on record yet, and only the referring facility can raise it")
            record = session.get(PatientRecord, payload.patient_id)
            if record and not _may_write_patient(session, caller, payload.patient_id, record.facility_id, None):
                _refuse(request, f"referral {payload.id} is for a patient filed under another facility")
    if existing:
        # Who a referral is from, to and about does not change after it is raised.
        if caller and caller.role not in DISTRICT_WIDE:
            for fixed in ("patient_id", "from_facility_id", "to_facility_id"):
                columns[fixed] = getattr(existing, fixed)
        stored = _aware(existing.updated_at)
        if stored and incoming and incoming < stored:
            return IngestReceipt(accepted=True, id=payload.id, kind="referral", duplicate=True)
        for field, value in columns.items():
            setattr(existing, field, value)
        # This copy was accepted, so it arrived now. Only an applied update
        # moves this: a stale replay returned above without touching it, so
        # replaying old data cannot push a record back to the top of the
        # Data Inspector as though something just happened.
        existing.received_at = datetime.now(timezone.utc)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind="referral", updated=True)
    session.add(CareReferral(id=payload.id, **columns))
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
                referral=_stored_json(ref.payload),
                patient=_stored_json(record.payload) if record else None,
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
        patients=[] if ids_only else [_stored_json(r.payload) for r in rows],
    )


# ───────────────────── a facility's working records ─────────────────────
#
# Queue tokens, appointments, medicine stock lines, diagnostic orders,
# maintenance tickets and each facility's bed and equipment report. They were
# kept on the device that made them and nowhere else; they are held here so a
# replacement device gets them back. A facility writes and reads its own, the district-wide
# roles any. Stale replays lose, as for patients.

@app.post(
    "/api/v1/records/facility",
    response_model=IngestReceipt,
    status_code=status.HTTP_202_ACCEPTED,
    tags=["records"],
    summary="Upload a facility working record (queue, appointment, stock, diagnostic, ticket, bed report)",
)
def upload_facility_record(payload: FacilityRecordIn, session: Session = Depends(get_session),
                           request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
                           who: Identity = Depends(require("staff:workspace"))):
    _note(request, f"{payload.kind} {payload.id} of {payload.facility_id}")
    caller = _caller(who)
    key = f"{payload.kind}:{payload.id}"
    existing = session.get(FacilityRecord, key)
    owner = existing.facility_id if existing else payload.facility_id
    if caller and caller.role not in DISTRICT_WIDE and caller.facility_id != owner:
        _refuse(request, f"{payload.kind} {payload.id} belongs to another facility")
    # The facility a record belongs to is not something an edit moves — neither
    # the envelope's facility_id nor the facilityId inside the record itself.
    named = payload.payload.get("facilityId") if isinstance(payload.payload, dict) else None
    if payload.facility_id != owner or (named is not None and named != owner):
        _refuse(request, f"{payload.kind} {payload.id} is filed under {owner}; an upload cannot move it")
    incoming = _believable(payload.updated_at)
    sealed = vault.seal(json.dumps(payload.payload))
    if existing:
        stored = _aware(existing.updated_at)
        if stored and incoming and incoming < stored:
            return IngestReceipt(accepted=True, id=payload.id, kind=payload.kind, duplicate=True)
        # The facility a record belongs to is not something an edit moves.
        existing.updated_at = incoming
        existing.payload = sealed
        existing.received_at = datetime.now(timezone.utc)
        session.add(existing)
        session.commit()
        return IngestReceipt(accepted=True, id=payload.id, kind=payload.kind, updated=True)
    session.add(FacilityRecord(id=key, kind=payload.kind, facility_id=payload.facility_id,
                               updated_at=incoming, payload=sealed))
    session.commit()
    return IngestReceipt(accepted=True, id=payload.id, kind=payload.kind)


@app.get(
    "/api/v1/records/facility",
    dependencies=[Depends(require("staff:workspace", facility_query="facility_id"))],
    response_model=FacilityRecords,
    tags=["records"],
    summary="A facility's working records of one kind, to restore a device",
)
def facility_records(
    facility_id: str = Query(..., description="The facility whose records to return"),
    kind: FacilityRecordKind = Query(...),
    since_days: int = Query(30, ge=1, le=3650, description="Only records changed in this many days"),
    limit: int = Query(2000, ge=1, le=5000),
    session: Session = Depends(get_session),
    request: Request = None,  # type: ignore[assignment]  # injected by FastAPI
):
    since = datetime.now(timezone.utc) - timedelta(days=since_days)
    rows = session.exec(
        select(FacilityRecord)
        .where(FacilityRecord.facility_id == facility_id)
        .where(FacilityRecord.kind == kind)
        .where(FacilityRecord.updated_at >= since)
        .order_by(FacilityRecord.updated_at.desc())
        .limit(limit)
    ).all()
    _note(request, f"{len(rows)} {kind} record(s) of {facility_id}")
    return FacilityRecords(facility_id=facility_id, kind=kind, count=len(rows),
                           records=[_stored_json(r.payload) for r in rows])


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
    Data Inspector (lib/pilot/metrics.ts) are computed from every record here,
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
        records=[_stored_json(r.payload) for r in rows],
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

    This exists for the Data Inspector screen, whose job is to make the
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
                name=vault.unseal(r.name),
                age=r.age,
                gender=r.gender,
                facility_id=r.facility_id,
                triage_priority=r.triage_priority,
                updated_at=r.updated_at,
                received_at=r.received_at,
                payload=_stored_json(r.payload),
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
                reason=vault.unseal(r.reason),
                eta_minutes=r.eta_minutes,
                raised_at=r.raised_at,
                updated_at=r.updated_at,
                received_at=r.received_at,
                payload=_stored_json(r.payload),
            )
            for r in referrals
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
    "/api/v1/district/records-summary",
    dependencies=[Depends(require("analytics:view"))],
    response_model=RecordsSummary,
    tags=["reporting"],
    summary="District totals counted from the records facilities have uploaded",
)
def records_summary(
    days: int = Query(30, ge=1, le=3650, description="Rolling window in days, by when a record last changed"),
    session: Session = Depends(get_session),
):
    """
    Counts only — no names, no payloads are opened.

    `/district/summary` above counts the de-identified reporting tables, which
    nothing in the app fills. This one counts what devices really upload, so the
    District Health Officer's totals no longer depend on which records happened
    to reach their own device.
    """
    since = datetime.now(timezone.utc) - timedelta(days=days)
    load: dict[str, dict] = {}

    def row(facility_id: Optional[str]) -> dict:
        return load.setdefault(facility_id or "unfiled", {
            "patients": 0, "red": 0, "yellow": 0, "green": 0, "referrals_out": 0, "referrals_in": 0,
            "queue_tokens": 0, "appointments": 0, "stock_lines": 0, "last_received_at": None,
        })

    def seen(entry: dict, received: Optional[datetime]) -> None:
        received = _aware(received)
        if received and (entry["last_received_at"] is None or received > entry["last_received_at"]):
            entry["last_received_at"] = received

    untriaged = 0
    patients = session.exec(
        select(PatientRecord.facility_id, PatientRecord.triage_priority, PatientRecord.received_at)
        .where(PatientRecord.updated_at >= since)
    ).all()
    for facility_id, priority, received in patients:
        entry = row(facility_id)
        entry["patients"] += 1
        if priority is None:
            untriaged += 1
        else:
            entry[TriagePriority(priority).value.lower()] += 1
        seen(entry, received)

    referrals = session.exec(
        select(CareReferral.from_facility_id, CareReferral.to_facility_id, CareReferral.status, CareReferral.received_at)
        .where(CareReferral.raised_at >= since)
    ).all()
    open_states = {ReferralStatus.INITIATED, ReferralStatus.ACCEPTED, ReferralStatus.IN_TRANSIT}
    for from_id, to_id, _status, received in referrals:
        row(from_id)["referrals_out"] += 1
        row(to_id)["referrals_in"] += 1
        seen(row(from_id), received)

    working = session.exec(
        select(FacilityRecord.facility_id, FacilityRecord.kind, FacilityRecord.received_at)
        .where(FacilityRecord.updated_at >= since)
    ).all()
    column = {"queue": "queue_tokens", "appointment": "appointments", "stock": "stock_lines"}
    for facility_id, kind, received in working:
        entry = row(facility_id)
        if kind in column:
            entry[column[kind]] += 1
        seen(entry, received)

    statuses = [ReferralStatus(s) for _, _, s, _ in referrals]
    return RecordsSummary(
        window_days=days,
        generated_at=datetime.now(timezone.utc),
        facilities_reporting=sum(1 for k in load if k != "unfiled"),
        patients=len(patients),
        triage=TriageBreakdown(
            red=sum(e["red"] for e in load.values()),
            yellow=sum(e["yellow"] for e in load.values()),
            green=sum(e["green"] for e in load.values()),
        ),
        untriaged=untriaged,
        referrals_raised=len(referrals),
        referrals_open=sum(1 for s in statuses if s in open_states),
        referrals_completed=sum(1 for s in statuses if s == ReferralStatus.COMPLETED),
        referrals_cancelled=sum(1 for s in statuses if s == ReferralStatus.CANCELLED),
        facilities=[FacilityLoad(facility_id=k, **v) for k, v in sorted(load.items())],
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
