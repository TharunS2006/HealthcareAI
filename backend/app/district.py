"""
District totals, computed from the records devices uploaded.

The command centre used to count only what the District Health Officer's own
device held — whatever the relay had delivered to it. These functions compute
the same figures here, over every record the district service holds, so the
totals no longer depend on which device is looking or when it last synced.

Each rule mirrors the app's own, so the two cannot drift apart unnoticed:

  triage, high-risk, open/in-transit, completion  app/dashboard/page.tsx
  danger-sign cascade                             computeDangerSignTelemetry,
                                                  lib/analytics/facilityMetrics.ts
  open referral, and what the sender was told     isOpenCase and standingOf,
                                                  lib/referrals/workflow.ts
  queue wait                                      registration to call, consulted tokens

scripts/verify-district-overview.mts runs the app's functions and these on the
same records and requires the same answers. Percentages round half up, as
JavaScript's Math.round does, not to even as Python's round() would.

Pure functions over the devices' JSON payloads: no database, no request.
"""

import math
from datetime import datetime, timedelta, timezone
from typing import Iterable, Optional

# The facility's own record of the patient: a report changes nothing after it.
RECORDED = frozenset({"PATIENT_ARRIVED", "ADMITTED", "DISCHARGED"})
# What a report says of a patient the facility has not recorded (standingOf).
STANDING_FROM_REPORT = {
    "ARRIVED": "PATIENT_ARRIVED",
    "ADMITTED": "ADMITTED",
    "TREATED": "DISCHARGED",
    "ELSEWHERE": "ENDED",
    "NOT_GONE": "ENDED",
    "DIED": "ENDED",
}
# ... and these only while the facility has not answered in the app.
ANSWER_FROM_REPORT = {"WILL_TAKE": "ACCEPTED", "CANNOT_TAKE": "REJECTED"}
UNANSWERED = frozenset({"CREATED", "SENT", "DELIVERED", "ACKNOWLEDGED"})
# lib/referrals/workflow.ts: phaseOf() AWAITING, plus ACCEPTED.
OPEN_STATUSES = frozenset({"CREATED", "SENT", "DELIVERED", "ACKNOWLEDGED", "ACCEPTED"})
# Arrived, or not coming: off the pre-arrival board. Named one by one because an
# older app sends statuses that OPEN_STATUSES does not have (INITIATED, IN_TRANSIT).
NOT_EN_ROUTE = frozenset({"PATIENT_ARRIVED", "ADMITTED", "DISCHARGED", "REJECTED", "ENDED"})
# lib/analytics/facilityMetrics.ts IN_PIPELINE.
IN_PIPELINE = frozenset({"CREATED", "SENT", "DELIVERED", "ACKNOWLEDGED", "ACCEPTED", "PATIENT_ARRIVED"})
COMPLETED = frozenset({"PATIENT_ARRIVED", "ADMITTED", "DISCHARGED"})
DEFINITIVE_CARE = frozenset({"ADMITTED", "DISCHARGED"})


def js_round(value: float) -> int:
    """Math.round: halves go up (2.5 → 3, -2.5 → -2)."""
    return math.floor(value + 0.5)


def pct(numerator: int, denominator: int) -> Optional[int]:
    """A whole-number percentage, or None when there is nothing to divide by."""
    return None if denominator == 0 else js_round(numerator / denominator * 100)


def parse_time(value) -> Optional[datetime]:
    """An ISO time from a device record as an aware datetime; None for anything else."""
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def standing(referral: dict):
    """
    standingOf(): the facility's status or, where it keeps no record in the
    app, what the sender was told last (a REPORT about the facility the patient
    is referred to now; since the last REROUTE, if they are back at one that
    declined before).
    """
    status = referral.get("status")
    if status in RECORDED:
        return status
    timeline = referral.get("timeline")
    steps = [(parse_time(e.get("at")), e) for e in timeline if isinstance(e, dict)] if isinstance(timeline, list) else []
    steps = [(at, e) for at, e in steps if at is not None]
    here = referral.get("toFacilityId")
    declined = referral.get("routeHistory") or []
    back = any(isinstance(h, dict) and h.get("facilityId") == here for h in declined)
    since = max((at for at, e in steps if e.get("action") == "REROUTE"), default=None) if back else None
    latest = None
    for at, e in steps:
        if e.get("action") != "REPORT" or not isinstance(e.get("report"), dict) or e["report"].get("about") != here:
            continue
        if since is not None and at < since:
            continue
        if latest is None or at >= latest[0]:
            latest = (at, e["report"].get("code"))
    code = latest[1] if latest else None
    if code in STANDING_FROM_REPORT:
        return STANDING_FROM_REPORT[code]
    if code in ANSWER_FROM_REPORT and status in UNANSWERED:
        return ANSWER_FROM_REPORT[code]
    return status


def is_high_risk(patient: dict) -> bool:
    """RED, or any high-risk flag — the dashboard's high-risk list and the danger-sign rule."""
    return patient.get("triageStatus") == "RED" or len(patient.get("highRiskFlags") or []) > 0


def _flags(patient: dict) -> list:
    flags = patient.get("highRiskFlags")
    return flags if isinstance(flags, list) else []


def triage_counts(patients: list) -> dict:
    counts = {"red": 0, "yellow": 0, "green": 0, "unrecorded": 0}
    for p in patients:
        colour = p.get("triageStatus")
        key = colour.lower() if colour in ("RED", "YELLOW", "GREEN") else "unrecorded"
        counts[key] += 1
    return counts


def danger_signs(patients: list, referrals: list) -> dict:
    """computeDangerSignTelemetry, line for line. Its rates are 0, not None, with nothing to divide."""
    flagged = [p for p in patients if is_high_risk(p)]
    by_patient: dict = {}
    for r in referrals:
        by_patient.setdefault(r.get("patientId"), []).append(r)
    escalated = reached = in_transit = 0
    for p in flagged:
        refs = by_patient.get(p.get("id"))
        if not refs:
            continue
        escalated += 1
        standings = [standing(r) for r in refs]
        if any(s in DEFINITIVE_CARE for s in standings):
            reached += 1
        elif any(s in IN_PIPELINE for s in standings):
            in_transit += 1
    detected = len(flagged)
    return {
        "detected": detected,
        "escalated": escalated,
        "reached_definitive_care": reached,
        "awaiting_escalation": detected - escalated,
        "in_transit": in_transit,
        "escalation_rate": pct(escalated, detected) or 0,
        "completion_rate": pct(reached, escalated) or 0,
    }


def referral_completion(referrals: list) -> dict:
    """Of referrals that reached a decision, how many ended with the patient at the facility."""
    decided = [s for s in map(standing, referrals) if s not in OPEN_STATUSES]
    completed = sum(1 for s in decided if s in COMPLETED)
    return {"decided": len(decided), "completed": completed, "pct": pct(completed, len(decided))}


def queue_stats(tokens: list) -> dict:
    """Waiting now, and the mean wait from registration to call over consulted tokens."""
    waits = []
    for q in tokens:
        if q.get("status") != "COMPLETED":
            continue
        registered, called = parse_time(q.get("registeredAt")), parse_time(q.get("calledAt"))
        if not registered or not called:
            continue
        minutes = (called - registered).total_seconds() / 60
        if math.isfinite(minutes) and minutes >= 0:
            waits.append(minutes)
    return {
        "waiting": sum(1 for q in tokens if q.get("status") == "WAITING"),
        "consulted": len(waits),
        "avg_wait_minutes": js_round(sum(waits) / len(waits)) if waits else None,
    }


def medicine_stats(lines: list) -> dict:
    essential = [m for m in lines if m.get("isEssentialIPHS") is True]
    adequate = sum(1 for m in essential if m.get("status") == "ADEQUATE")
    return {"essential_lines": len(essential), "adequate": adequate, "availability_pct": pct(adequate, len(essential))}


def maternal_followup(patients: list) -> dict:
    flagged = [p for p in patients if any(f.get("type") == "MATERNAL" for f in _flags(p) if isinstance(f, dict))]
    on_schedule = sum(
        1 for p in flagged
        if any(f.get("type") == "MATERNAL" and (f.get("overdueDays") or 0) <= 0 for f in _flags(p) if isinstance(f, dict))
    )
    return {"flagged": len(flagged), "on_schedule": on_schedule, "pct": pct(on_schedule, len(flagged))}


def figures(patients: list, referrals: list, tokens: list, lines: list) -> dict:
    """
    Every district figure the command centre shows, from the records: the
    app's districtFigures() (lib/analytics/districtFigures.ts), which the
    dashboard falls back to when this service cannot be reached.
    """
    return {
        "patients": len(patients),
        "triage": triage_counts(patients),
        "high_risk_patients": sum(1 for p in patients if is_high_risk(p)),
        "open_referrals": sum(1 for r in referrals if standing(r) in OPEN_STATUSES),
        "in_transit": sum(1 for r in referrals if standing(r) == "ACCEPTED" and r.get("inTransitAt")),
        "completion": referral_completion(referrals),
        "danger_signs": danger_signs(patients, referrals),
        "queue": queue_stats(tokens),
        "medicines": medicine_stats(lines),
        "maternal": maternal_followup(patients),
    }


def activity(patients: list, referrals: list, since: datetime) -> dict:
    """Registrations, visits and referrals raised since `since`."""
    registrations = visits = 0
    for p in patients:
        at = parse_time(p.get("timestamp"))
        if at and at >= since:
            registrations += 1
        for v in p.get("visits") or []:
            seen = parse_time(v.get("date")) if isinstance(v, dict) else None
            if seen and seen >= since:
                visits += 1
    raised = sum(1 for r in referrals if (parse_time(r.get("referredAt")) or datetime.min.replace(tzinfo=timezone.utc)) >= since)
    return {"registrations": registrations, "visits": visits, "referrals_raised": raised}


def is_quiet(reported_at: Optional[datetime], now: datetime, quiet_hours: int) -> bool:
    if reported_at is None:
        return True
    reported = reported_at if reported_at.tzinfo else reported_at.replace(tzinfo=timezone.utc)
    return now - reported >= timedelta(hours=quiet_hours)


def held_back(d) -> int:
    """
    Records a device holds that the district service does not: waiting to
    upload, and refused by this service (kept on the device, not sent again
    until a fixed build). The devices panel counts the same.
    """
    return (d.pending or 0) + (d.blocked or 0)


def device_summary(devices: Iterable, now: datetime, quiet_hours: int) -> dict:
    """Devices that checked in, those gone quiet, and what they still hold back."""
    reporting = quiet = unsent = unsent_quiet = unencrypted = 0
    oldest: Optional[datetime] = None
    for d in devices:
        reporting += 1
        silent = is_quiet(d.reported_at, now, quiet_hours)
        quiet += 1 if silent else 0
        unsent += held_back(d)
        unsent_quiet += held_back(d) if silent else 0
        unencrypted += 1 if d.encrypted is False else 0
        at = d.oldest_pending_at
        if held_back(d) > 0 and at is not None:
            at = at if at.tzinfo else at.replace(tzinfo=timezone.utc)
            oldest = at if oldest is None or at < oldest else oldest
    return {
        "reporting": reporting,
        "quiet": quiet,
        "unsent_records": unsent,
        "unsent_on_quiet_devices": unsent_quiet,
        "oldest_unsent_at": oldest,
        "unencrypted": unencrypted,
    }


def facility_rows(patients: list, patient_facility: dict, referrals: list, tokens: list, lines: list,
                  devices: list, received: dict, now: datetime, quiet_hours: int) -> list:
    """
    One row per facility that appears anywhere in the records.

    `patient_facility` maps a patient id to the facility it is filed under at
    this service (where it was registered); `received` maps a facility id to
    when its newest record arrived here.
    """
    ids = set(patient_facility.values())
    ids |= {r.get("fromFacilityId") for r in referrals} | {r.get("toFacilityId") for r in referrals}
    ids |= {q.get("facilityId") for q in tokens} | {m.get("facilityId") for m in lines}
    ids |= {d.facility_id for d in devices}
    rows = []
    for fid in sorted(i for i in ids if isinstance(i, str) and i):
        own = [p for p in patients if patient_facility.get(p.get("id")) == fid]
        inbound = [r for r in referrals if r.get("toFacilityId") == fid]
        here_devices = [d for d in devices if d.facility_id == fid]
        stats = queue_stats([q for q in tokens if q.get("facilityId") == fid])
        meds = medicine_stats([m for m in lines if m.get("facilityId") == fid])
        rows.append({
            "facility_id": fid,
            "patients": len(own),
            "red": sum(1 for p in own if p.get("triageStatus") == "RED"),
            "high_risk": sum(1 for p in own if is_high_risk(p)),
            "referrals_out": sum(1 for r in referrals if r.get("fromFacilityId") == fid),
            "referrals_in": len(inbound),
            "open_referrals_in": sum(1 for r in inbound if standing(r) in OPEN_STATUSES),
            "queue_waiting": stats["waiting"],
            "avg_wait_minutes": stats["avg_wait_minutes"],
            "essential_medicines_pct": meds["availability_pct"],
            "devices": len(here_devices),
            "quiet_devices": sum(1 for d in here_devices if is_quiet(d.reported_at, now, quiet_hours)),
            "unsent_records": sum(held_back(d) for d in here_devices),
            "last_received_at": received.get(fid),
        })
    return rows
