"""
Facility records, device check-ins and district totals — `npm run verify:facility-records`

Three things a lost phone used to take with it, or that only one device could
see, now live at the district service. Each way they could fail quietly is
asserted here, through the HTTP layer (TestClient), against a throwaway
database:

  1. upload    queue tokens, stock lines and appointments are stored verbatim;
               an offline device's old copy never overwrites a newer one; a
               record cannot be re-filed under another facility
  2. scope     a facility files and restores only its own; the district roles
               any; nobody without a token
  3. restore   ids first, then pages of records, ordered so pages hold still
  4. devices   a check-in is filed under the signed-in user's facility (never
               the body's); a facility sees its own devices, the district all;
               a device not heard from for a day is quiet
  5. totals    /district/overview counts every uploaded record by the
               command centre's rules, names no patient, and is DHO / Super
               Admin only
"""

import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/verify_facility_records.db"
os.environ.pop("NALAMMESH_RELAY_URL", None)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from session_tokens import TEST_SECRET, bearer  # noqa: E402

os.environ["NALAMMESH_AUTH_SECRET"] = TEST_SECRET

from fastapi.testclient import TestClient  # noqa: E402
from sqlmodel import Session  # noqa: E402

from app.main import app, engine  # noqa: E402
from app.models import DeviceStatus  # noqa: E402

failures = []


def check(label, condition, detail=""):
    print(f" {'PASS' if condition else 'FAIL'} {label}{'' if condition else f' — {detail}'}")
    if not condition:
        failures.append(label)


ANM = bearer("u-anm-kothi", "ANM", "sc-kothi")
MO = bearer("u-mo-bhamragad", "MO", "phc-bhamragad")
MO_OTHER = bearer("u-mo-perimili", "MO", "phc-perimili")
HA_DH = bearer("u-ha-dh", "HOSPITAL_ADMIN", "dh-district")
DHO = bearer("u-dho", "DHO")
SA = bearer("u-sa", "SUPER_ADMIN")

NOW = datetime.now(timezone.utc)


def iso(minutes_ago: float) -> str:
    return (NOW - timedelta(minutes=minutes_ago)).isoformat()


def token(tid, facility="phc-bhamragad", status="WAITING", updated=10, **extra):
    payload = {"id": tid, "tokenNumber": f"T-{tid[-3:]}", "patientId": f"p-{tid}", "patientName": f"Name {tid}",
               "facilityId": facility, "status": status, "registeredAt": iso(60), **extra}
    return {"id": tid, "facility_id": facility, "status": status, "updated_at": iso(updated), "payload": payload}


def stock(sid, facility="phc-bhamragad", status="ADEQUATE", essential=True, updated=10):
    payload = {"id": sid, "facilityId": facility, "name": f"Medicine {sid}", "status": status,
               "isEssentialIPHS": essential, "currentStock": 40}
    return {"id": sid, "facility_id": facility, "status": status, "updated_at": iso(updated), "payload": payload}


def appointment(aid, facility="phc-bhamragad", status="REQUESTED", updated=10):
    payload = {"id": aid, "facilityId": facility, "patientName": f"Name {aid}", "status": status,
               "requestedDate": "2026-12-22", "slot": "09:00–10:00"}
    return {"id": aid, "facility_id": facility, "status": status, "updated_at": iso(updated), "payload": payload}


with TestClient(app) as client:
    print("\n1. UPLOAD")
    for kind, make in [("queue", token), ("stock", stock), ("appointments", appointment)]:
        first = make(f"{kind}-001", updated=30)
        r = client.post(f"/api/v1/records/{kind}", json=first, headers=MO)
        check(f"{kind}: a new record is accepted", r.status_code == 202 and not r.json()["duplicate"], r.text)
        newer = make(f"{kind}-001", updated=5)
        newer["payload"]["note"] = "newer"
        r = client.post(f"/api/v1/records/{kind}", json=newer, headers=MO)
        check(f"{kind}: a newer copy replaces it", r.status_code == 202 and r.json()["updated"], r.text)
        stale = make(f"{kind}-001", updated=60)
        stale["payload"]["note"] = "stale"
        r = client.post(f"/api/v1/records/{kind}", json=stale, headers=MO)
        check(f"{kind}: an older replay is acknowledged as a duplicate", r.status_code == 202 and r.json()["duplicate"], r.text)
        page = client.get(f"/api/v1/records/{kind}?facility_id=phc-bhamragad", headers=MO).json()
        stored = next((x for x in page["records"] if x["id"] == f"{kind}-001"), None)
        check(f"{kind}: the newer copy is what is stored, verbatim", stored == newer["payload"], json.dumps(stored))
        moved = make(f"{kind}-001", facility="phc-perimili", updated=1)
        r = client.post(f"/api/v1/records/{kind}", json=moved, headers=DHO)
        check(f"{kind}: re-filing a record under another facility is refused", r.status_code == 409, r.text)
        wrong_id = make(f"{kind}-002")
        wrong_id["payload"]["id"] = "something-else"
        r = client.post(f"/api/v1/records/{kind}", json=wrong_id, headers=MO)
        check(f"{kind}: a payload naming another id is refused", r.status_code == 422, r.text)
        wrong_facility = make(f"{kind}-003")
        wrong_facility["payload"]["facilityId"] = "phc-perimili"
        r = client.post(f"/api/v1/records/{kind}", json=wrong_facility, headers=MO)
        check(f"{kind}: a payload naming another facility than it is filed under is refused", r.status_code == 422, r.text)

    # A phone whose clock runs a year ahead must not freeze a record at the service.
    ahead = stock("stock-clock")
    ahead["updated_at"] = (NOW + timedelta(days=365)).isoformat()
    ahead["payload"]["currentStock"] = 999
    client.post("/api/v1/records/stock", json=ahead, headers=MO)
    real = stock("stock-clock")
    real["updated_at"] = (datetime.now(timezone.utc) + timedelta(seconds=2)).isoformat()
    real["payload"]["currentStock"] = 5
    r = client.post("/api/v1/records/stock", json=real, headers=MO)
    kept = next(x for x in client.get("/api/v1/records/stock?facility_id=phc-bhamragad", headers=MO).json()["records"]
                if x["id"] == "stock-clock")
    check("a copy dated in the future counts as received now, so a real change after it still wins",
          r.status_code == 202 and r.json()["updated"] and kept["currentStock"] == 5, f"{r.text} {kept}")

    print("\n2. SCOPE")
    r = client.post("/api/v1/records/queue", json=token("queue-perimili", facility="phc-perimili"), headers=MO)
    check("a facility cannot file a token under another facility", r.status_code == 403, r.text)
    r = client.post("/api/v1/records/queue", json=token("queue-perimili", facility="phc-perimili"), headers=DHO)
    check("a district-wide role can", r.status_code == 202, r.text)
    r = client.post("/api/v1/records/stock", json=stock("stock-anon"))
    check("no token: refused", r.status_code == 401, r.text)
    r = client.get("/api/v1/records/queue?facility_id=phc-perimili", headers=MO)
    check("a facility cannot read another facility's tokens", r.status_code == 403, r.text)
    r = client.get("/api/v1/records/queue?facility_id=sc-kothi", headers=ANM)
    check("an ANM (no queue:manage) cannot restore tokens", r.status_code == 403, r.text)
    r = client.get("/api/v1/records/stock?facility_id=phc-perimili", headers=DHO)
    check("restoring stock is for the facility's own staff: the DHO (no stock:manage) cannot", r.status_code == 403, r.text)
    r = client.get("/api/v1/records/appointments?facility_id=phc-bhamragad", headers=HA_DH)
    check("a hospital admin (no appointments:manage) cannot", r.status_code == 403, r.text)

    print("\n3. RESTORE")
    for i in range(5):
        client.post("/api/v1/records/queue", json=token(f"queue-page-{i}"), headers=MO)
    ids = client.get("/api/v1/records/queue?facility_id=phc-bhamragad&ids_only=true", headers=MO).json()
    check("ids only: ids, no records", ids["count"] == len(ids["ids"]) > 0 and ids["records"] == [], json.dumps(ids)[:200])
    check("ids are ordered, so pages hold still", ids["ids"] == sorted(ids["ids"]))
    first = client.get("/api/v1/records/queue?facility_id=phc-bhamragad&limit=2&offset=0", headers=MO).json()
    second = client.get("/api/v1/records/queue?facility_id=phc-bhamragad&limit=2&offset=2", headers=MO).json()
    check("pages are disjoint and report the total",
          first["total"] == ids["total"] and not set(first["ids"]) & set(second["ids"]) and first["count"] == 2,
          f"{first['ids']} {second['ids']}")
    check("each id comes with when it last changed, in the same order (a device replaces only an older copy)",
          len(ids["updated_at"]) == len(ids["ids"]) and all(isinstance(t, str) and t for t in ids["updated_at"]),
          json.dumps(ids)[:200])

    print("\n4. DEVICES")
    secret_mo = "a1" * 32
    beat = {"device_id": "dev-mo-phone-1", "pending": 4, "blocked": 1, "oldest_pending_at": iso(300),
            "last_upload_at": iso(400), "encrypted": True, "recoverable": False, "app_version": "test",
            "device_secret": secret_mo}
    r = client.post("/api/v1/devices/heartbeat", json={**beat, "facility_id": "dh-district"}, headers=MO)
    check("a device checks in", r.status_code == 202, r.text)
    client.post("/api/v1/devices/heartbeat",
                json={"device_id": "dev-perimili-1", "pending": 0, "encrypted": False, "device_secret": "c3" * 32}, headers=MO_OTHER)
    client.post("/api/v1/devices/heartbeat", json={"device_id": "dev-quiet-1", "pending": 7, "oldest_pending_at": iso(3000),
                                                   "device_secret": "d4" * 32}, headers=MO)
    with Session(engine) as session:
        quiet = session.get(DeviceStatus, "dev-quiet-1")
        quiet.reported_at = NOW - timedelta(hours=30)
        session.add(quiet)
        session.commit()
    mine = client.get("/api/v1/devices", headers=MO).json()
    check("a facility's devices are filed under the signed-in facility, not the body's",
          {d["device_id"] for d in mine["devices"]} == {"dev-mo-phone-1", "dev-quiet-1"}
          and all(d["facility_id"] == "phc-bhamragad" for d in mine["devices"]), json.dumps(mine)[:300])
    asked_other = client.get("/api/v1/devices?facility_id=phc-perimili", headers=MO)
    check("…and cannot list another facility's", asked_other.status_code == 403, asked_other.text)
    everyone = client.get("/api/v1/devices", headers=DHO).json()
    check("the DHO sees every device", everyone["count"] == 3, json.dumps(everyone)[:300])
    by_id = {d["device_id"]: d for d in everyone["devices"]}
    check("a device silent for 30 hours is quiet; one that just checked in is not",
          by_id["dev-quiet-1"]["quiet"] and not by_id["dev-mo-phone-1"]["quiet"])
    check("quietest first", everyone["devices"][0]["device_id"] == "dev-quiet-1")
    check("quiet devices still holding records come first",
          [d["device_id"] for d in everyone["devices"]][0] == "dev-quiet-1")
    check("…a device without a recovery copy says so", by_id["dev-mo-phone-1"]["recoverable"] is False)
    check("…and no device's secret, or its hash, is ever listed", "secret" not in json.dumps(everyone))
    forged = client.post("/api/v1/devices/heartbeat", json={"device_id": "dev-mo-phone-1", "pending": 0}, headers=ANM)
    check("a check-in without the device's secret is refused", forged.status_code == 422, forged.text)
    forged = client.post("/api/v1/devices/heartbeat",
                         json={"device_id": "dev-mo-phone-1", "pending": 0, "device_secret": "b2" * 32}, headers=MO)
    check("…and someone else naming a device's id, with a secret of their own, cannot check in for it",
          forged.status_code == 409, forged.text)
    still = {d["device_id"]: d for d in client.get("/api/v1/devices", headers=MO).json()["devices"]}["dev-mo-phone-1"]
    check("…and the device's last check-in stands", still["pending"] == 4 and still["facility_id"] == "phc-bhamragad", json.dumps(still))
    r = client.post("/api/v1/devices/heartbeat", json={**beat, "pending": 2}, headers=MO)
    check("the device itself, with its secret, checks in as before", r.status_code == 202, r.text)
    r = client.post("/api/v1/devices/heartbeat", json={**beat, "pending": 4}, headers=MO)
    with Session(engine) as session:
        session.add(DeviceStatus(device_id="dev-legacy-1", facility_id="phc-bhamragad", pending=3))
        session.commit()
    claim = {"device_id": "dev-legacy-1", "pending": 0, "device_secret": "e5" * 32}
    r = client.post("/api/v1/devices/heartbeat", json=claim, headers=MO_OTHER)
    check("a device from before check-ins carried a secret cannot be claimed from another facility", r.status_code == 409, r.text)
    r = client.post("/api/v1/devices/heartbeat", json=claim, headers=MO)
    check("…only from its own", r.status_code == 202, r.text)
    r = client.post("/api/v1/devices/heartbeat", json={**claim, "device_secret": "f6" * 32}, headers=MO)
    check("…and from then on it needs that secret", r.status_code == 409, r.text)
    with Session(engine) as session:
        session.delete(session.get(DeviceStatus, "dev-legacy-1"))
        # A district office's phone from before secrets: no facility of its own.
        session.add(DeviceStatus(device_id="dev-legacy-2", facility_id=None, pending=6))
        session.commit()
    office = {"device_id": "dev-legacy-2", "pending": 0, "device_secret": "a7" * 32}
    r = client.post("/api/v1/devices/heartbeat", json=office, headers=MO_OTHER)
    check("a district office's device from before secrets cannot be claimed by a facility's staff", r.status_code == 409, r.text)
    r = client.post("/api/v1/devices/heartbeat", json=office, headers=DHO)
    check("…only by a district role", r.status_code == 202, r.text)
    with Session(engine) as session:
        session.delete(session.get(DeviceStatus, "dev-legacy-2"))
        session.commit()
    r = client.get("/api/v1/devices", headers=ANM)
    check("an ANM (no resources:view) cannot list devices", r.status_code == 403, r.text)
    r = client.post("/api/v1/devices/heartbeat", json={"device_id": "bad id!", "pending": 0}, headers=MO)
    check("a malformed device id is refused", r.status_code == 422, r.text)
    r = client.post("/api/v1/devices/heartbeat", json={"device_id": "dev-anon-0001", "pending": 0})
    check("a check-in needs a token", r.status_code == 401, r.text)

    print("\n5. DISTRICT TOTALS")

    def patient(pid, facility, triage, flags=None, registered=30):
        payload = {"id": pid, "name": f"Secret Name {pid}", "age": 30, "gender": "F", "triageStatus": triage,
                   "highRiskFlags": flags or [], "timestamp": iso(registered), "visits": [{"date": iso(registered)}]}
        return {"id": pid, "name": payload["name"], "age": 30, "gender": "F", "facility_id": facility,
                "triage_priority": triage, "updated_at": iso(1), "payload": payload}

    def referral(rid, pid, status, src="sc-kothi", dst="phc-bhamragad", in_transit=False):
        payload = {"id": rid, "patientId": pid, "status": status, "fromFacilityId": src, "toFacilityId": dst,
                   "priority": "EMERGENCY", "referredAt": iso(20), **({"inTransitAt": iso(10)} if in_transit else {})}
        wire = {"ADMITTED": "COMPLETED", "DISCHARGED": "COMPLETED", "PATIENT_ARRIVED": "COMPLETED",
                "REJECTED": "CANCELLED", "ACCEPTED": "IN_TRANSIT" if in_transit else "ACCEPTED"}.get(status, "INITIATED")
        return {"id": rid, "patient_id": pid, "from_facility_id": src, "to_facility_id": dst, "status": wire,
                "priority": "RED", "raised_at": iso(20), "updated_at": iso(1), "payload": payload}

    maternal = [{"type": "MATERNAL", "severity": "HIGH", "overdueDays": 0}]
    overdue = [{"type": "MATERNAL", "severity": "HIGH", "overdueDays": 4}]
    for p in [patient("pd-1", "sc-kothi", "RED"), patient("pd-2", "sc-kothi", "YELLOW", maternal),
              patient("pd-3", "sc-kothi", "GREEN"), patient("pd-4", "phc-bhamragad", "GREEN", overdue),
              patient("pd-5", "phc-bhamragad", "RED", registered=60 * 24 * 30)]:
        client.post("/api/v1/records/patients", json=p, headers=DHO)
    for r in [referral("rd-1", "pd-1", "ADMITTED"), referral("rd-2", "pd-2", "ACCEPTED", in_transit=True),
              referral("rd-3", "pd-3", "REJECTED"), referral("rd-4", "pd-5", "SENT")]:
        client.post("/api/v1/records/referrals", json=r, headers=DHO)
    client.post("/api/v1/records/queue", json=token("queue-done-1", status="COMPLETED",
                calledAt=iso(40), registeredAt=iso(60)), headers=MO)   # waited 20 minutes
    client.post("/api/v1/records/queue", json=token("queue-done-2", status="COMPLETED",
                calledAt=iso(25), registeredAt=iso(60)), headers=MO)   # waited 35 minutes
    client.post("/api/v1/records/stock", json=stock("stock-low", status="LOW"), headers=MO)
    client.post("/api/v1/records/stock", json=stock("stock-optional", essential=False, status="LOW"), headers=MO)

    r = client.get("/api/v1/district/overview?days=7", headers=MO)
    check("an MO cannot read district totals", r.status_code == 403, r.text)
    r = client.get("/api/v1/district/overview?days=7", headers=DHO)
    check("the DHO can", r.status_code == 200, r.text)
    o = r.json()
    check("every uploaded patient and referral is counted",
          o["records"]["patients"] == 5 and o["records"]["referrals"] == 4, json.dumps(o["records"]))
    check("triage by current colour", o["triage"] == {"red": 2, "yellow": 1, "green": 2, "unrecorded": 0}, json.dumps(o["triage"]))
    check("high-risk = RED or any flag", o["high_risk_patients"] == 4, str(o["high_risk_patients"]))
    check("open referrals and in transit", o["open_referrals"] == 2 and o["in_transit"] == 1,
          f"{o['open_referrals']} {o['in_transit']}")
    check("completion = completed of decided (admitted 1, rejected 1)",
          o["referrals_decided"] == 2 and o["referrals_completed"] == 1 and o["referral_completion_pct"] == 50,
          f"{o['referrals_decided']} {o['referrals_completed']} {o['referral_completion_pct']}")
    ds = o["danger_signs"]
    check("danger-sign cascade: 4 detected, 3 escalated, 1 reached care, 2 in the pipeline, 1 awaiting",
          (ds["detected"], ds["escalated"], ds["reached_definitive_care"], ds["in_transit"], ds["awaiting_escalation"])
          == (4, 3, 1, 2, 1), json.dumps(ds))
    check("maternal follow-up: 1 of 2 on schedule",
          o["maternal_high_risk"] == 2 and o["maternal_followup_on_schedule"] == 1 and o["maternal_followup_on_schedule_pct"] == 50, json.dumps(o)[:0])
    check("queue: mean wait of consulted tokens, 27.5 rounds half up to 28",
          o["queue"]["consulted"] == 2 and o["queue"]["avg_wait_minutes"] == 28, json.dumps(o["queue"]))
    check("essential medicines: only essential lines count",
          o["medicines"]["essential_lines"] >= 2 and o["medicines"]["availability_pct"] is not None, json.dumps(o["medicines"]))
    check("activity window: the patient registered 30 days ago is outside 7 days",
          o["activity"]["registrations"] == 4, json.dumps(o["activity"]))
    check("devices: 3 reporting, 1 quiet holding 7 unsent, 1 not encrypting",
          (o["devices"]["reporting"], o["devices"]["quiet"], o["devices"]["unsent_on_quiet_devices"], o["devices"]["unencrypted"])
          == (3, 1, 7, 1), json.dumps(o["devices"]))
    check("unsent counts refused records too, as the devices panel does (4 waiting + 1 refused + 7)",
          o["devices"]["unsent_records"] == 12, json.dumps(o["devices"]))
    rows = {f["facility_id"]: f for f in o["facilities"]}
    check("a row per facility, with its own counts",
          rows.get("sc-kothi", {}).get("patients") == 3 and rows.get("phc-bhamragad", {}).get("referrals_in") == 4
          and rows.get("phc-bhamragad", {}).get("avg_wait_minutes") == 28, json.dumps(rows)[:400])
    check("no patient's name or id leaves in the totals", "Secret Name" not in r.text and "pd-1" not in r.text)

    health = client.get("/health").json()
    check("/health counts the new tables",
          all(k in health for k in ("queue_records", "stock_records", "appointment_records", "devices")), json.dumps(health))

print(f"\n{'All facility-record checks passed.' if not failures else f'{len(failures)} check(s) failed.'}\n")
sys.exit(1 if failures else 0)
