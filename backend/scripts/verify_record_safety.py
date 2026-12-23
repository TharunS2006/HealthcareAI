"""
District service record safety — `npm run verify:record-safety`

What a real deployment needs from the record store:

  1. migrations  an empty database is built by migration; one made by the old
                 create_all is adopted; the models and the migrations agree
  2. ownership   a facility writes its own patients and the referrals that name
                 it — nobody else's, by id or by a made-up referral; a referral
                 one hospital declined follows the patient to the next
  3. clocks      a device with its clock set ahead does not win every later edit
  4. encryption  names, referral text and payloads are sealed at rest with a
                 key; old plain rows still read; keys rotate; a wrong key is a
                 clear 503, not a crash
  5. retention   the access log is pruned, never below 180 days
  6. production  a production deployment refuses to start half-configured, and
                 treats an unreachable relay as a refusal
"""

import math
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/record_safety.db"
for name in ("NALAMMESH_RECORD_KEY", "NALAMMESH_RECORD_KEY_PREVIOUS", "NALAMMESH_DEPLOYMENT_MODE", "NALAMMESH_PRODUCTION_WAIVE",
             "NALAMMESH_RELAY_URL", "NALAMMESH_RELAY_CHECK", "ACCESS_LOG_RETENTION_DAYS", "CORS_ORIGINS",
             "NALAMMESH_CLOCK_TOLERANCE_SECONDS"):
    os.environ.pop(name, None)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
try:  # a developer's backend/.env must not leak a key or a mode into this run
    import dotenv

    dotenv.load_dotenv = lambda *a, **k: False
except ImportError:
    pass

from session_tokens import TEST_SECRET, bearer  # noqa: E402

os.environ["NALAMMESH_AUTH_SECRET"] = TEST_SECRET

from cryptography.fernet import Fernet  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, inspect, text  # noqa: E402
from sqlmodel import Session, SQLModel, select  # noqa: E402

from app import access, deployment, migrate, models, vault  # noqa: E402
import app.main as district  # noqa: E402

failures = []


def check(label, condition, detail=""):
    print(f" {'PASS' if condition else 'FAIL'} {label}{'' if condition else f' — {detail}'}")
    if not condition:
        failures.append(label)


NOW = datetime.now(timezone.utc)
ANM = bearer("u-anm-kothi", "ANM", "sc-kothi")
MO_PHC = bearer("u-mo-bhamragad", "MO", "phc-bhamragad")
MO_DH = bearer("u-mo-dh", "MO", "dh-district")
DHO = bearer("u-dho", "DHO")


def patient(pid, name, updated=None, facility="sc-kothi", **extra):
    return {"id": pid, "name": name, "age": 31, "gender": "F", "facility_id": facility, "triage_priority": "YELLOW",
            "updated_at": (updated or NOW).isoformat(), "payload": {"id": pid, "name": name, "phone": "9876500001"}, **extra}


def referral(rid, pid, source="sc-kothi", target="dh-district", updated=None, status="INITIATED", reason="High BP in pregnancy"):
    return {"id": rid, "patient_id": pid, "from_facility_id": source, "to_facility_id": target,
            "status": status, "priority": "RED", "reason": reason, "clinical_summary": "G2P1, 34 weeks, BP 160/110",
            "transport_mode": "AMBULANCE_108", "eta_minutes": 50, "raised_at": NOW.isoformat(),
            "updated_at": (updated or NOW).isoformat(), "payload": {"id": rid, "patientId": pid, "reason": reason}}


def stored(client, pid):
    dump = client.get("/api/v1/store?limit=500", headers=DHO).json()
    return next((p for p in dump["patient_records"] if p["id"] == pid), None)


def stored_referral(client, rid):
    dump = client.get("/api/v1/store?limit=500", headers=DHO).json()
    return next((r for r in dump["care_referrals"] if r["id"] == rid), None)


def raw(table, rid):
    with district.engine.connect() as connection:
        return connection.execute(text(f"SELECT * FROM {table} WHERE id = :id"), {"id": rid}).mappings().first()


# ───────────────────────────── 1. migrations ─────────────────────────────
print("\n1. MIGRATIONS")
TABLES = {"facilities", "encounters", "referrals", "patient_records", "care_referrals", "access_log",
          "facility_records", "device_status"}

fresh = create_engine(f"sqlite:///{_tmp}/fresh.db")
check("an empty database is built by migration", migrate.upgrade(fresh) == "created")
check("…with every table the service uses", TABLES <= set(inspect(fresh).get_table_names()))
check("…and is recorded at the newest revision", migrate.current(fresh) is not None, str(migrate.current(fresh)))
check("starting again changes nothing", migrate.upgrade(fresh) == "upgraded")

from alembic.autogenerate import compare_metadata  # noqa: E402
from alembic.runtime.migration import MigrationContext  # noqa: E402

with fresh.connect() as connection:
    drift = compare_metadata(MigrationContext.configure(connection, opts={"compare_type": True}), SQLModel.metadata)
check("the migrations build exactly the tables the models describe (no change is waiting for a migration)",
      drift == [], str(drift)[:400])

legacy = create_engine(f"sqlite:///{_tmp}/legacy.db")
SQLModel.metadata.create_all(legacy)
with Session(legacy) as session:
    session.add(models.PatientRecord(id="P-OLD", name="Before Migrations", age=40, gender="M", updated_at=NOW, payload="{}"))
    session.commit()
check("a database made by the old create_all is adopted, not rebuilt", migrate.upgrade(legacy) == "stamped")
with Session(legacy) as session:
    check("…and keeps its rows", session.get(models.PatientRecord, "P-OLD") is not None)
check("…and is now under migrations", migrate.current(legacy) is not None)

partial = create_engine(f"sqlite:///{_tmp}/partial.db")
with partial.begin() as connection:
    connection.execute(text("CREATE TABLE facilities (id VARCHAR PRIMARY KEY)"))
try:
    migrate.upgrade(partial)
    check("a half-built database is refused rather than guessed at", False, "no error")
except RuntimeError as exc:
    check("a half-built database is refused rather than guessed at", "missing" in str(exc), str(exc)[:200])

with TestClient(district.app) as client:
    health = client.get("/health").json()
    check("the service migrates its own database at startup", health.get("schema_revision") is not None, str(health))
    check("/health reports the mode and whether records are encrypted",
          health.get("deployment_mode") == "development" and health.get("records_encrypted") is False, str(health))

    # ───────────────────────────── 2. ownership ─────────────────────────────
    print("\n2. OWNERSHIP")
    r = client.post("/api/v1/records/patients", json=patient("P-1", "Sunita Kowe"), headers=ANM)
    check("a facility uploads its own patient", r.status_code == 202, r.text[:200])

    r = client.post("/api/v1/records/patients", json=patient("P-1", "OVERWRITTEN", NOW + timedelta(minutes=2)), headers=MO_PHC)
    check("another facility cannot overwrite it by id (403)", r.status_code == 403, f"{r.status_code} {r.text[:200]}")
    check("…and the record is untouched", (stored(client, "P-1") or {}).get("name") == "Sunita Kowe", str(stored(client, "P-1"))[:200])

    r = client.post("/api/v1/records/patients", json=patient("P-FORGED", "Forged", facility="sc-kothi"), headers=MO_PHC)
    check("…nor file a new record under a facility that is not theirs (403)", r.status_code == 403, f"{r.status_code}")
    r = client.post("/api/v1/records/patients", json=patient("P-2", "Walk In", facility=None), headers=MO_PHC)
    check("a record uploaded with no facility is filed under the uploader's", r.status_code == 202 and (stored(client, "P-2") or {}).get("facility_id") == "phc-bhamragad",
          str(stored(client, "P-2"))[:200])

    r = client.post("/api/v1/records/referrals", json=referral("R-1", "P-1"), headers=MO_DH)
    check("a referral that is not on record cannot be raised by the receiving side (403, retried by the app)", r.status_code == 403, f"{r.status_code}")
    r = client.post("/api/v1/records/referrals", json=referral("R-FAKE", "P-1", source="phc-bhamragad", target="phc-bhamragad"), headers=MO_PHC)
    check("a made-up referral does not open another facility's patient (403)", r.status_code == 403, f"{r.status_code}")
    r = client.post("/api/v1/records/patients", json=patient("P-1", "OVERWRITTEN", NOW + timedelta(minutes=2)), headers=MO_PHC)
    check("…and that patient stays closed to them", r.status_code == 403, f"{r.status_code}")

    r = client.post("/api/v1/records/patients", json=patient("P-1", "Sunita K (DH edit)", NOW + timedelta(minutes=3)), headers=MO_DH)
    check("the receiving hospital's edit waits while the referral has not arrived (403)", r.status_code == 403, f"{r.status_code}")
    r = client.post("/api/v1/records/referrals", json=referral("R-1", "P-1"), headers=ANM)
    check("the referring facility raises the referral", r.status_code == 202, r.text[:200])
    r = client.post("/api/v1/records/patients", json=patient("P-1", "Sunita K (DH edit)", NOW + timedelta(minutes=3), facility="dh-district"), headers=MO_DH)
    check("…after which the receiving hospital can update the patient", r.status_code == 202 and r.json().get("updated") is True, r.text[:200])
    row = stored(client, "P-1") or {}
    check("…without the record being re-filed under the hospital", row.get("name") == "Sunita K (DH edit)" and row.get("facility_id") == "sc-kothi", str(row)[:200])

    r = client.post("/api/v1/records/referrals", json=referral("R-1", "P-1", status="ACCEPTED", updated=NOW + timedelta(minutes=4)), headers=MO_DH)
    check("either facility on a referral can move it on", r.status_code == 202 and (stored_referral(client, "R-1") or {}).get("status") == "ACCEPTED", r.text[:200])
    r = client.post("/api/v1/records/referrals", json=referral("R-1", "P-1", status="CANCELLED", updated=NOW + timedelta(minutes=5)), headers=MO_PHC)
    check("a third facility cannot (403)", r.status_code == 403 and (stored_referral(client, "R-1") or {}).get("status") == "ACCEPTED", f"{r.status_code}")
    r = client.post("/api/v1/records/referrals",
                    json=referral("R-1", "P-2", target="phc-bhamragad", status="ACCEPTED", updated=NOW + timedelta(minutes=6)), headers=ANM)
    ref = stored_referral(client, "R-1") or {}
    check("who a referral is from, to and about does not change after it is raised",
          r.status_code == 202 and ref.get("to_facility_id") == "dh-district" and ref.get("patient_id") == "P-1", str(ref)[:200])

    # A declined referral is sent on by the facility that raised it. Its patient
    # has to appear on the new hospital's board, and leave the first one's.
    def on_board(facility, headers):
        board = client.get(f"/api/v1/records/incoming?facility_id={facility}", headers=headers).json()
        return [c["referral"]["id"] for c in board.get("cases", [])]

    client.post("/api/v1/records/patients", json=patient("P-4", "Sent On"), headers=ANM)
    client.post("/api/v1/records/referrals", json=referral("R-4", "P-4", target="phc-bhamragad"), headers=ANM)
    check("a new referral is on the board of the facility it was sent to", on_board("phc-bhamragad", MO_PHC) == ["R-4"])
    client.post("/api/v1/records/referrals",
                json=referral("R-4", "P-4", target="phc-bhamragad", status="CANCELLED", updated=NOW + timedelta(minutes=1)), headers=MO_PHC)
    moved = referral("R-4", "P-4", target="dh-district", updated=NOW + timedelta(minutes=2))
    moved["payload"]["routeHistory"] = [{"facilityId": "phc-bhamragad", "outcome": "REJECTED"}]
    r = client.post("/api/v1/records/referrals", json=moved, headers=ANM)
    ref = stored_referral(client, "R-4") or {}
    check("a declined referral follows the patient to the next hospital",
          r.json().get("updated") is True and ref.get("to_facility_id") == "dh-district" and "R-4" in on_board("dh-district", MO_DH), str(ref)[:200])
    check("…and is off the board of the one that declined", on_board("phc-bhamragad", MO_PHC) == [])
    r = client.post("/api/v1/records/referrals",
                    json=referral("R-4", "P-4", target="phc-bhamragad", status="CANCELLED", updated=NOW + timedelta(minutes=3)), headers=MO_PHC)
    ref = stored_referral(client, "R-4") or {}
    check("a late copy from the hospital that declined is acknowledged, and changes nothing",
          r.status_code == 202 and r.json().get("duplicate") is True and ref.get("to_facility_id") == "dh-district" and ref.get("status") == "INITIATED",
          f"{r.text[:120]} {str(ref)[:200]}")
    r = client.post("/api/v1/records/referrals",
                    json=referral("R-4", "P-4", target="phc-bhamragad", updated=NOW + timedelta(minutes=4)), headers=ANM)
    check("…and so is one from a device that has not heard it was sent on",
          r.json().get("duplicate") is True and (stored_referral(client, "R-4") or {}).get("to_facility_id") == "dh-district", r.text[:200])
    pulled = referral("R-4", "P-4", target="phc-bhamragad", status="ACCEPTED", updated=NOW + timedelta(minutes=5))
    pulled["payload"]["routeHistory"] = [{"facilityId": "phc-bhamragad"}, {"facilityId": "dh-district"}]
    client.post("/api/v1/records/referrals", json=pulled, headers=MO_PHC)
    check("only the referring facility sends one on: a hospital cannot take a patient for itself",
          (stored_referral(client, "R-4") or {}).get("to_facility_id") == "dh-district", str(stored_referral(client, "R-4"))[:200])

    r = client.post("/api/v1/records/patients", json=patient("P-1", "Corrected by DHO", NOW + timedelta(minutes=7)), headers=DHO)
    check("a district-wide role may correct any record", r.status_code == 202 and (stored(client, "P-1") or {}).get("name") == "Corrected by DHO", r.text[:200])
    r = client.post("/api/v1/records/patients", json=patient("P-3", "No Posting"), headers=bearer("u-float", "ANM"))
    check("a facility role with no posting is refused (403)", r.status_code == 403, f"{r.status_code}")

    log = client.get("/api/v1/access-log?limit=200", headers=DHO).json()
    refused = [e for e in log.get("entries", []) if (e.get("detail") or "").startswith("REFUSED")]
    check("every refusal is in the access log with its reason", len(refused) >= 6 and all(e["status"] == 403 for e in refused), f"{len(refused)} refused rows")

    # ───────────────────────────── 3. clocks ─────────────────────────────
    print("\n3. DEVICE CLOCKS")
    ahead = datetime.now(timezone.utc) + timedelta(days=3)
    r = client.post("/api/v1/records/patients", json=patient("P-CLOCK", "Clock Ahead", ahead), headers=ANM)
    check("an upload dated three days ahead is accepted", r.status_code == 202, r.text[:200])
    kept = datetime.fromisoformat((stored(client, "P-CLOCK") or {}).get("updated_at", "1970-01-01T00:00:00+00:00").replace("Z", "+00:00"))
    check("…but stamped with the arrival time, not the claimed one",
          abs((kept - datetime.now(timezone.utc)).total_seconds()) < 60, kept.isoformat())
    r = client.post("/api/v1/records/patients", json=patient("P-CLOCK", "Edited On A Correct Clock", datetime.now(timezone.utc)), headers=ANM)
    check("so the next edit from a correct clock is applied, not discarded as stale",
          r.status_code == 202 and r.json().get("updated") is True and (stored(client, "P-CLOCK") or {}).get("name") == "Edited On A Correct Clock", r.text[:200])
    soon = datetime.now(timezone.utc) + timedelta(minutes=5)
    client.post("/api/v1/records/patients", json=patient("P-DRIFT", "Five Minutes Fast", soon), headers=ANM)
    kept = datetime.fromisoformat((stored(client, "P-DRIFT") or {}).get("updated_at", "1970-01-01T00:00:00+00:00").replace("Z", "+00:00"))
    check("ordinary drift (five minutes) is left as the device reported it", abs((kept - soon).total_seconds()) < 1, kept.isoformat())
    r = client.post("/api/v1/records/referrals", json=referral("R-CLOCK", "P-CLOCK", updated=ahead), headers=ANM)
    r2 = client.post("/api/v1/records/referrals", json=referral("R-CLOCK", "P-CLOCK", status="IN_TRANSIT", updated=datetime.now(timezone.utc)), headers=ANM)
    check("the same holds for referrals", r.status_code == 202 and r2.json().get("updated") is True, r2.text[:200])
    r = client.post("/api/v1/records/patients", json=patient("P-CLOCK", "STALE", NOW - timedelta(days=2)), headers=ANM)
    check("an old replay is still not allowed to overwrite a newer record", r.json().get("duplicate") is True, r.text[:200])

    # ───────────────────────────── 4. encryption ─────────────────────────────
    print("\n4. ENCRYPTION AT REST")
    row = raw("patient_records", "P-1")
    check("with no key, rows are stored as plain text (the development default)", row["name"] == "Corrected by DHO" and row["payload"].startswith("{"))

    KEY_A = Fernet.generate_key().decode()
    os.environ["NALAMMESH_RECORD_KEY"] = KEY_A
    client.post("/api/v1/records/patients", json=patient("P-SEALED", "Rukmini Atram"), headers=ANM)
    client.post("/api/v1/records/referrals", json=referral("R-SEALED", "P-SEALED", reason="Convulsions in labour"), headers=ANM)
    row = raw("patient_records", "P-SEALED")
    check("with a key, the name and the payload are not readable in the database",
          row["name"].startswith(vault.PREFIX) and row["payload"].startswith(vault.PREFIX)
          and "Rukmini" not in row["name"] + row["payload"] and "9876500001" not in row["payload"], str(dict(row))[:200])
    check("…while the columns the service filters on stay usable", row["facility_id"] == "sc-kothi" and row["triage_priority"] == "YELLOW")
    row = raw("care_referrals", "R-SEALED")
    check("a referral's reason, clinical summary and payload are sealed too",
          all(row[c].startswith(vault.PREFIX) for c in ("reason", "clinical_summary", "payload"))
          and "Convulsions" not in row["reason"] + row["payload"] and "160/110" not in row["clinical_summary"], str(dict(row))[:200])
    with open(f"{_tmp}/record_safety.db", "rb") as handle:
        blob = handle.read()
    check("the name appears nowhere in the database file", b"Rukmini" not in blob and b"Convulsions in labour" not in blob)

    board = client.get("/api/v1/records/incoming?facility_id=dh-district", headers=MO_DH).json()
    case = next((c for c in board.get("cases", []) if c["referral"].get("id") == "R-SEALED"), {})
    check("the pre-arrival board reads sealed records back whole",
          (case.get("patient") or {}).get("name") == "Rukmini Atram" and case.get("referral", {}).get("reason") == "Convulsions in labour", str(case)[:300])
    restore = client.get("/api/v1/records/patients?facility_id=sc-kothi", headers=ANM).json()
    names = {p.get("name") for p in restore.get("patients", [])}
    check("device restore returns sealed and plain rows alike", {"Rukmini Atram", "Corrected by DHO"} <= names, str(names))
    check("the data verification page shows the name and the reason", (stored(client, "P-SEALED") or {}).get("name") == "Rukmini Atram"
          and (stored_referral(client, "R-SEALED") or {}).get("reason") == "Convulsions in labour")

    r = client.post("/api/v1/records/patients", json=patient("P-TRICK", vault.PREFIX + "not-really"), headers=ANM)
    check("a name made to look sealed is refused (422), so it cannot break every later read", r.status_code == 422, f"{r.status_code}")

    import seal_records  # noqa: E402

    check("seal_records --check finds the rows written before the key", seal_records.main(["--check"]) == 2)
    check("seal_records encrypts them in place", seal_records.main([]) == 0 and seal_records.main(["--check"]) == 0)
    row = raw("patient_records", "P-1")
    check("…so no plain names are left", row["name"].startswith(vault.PREFIX) and (stored(client, "P-1") or {}).get("name") == "Corrected by DHO")

    KEY_B = Fernet.generate_key().decode()
    os.environ["NALAMMESH_RECORD_KEY"] = f"{KEY_B},{KEY_A}"
    check("with a new key first and the old one kept, everything still reads", (stored(client, "P-SEALED") or {}).get("name") == "Rukmini Atram")
    seal_records.main([])
    os.environ["NALAMMESH_RECORD_KEY"] = KEY_B
    check("after re-sealing, the old key can be retired", (stored(client, "P-SEALED") or {}).get("name") == "Rukmini Atram"
          and (stored(client, "P-1") or {}).get("name") == "Corrected by DHO")

    os.environ["NALAMMESH_RECORD_KEY"] = Fernet.generate_key().decode()
    r = client.get("/api/v1/store", headers=DHO)
    check("the wrong key is a clear 503, not a crash and not garbage", r.status_code == 503 and "key" in r.json().get("detail", ""), f"{r.status_code} {r.text[:200]}")
    os.environ.pop("NALAMMESH_RECORD_KEY")
    r = client.get("/api/v1/records/incoming?facility_id=dh-district", headers=MO_DH)
    check("…and so is a missing key", r.status_code == 503, f"{r.status_code}")
    os.environ["NALAMMESH_RECORD_KEY"] = "not-a-key"
    r = client.post("/api/v1/records/patients", json=patient("P-BADKEY", "Bad Key"), headers=ANM)
    check("a malformed key refuses the write (503) rather than storing plain text", r.status_code == 503 and raw("patient_records", "P-BADKEY") is None, f"{r.status_code}")
    os.environ["NALAMMESH_RECORD_KEY"] = KEY_B

    # ───────────────────────────── 5. retention ─────────────────────────────
    print("\n5. ACCESS-LOG RETENTION")

    def log_row(days_old):
        with Session(district.engine) as session:
            entry = models.AccessLog(at=datetime.now(timezone.utc) - timedelta(days=days_old), method="GET", path=f"/api/v1/test-{days_old}", status=200)
            session.add(entry)
            session.commit()

    def has(days_old):
        with Session(district.engine) as session:
            return session.exec(select(models.AccessLog).where(models.AccessLog.path == f"/api/v1/test-{days_old}")).first() is not None

    for age in (400, 200, 10):
        log_row(age)
    check("the default keeps a year", district.access_log_retention_days() == 365)
    removed = district.prune_access_log()
    check("rows older than a year are removed, newer ones kept", removed == 1 and not has(400) and has(200) and has(10), f"removed {removed}")
    os.environ["ACCESS_LOG_RETENTION_DAYS"] = "30"
    check("a setting below 180 days is raised to 180 (CERT-In)", district.access_log_retention_days() == 180)
    district.prune_access_log()
    check("…so a 200-day-old row goes and a 10-day-old one stays", not has(200) and has(10))
    os.environ["ACCESS_LOG_RETENTION_DAYS"] = "0"
    log_row(900)
    check("0 keeps every row", district.prune_access_log() == 0 and has(900))
    os.environ.pop("ACCESS_LOG_RETENTION_DAYS")
    district._last_prune = -math.inf
    client.get("/api/v1/store", headers=DHO)
    check("pruning also runs as the service works, not only at startup", not has(900))

# ───────────────────────────── 6. production ─────────────────────────────
print("\n6. PRODUCTION MODE")
check("outside production nothing is demanded", deployment.production_problems() == [])
os.environ["NALAMMESH_DEPLOYMENT_MODE"] = "production"
os.environ.pop("NALAMMESH_RECORD_KEY", None)
problems = deployment.production_problems()
for needle in ("NALAMMESH_RECORD_KEY", "NALAMMESH_RELAY_URL", "CORS_ORIGINS", "DATABASE_URL"):
    check(f"production names a missing {needle}", any(needle in p for p in problems), str(problems)[:300])
check("…but not the auth secret, which is set", not any("NALAMMESH_AUTH_SECRET" in p for p in problems))
try:
    with TestClient(district.app):
        pass
    check("a half-configured production service refuses to start", False, "it started")
except RuntimeError as exc:
    check("a half-configured production service refuses to start", "not ready" in str(exc) and "NALAMMESH_RECORD_KEY" in str(exc), str(exc)[:200])
os.environ.update({
    "NALAMMESH_RECORD_KEY": Fernet.generate_key().decode(),
    "NALAMMESH_RELAY_URL": "https://relay.example.test",
    "CORS_ORIGINS": "https://app.example.test",
})
check("with everything set only SQLite is left", [p for p in deployment.production_problems() if "DATABASE_URL" not in p] == []
      and len(deployment.production_problems()) == 1, str(deployment.production_problems()))
os.environ["NALAMMESH_PRODUCTION_WAIVE"] = "database"
check("a named waiver clears exactly that item", deployment.production_problems() == [])
with TestClient(district.app) as client:
    check("a fully configured production service starts", client.get("/health").json().get("deployment_mode") == "production")
check("production treats an unreachable relay as a refusal by default", access._strict_by_default() is True)
os.environ["NALAMMESH_RELAY_CHECK"] = "lenient"
check("…unless it is explicitly set lenient", access._strict_by_default() is False)
os.environ.pop("NALAMMESH_RELAY_CHECK")
os.environ.pop("NALAMMESH_DEPLOYMENT_MODE")
check("development stays lenient, so a laptop demo does not lock itself out", access._strict_by_default() is False)

print(f"\n{'ALL RECORD-SAFETY CHECKS PASSED' if not failures else f'{len(failures)} CHECK(S) FAILED'}")
sys.exit(1 if failures else 0)
