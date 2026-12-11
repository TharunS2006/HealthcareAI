"""
Facility working records and server-side totals — `npm run verify:facility-records`

  1. upload     a facility's queue tokens, appointments, stock lines, diagnostic
                orders, maintenance tickets and bed report are held by the
                district service; a stale replay does not overwrite
  2. ownership  a facility writes and reads only its own; district roles any
  3. at rest    payloads are sealed when a record key is set
  4. restore    a replacement device gets back what its predecessor uploaded
  5. totals     the district summary is counted from uploaded records, on the
                service, and only the roles that hold analytics:view read it
  6. migration  the table is made by a migration, and matches the model
"""

import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/facility_records.db"
for name in ("NALAMMESH_RECORD_KEY", "NALAMMESH_DEPLOYMENT_MODE", "NALAMMESH_PRODUCTION_WAIVE",
             "NALAMMESH_RELAY_URL", "NALAMMESH_RELAY_CHECK", "CORS_ORIGINS", "NALAMMESH_CLOCK_TOLERANCE_SECONDS"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:
    import dotenv

    dotenv.load_dotenv = lambda *a, **k: False
except ImportError:
    pass

from session_tokens import TEST_SECRET, bearer  # noqa: E402

os.environ["NALAMMESH_AUTH_SECRET"] = TEST_SECRET

from cryptography.fernet import Fernet  # noqa: E402

os.environ.pop("NALAMMESH_RECORD_KEY_PREVIOUS", None)
os.environ["NALAMMESH_RECORD_KEY"] = Fernet.generate_key().decode()

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import inspect, text  # noqa: E402

from app import migrate, models  # noqa: E402
import app.main as district  # noqa: E402

failures = []


def check(label, condition, detail=""):
    print(f" {'PASS' if condition else 'FAIL'} {label}{'' if condition else f' — {detail}'}")
    if not condition:
        failures.append(label)


NOW = datetime.now(timezone.utc)
iso = lambda dt: dt.isoformat()
MO = bearer("u-mo", "MO", "phc-bhamragad")
MO_OTHER = bearer("u-mo2", "MO", "phc-perimili")
ANM = bearer("u-anm", "ANM", "sc-kothi")
DHO = bearer("u-dho", "DHO")


def record(kind, rid, facility, at, **payload):
    return {"kind": kind, "id": rid, "facility_id": facility, "updated_at": iso(at),
            "payload": {"id": rid, "facilityId": facility, **payload}}


with TestClient(district.app) as client:
    print("\n1. UPLOAD")
    token = record("queue", "Q-1", "phc-bhamragad", NOW - timedelta(minutes=10),
                   patientName="Sunita Wakchaure", status="WAITING")
    r = client.post("/api/v1/records/facility", json=token, headers=MO)
    check("a queue token is accepted (202)", r.status_code == 202 and r.json()["accepted"], r.text)
    r = client.post("/api/v1/records/facility", json=record("appointment", "Q-1", "phc-bhamragad", NOW, patientName="Asha"), headers=MO)
    check("an appointment with the same device id is a separate record", r.status_code == 202 and not r.json().get("updated"), r.text)
    r = client.post("/api/v1/records/facility", json=record("stock", "MED-1", "phc-bhamragad", NOW, name="ORS", currentStock=40), headers=MO)
    check("a stock line is accepted", r.status_code == 202, r.text)
    newer = record("queue", "Q-1", "phc-bhamragad", NOW, patientName="Sunita Wakchaure", status="COMPLETED")
    r = client.post("/api/v1/records/facility", json=newer, headers=MO)
    check("a later change updates it", r.status_code == 202 and r.json().get("updated") is True, r.text)
    r = client.post("/api/v1/records/facility", json=token, headers=MO)
    check("a stale replay is acknowledged and not applied", r.status_code == 202 and r.json().get("duplicate") is True, r.text)
    r = client.post("/api/v1/records/facility", json={**token, "kind": "prescription"}, headers=MO)
    check("an unknown kind is refused (422)", r.status_code == 422)
    ahead = record("stock", "MED-2", "phc-bhamragad", NOW + timedelta(days=30), name="Paracetamol", currentStock=5)
    client.post("/api/v1/records/facility", json=ahead, headers=MO)
    fixed = record("stock", "MED-2", "phc-bhamragad", datetime.now(timezone.utc) + timedelta(seconds=1), name="Paracetamol", currentStock=90)
    r = client.post("/api/v1/records/facility", json=fixed, headers=MO)
    check("a clock set a month ahead does not block the next correct edit", r.json().get("updated") is True, r.text)

    # The kinds added later: diagnostic orders, maintenance tickets, bed reports.
    lab = record("diagnostic", "DX-1", "phc-bhamragad", NOW - timedelta(minutes=5),
                 patientName="Kamala Pawar", testName="Haemoglobin", status="ORDERED")
    ticket = record("ticket", "MT-1", "phc-bhamragad", NOW - timedelta(minutes=5),
                    target={"kind": "EQUIPMENT", "equipment": "OXYGEN_CONCENTRATOR"}, status="OPEN")
    beds = record("resource", "phc-bhamragad", "phc-bhamragad", NOW - timedelta(minutes=5),
                  wards=[{"ward": "GENERAL", "total": 10, "occupied": 4}], updatedBy="Dr Test")
    beds["payload"].pop("id")  # a bed report has no id of its own; it is keyed by facility
    for label, body, newer_fields in (
        ("a diagnostic order", lab, {"status": "COMPLETED", "resultSummary": "Hb 9.1"}),
        ("a maintenance ticket", ticket, {"status": "RESOLVED"}),
        ("a bed and equipment report", beds, {"wards": [{"ward": "GENERAL", "total": 10, "occupied": 7}]}),
    ):
        r = client.post("/api/v1/records/facility", json=body, headers=MO)
        check(f"{label} is accepted (202)", r.status_code == 202 and r.json()["accepted"] and r.json()["kind"] == body["kind"], r.text)
        later = {**body, "updated_at": iso(NOW), "payload": {**body["payload"], **newer_fields}}
        r = client.post("/api/v1/records/facility", json=later, headers=MO)
        check(f"…a later change to {label} updates it", r.status_code == 202 and r.json().get("updated") is True, r.text)
        r = client.post("/api/v1/records/facility", json=body, headers=MO)
        check(f"…and its stale replay is acknowledged, not applied", r.status_code == 202 and r.json().get("duplicate") is True, r.text)
    r = client.post("/api/v1/records/facility", headers=MO,
                    json=record("resource", "phc-perimili", "phc-bhamragad", NOW, wards=[]))
    check("a bed report keyed by another facility's id is refused (422)", r.status_code == 422, r.text)
    r = client.post("/api/v1/records/facility", headers=MO,
                    json={**record("diagnostic", "DX-2", "phc-bhamragad", NOW), "payload": {"id": "DX-2", "facilityId": "phc-perimili"}})
    check("a record naming another facility inside is refused (422)", r.status_code == 422, r.text)

    print("\n2. OWNERSHIP")
    check("no token → 401", client.post("/api/v1/records/facility", json=token).status_code == 401)
    r = client.post("/api/v1/records/facility", json=record("queue", "Q-9", "phc-bhamragad", NOW, status="WAITING"), headers=MO_OTHER)
    check("another facility cannot file a record under this one (403)", r.status_code == 403, r.text)
    hijack = record("queue", "Q-1", "phc-perimili", NOW + timedelta(seconds=30), status="NO_SHOW")
    r = client.post("/api/v1/records/facility", json=hijack, headers=MO_OTHER)
    check("…nor overwrite one by claiming it for itself (403)", r.status_code == 403, r.text)
    for kind, rid in (("diagnostic", "DX-1"), ("ticket", "MT-1")):
        r = client.post("/api/v1/records/facility", headers=MO_OTHER,
                        json=record(kind, rid, "phc-perimili", NOW + timedelta(seconds=30), status="CANCELLED"))
        check(f"…nor overwrite its {kind} (403)", r.status_code == 403, r.text)
        r = client.post("/api/v1/records/facility", headers=MO_OTHER,
                        json=record(kind, f"{rid}-new", "phc-bhamragad", NOW, status="OPEN"))
        check(f"…nor file a new {kind} under it (403)", r.status_code == 403, r.text)
    r = client.post("/api/v1/records/facility", headers=MO_OTHER,
                    json=record("resource", "phc-bhamragad", "phc-bhamragad", NOW + timedelta(seconds=30), wards=[]))
    check("…nor overwrite its bed report (403)", r.status_code == 403, r.text)
    r = client.post("/api/v1/records/facility", headers=MO_OTHER,
                    json=record("resource", "phc-perimili", "phc-perimili", NOW, wards=[]))
    check("a facility files its own bed report (202)", r.status_code == 202, r.text)
    for kind in ("diagnostic", "ticket", "resource"):
        check(f"another facility cannot read its {kind} records (403)",
              client.get(f"/api/v1/records/facility?facility_id=phc-bhamragad&kind={kind}", headers=MO_OTHER).status_code == 403)
    r = client.post("/api/v1/records/facility", headers=DHO,
                    json=record("ticket", "MT-1", "phc-bhamragad", NOW + timedelta(seconds=60), status="ASSIGNED"))
    check("the DHO can update a facility's ticket (202)", r.status_code == 202 and r.json().get("updated") is True, r.text)
    r = client.post("/api/v1/records/facility", headers=DHO,
                    json=record("ticket", "MT-1", "phc-perimili", NOW + timedelta(seconds=120), status="RESOLVED"))
    check("…but not move it to another facility, even as the DHO (403)", r.status_code == 403, r.text)
    check("another facility cannot read them (403)",
          client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=queue", headers=MO_OTHER).status_code == 403)
    check("the DHO can read any facility's (200)",
          client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=queue", headers=DHO).status_code == 200)

    print("\n3. AT REST")
    with district.engine.connect() as c:
        raw = [row[0] for row in c.execute(text("SELECT payload FROM facility_records"))]
    check("no stored payload shows a patient's name", raw and not any("Sunita" in p or "Asha" in p or "Kamala" in p for p in raw))

    print("\n4. RESTORE")
    r = client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=queue", headers=MO)
    body = r.json()
    check("the facility gets its queue back, newest copy", r.status_code == 200 and body["count"] == 1
          and body["records"][0]["status"] == "COMPLETED" and body["records"][0]["patientName"] == "Sunita Wakchaure", r.text)
    r = client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=stock", headers=MO)
    stock = {x["id"]: x for x in r.json()["records"]}
    check("…and its stock register", set(stock) == {"MED-1", "MED-2"} and stock["MED-2"]["currentStock"] == 90, r.text)
    r = client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=diagnostic", headers=MO)
    labs = r.json()["records"]
    check("…its diagnostic orders, newest copy, with the patient's name", r.status_code == 200 and len(labs) == 1
          and labs[0]["status"] == "COMPLETED" and labs[0]["patientName"] == "Kamala Pawar", r.text)
    r = client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=ticket", headers=MO)
    tickets = r.json()["records"]
    check("…its maintenance tickets, newest copy", r.status_code == 200 and len(tickets) == 1 and tickets[0]["status"] == "ASSIGNED", r.text)
    r = client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=resource", headers=MO)
    reports = r.json()["records"]
    check("…and its own bed report only, newest copy", r.status_code == 200 and len(reports) == 1
          and reports[0]["facilityId"] == "phc-bhamragad" and reports[0]["wards"][0]["occupied"] == 7, r.text)
    old_ticket = record("ticket", "MT-OLD", "phc-bhamragad", NOW - timedelta(days=200), status="OPEN")
    client.post("/api/v1/records/facility", json=old_ticket, headers=MO)
    r = client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=ticket&since_days=365", headers=MO)
    check("a ticket open for months is still returned over a year's window",
          {t["id"] for t in r.json()["records"]} == {"MT-1", "MT-OLD"}, r.text)
    check("an unknown kind cannot be read (422)",
          client.get("/api/v1/records/facility?facility_id=phc-bhamragad&kind=audit", headers=MO).status_code == 422)
    log = client.get("/api/v1/access-log?limit=50", headers=DHO).json()["entries"]
    check("uploads and reads are in the access log", any(e["path"] == "/api/v1/records/facility" and e["method"] == "GET" for e in log)
          and any(e["path"] == "/api/v1/records/facility" and "queue Q-1" in (e.get("detail") or "") for e in log))

    print("\n5. DISTRICT TOTALS, COUNTED ON THE SERVICE")
    def patient(pid, facility, priority, headers):
        return client.post("/api/v1/records/patients", headers=headers, json={
            "id": pid, "name": "Test Person", "age": 30, "gender": "F", "facility_id": facility,
            "triage_priority": priority, "updated_at": iso(NOW), "payload": {"id": pid, "name": "Test Person"}})
    patient("p-1", "phc-bhamragad", "RED", MO); patient("p-2", "phc-bhamragad", "GREEN", MO)
    patient("p-3", "sc-kothi", "YELLOW", ANM); patient("p-4", "sc-kothi", None, ANM)
    r = client.post("/api/v1/records/referrals", headers=ANM, json={
        "id": "ref-1", "patient_id": "p-3", "from_facility_id": "sc-kothi", "to_facility_id": "phc-bhamragad",
        "status": "IN_TRANSIT", "priority": "YELLOW", "raised_at": iso(NOW), "updated_at": iso(NOW),
        "payload": {"id": "ref-1", "patientId": "p-3"}})
    check("(a referral uploads)", r.status_code == 202, r.text)
    check("a Medical Officer cannot read district totals (403)", client.get("/api/v1/district/records-summary", headers=MO).status_code == 403)
    r = client.get("/api/v1/district/records-summary", headers=DHO)
    s = r.json()
    check("the DHO can (200)", r.status_code == 200, r.text)
    check("patients and triage colours are counted", s["patients"] == 4 and s["triage"] == {"red": 1, "yellow": 1, "green": 1} and s["untriaged"] == 1, str(s))
    check("referrals are counted by state", s["referrals_raised"] == 1 and s["referrals_open"] == 1 and s["referrals_completed"] == 0, str(s))
    by = {f["facility_id"]: f for f in s["facilities"]}
    check("each facility has its own row", by["phc-bhamragad"]["patients"] == 2 and by["phc-bhamragad"]["referrals_in"] == 1
          and by["sc-kothi"]["referrals_out"] == 1 and by["phc-bhamragad"]["queue_tokens"] == 1
          and by["phc-bhamragad"]["appointments"] == 1 and by["phc-bhamragad"]["stock_lines"] == 2, str(by))
    # phc-bhamragad and sc-kothi through patients, phc-perimili through its own bed report (section 2).
    check("facilities reporting is counted", s["facilities_reporting"] == 3, str(s["facilities_reporting"]))
    check("the answer carries no names", "Test Person" not in r.text and "Sunita" not in r.text)

    print("\n6. MIGRATION")
    insp = inspect(district.engine)
    check("the database is at the newest revision", migrate.current(district.engine) == "0002", str(migrate.current(district.engine)))
    cols = {c["name"] for c in insp.get_columns("facility_records")}
    check("the migrated table has the model's columns", cols == set(models.FacilityRecord.model_fields), str(cols))

print(f"\n{'ALL CHECKS PASSED' if not failures else str(len(failures)) + ' FAILED: ' + '; '.join(failures)}")
sys.exit(1 if failures else 0)
