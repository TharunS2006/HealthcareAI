"""
Record-key rotation — `npm run verify:key-rotation`

  NALAMMESH_RECORD_KEY            encrypts (and decrypts)
  NALAMMESH_RECORD_KEY_PREVIOUS   decrypts only; comma-separated allowed

  1. seal      rows written under key A are sealed under A
  2. rotate    with B current and A previous, old rows still read and new rows
               are written under B only; --check reports rows under the old key
  3. reseal    seal_records re-encrypts every row so it opens with B alone
  4. plain     rows written before any key are sealed by the same run
  5. mistakes  a garbled previous key is named clearly (without echoing it); a
               wrong-but-valid previous key leaves rows unreadable, reported and
               untouched, not half-rewritten; previous without current is refused
  6. compat    no previous key: single key and the "new,old" comma form behave
               as before; production startup accepts current + previous
"""

import io
import os
import sys
import tempfile
from contextlib import redirect_stdout
from datetime import datetime, timezone

_tmp = tempfile.mkdtemp()
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp}/key_rotation.db"
for name in ("NALAMMESH_RECORD_KEY", "NALAMMESH_RECORD_KEY_PREVIOUS", "NALAMMESH_DEPLOYMENT_MODE",
             "NALAMMESH_PRODUCTION_WAIVE", "NALAMMESH_RELAY_URL", "NALAMMESH_RELAY_CHECK", "CORS_ORIGINS",
             "NALAMMESH_CLOCK_TOLERANCE_SECONDS", "ACCESS_LOG_RETENTION_DAYS"):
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

from cryptography.fernet import Fernet, InvalidToken  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app import deployment, vault  # noqa: E402
import app.main as district  # noqa: E402
import seal_records  # noqa: E402

failures = []


def check(label, condition, detail=""):
    print(f" {'PASS' if condition else 'FAIL'} {label}{'' if condition else f' — {detail}'}")
    if not condition:
        failures.append(label)


NOW = datetime.now(timezone.utc)
ANM = bearer("u-anm-kothi", "ANM", "sc-kothi")
DHO = bearer("u-dho", "DHO")

KEY_A = Fernet.generate_key().decode()
KEY_B = Fernet.generate_key().decode()
KEY_C = Fernet.generate_key().decode()

PATIENT_COLUMNS = ("name", "payload")
REFERRAL_COLUMNS = ("reason", "clinical_summary", "payload")


def set_keys(current=None, previous=None):
    for name, value in (("NALAMMESH_RECORD_KEY", current), ("NALAMMESH_RECORD_KEY_PREVIOUS", previous)):
        if value is None:
            os.environ.pop(name, None)
        else:
            os.environ[name] = value


def patient(pid, name):
    return {"id": pid, "name": name, "age": 28, "gender": "F", "facility_id": "sc-kothi", "triage_priority": "RED",
            "updated_at": datetime.now(timezone.utc).isoformat(), "payload": {"id": pid, "name": name, "phone": "9876500009"}}


def referral(rid, pid, reason):
    return {"id": rid, "patient_id": pid, "from_facility_id": "sc-kothi", "to_facility_id": "dh-district",
            "status": "INITIATED", "priority": "RED", "reason": reason, "clinical_summary": "G1P0, 36 weeks, BP 150/100",
            "transport_mode": "AMBULANCE_108", "eta_minutes": 40, "raised_at": NOW.isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(), "payload": {"id": rid, "patientId": pid, "reason": reason}}


def raw(table, rid):
    with district.engine.connect() as connection:
        return connection.execute(text(f"SELECT * FROM {table} WHERE id = :id"), {"id": rid}).mappings().first()


def all_sealed_values():
    """Every sealed column value in the store, as (table, id, column, value)."""
    out = []
    with district.engine.connect() as connection:
        for table, columns in (("patient_records", PATIENT_COLUMNS), ("care_referrals", REFERRAL_COLUMNS),
                               ("facility_records", ("payload",))):
            for row in connection.execute(text(f"SELECT * FROM {table}")).mappings():
                for column in columns:
                    if row[column] is not None:
                        out.append((table, row["id"], column, row[column]))
    return out


def opens_with(key, value):
    if not vault.is_sealed(value):
        return False
    try:
        Fernet(key.encode()).decrypt(value[len(vault.PREFIX):].encode())
        return True
    except InvalidToken:
        return False


def run_seal(*args):
    buffer = io.StringIO()
    with redirect_stdout(buffer):
        code = seal_records.main(list(args))
    return code, buffer.getvalue()


def name_of(client, pid):
    r = client.get("/api/v1/store?limit=500", headers=DHO)
    if r.status_code != 200:
        return f"<{r.status_code}>"
    return next((p.get("name") for p in r.json()["patient_records"] if p["id"] == pid), None)


with TestClient(district.app) as client:
    # ───────────────────────────── 4a. plain rows first ─────────────────────────────
    print("\n0. SET-UP")
    client.post("/api/v1/records/patients", json=patient("P-PLAIN", "Before Any Key"), headers=ANM)
    check("with no key a row is stored as plain text", raw("patient_records", "P-PLAIN")["name"] == "Before Any Key")

    # ───────────────────────────── 1. seal under A ─────────────────────────────
    print("\n1. SEAL UNDER KEY A")
    set_keys(KEY_A)
    r1 = client.post("/api/v1/records/patients", json=patient("P-A", "Kamala Madavi"), headers=ANM)
    r2 = client.post("/api/v1/records/referrals", json=referral("R-A", "P-A", "Eclampsia, fitting"), headers=ANM)
    check("records are written with key A", r1.status_code == 202 and r2.status_code == 202, f"{r1.status_code} {r2.status_code}")
    row = raw("patient_records", "P-A")
    check("…sealed under A", all(opens_with(KEY_A, row[c]) for c in PATIENT_COLUMNS), str(dict(row))[:200])
    check("vault.key_of says current for A's rows under A", vault.key_of(row["name"]) == "current")

    # ───────────────────────────── 2. rotate to B ─────────────────────────────
    print("\n2. ROTATE: B CURRENT, A PREVIOUS")
    set_keys(KEY_B, KEY_A)
    check("rows sealed under A still read through the API", name_of(client, "P-A") == "Kamala Madavi", name_of(client, "P-A"))
    board = client.get("/api/v1/records/incoming?facility_id=dh-district",
                       headers=bearer("u-mo-dh", "MO", "dh-district")).json()
    case = next((c for c in board.get("cases", []) if c["referral"].get("id") == "R-A"), {})
    check("…and the referral reason too", case.get("referral", {}).get("reason") == "Eclampsia, fitting", str(case)[:200])
    check("vault.key_of says previous for A's rows", vault.key_of(raw("patient_records", "P-A")["name"]) == "previous")
    client.post("/api/v1/records/patients", json=patient("P-B", "Lata Pungati"), headers=ANM)
    row = raw("patient_records", "P-B")
    check("a new row is written under B", all(opens_with(KEY_B, row[c]) for c in PATIENT_COLUMNS), str(dict(row))[:200])
    check("…and not under the previous key A", not any(opens_with(KEY_A, row[c]) for c in PATIENT_COLUMNS))

    code, out = run_seal("--check")
    check("--check exits 2 while rows are under an old key or plain", code == 2, f"{code} {out}")
    check("--check reports the rows under the old key (P-A, R-A) and the plain one",
          "2 under an old key" in out and "1 row(s) hold plain text" in out and "1 are sealed under the current key" in out, out)
    check("--check changed nothing", opens_with(KEY_A, raw("patient_records", "P-A")["name"])
          and raw("patient_records", "P-PLAIN")["name"] == "Before Any Key")

    # ───────────────────────────── 3 + 4. reseal ─────────────────────────────
    print("\n3. RESEAL UNDER B (AND 4. PLAIN ROWS)")
    before_b = raw("patient_records", "P-B")["payload"]
    code, out = run_seal()
    check("seal_records exits 0", code == 0, f"{code} {out}")
    check("…and reports what it did", "Sealed 3 row(s)" in out and "1 were plain text" in out
          and "2 were under an old key" in out and "1 were already current" in out, out)
    check("a row already under B is left as it was", raw("patient_records", "P-B")["payload"] == before_b)
    values = all_sealed_values()
    check("every sealed column now opens with B alone",
          values and all(opens_with(KEY_B, v) for *_, v in values),
          [f"{t} {i} {c}" for t, i, c, v in values if not opens_with(KEY_B, v)])
    check("…and none with A", not any(opens_with(KEY_A, v) for *_, v in values))
    check("the plain row was sealed by the same run", opens_with(KEY_B, raw("patient_records", "P-PLAIN")["name"]))
    set_keys(KEY_B)
    check("with the previous key removed, every record reads",
          name_of(client, "P-A") == "Kamala Madavi" and name_of(client, "P-PLAIN") == "Before Any Key"
          and name_of(client, "P-B") == "Lata Pungati")
    code, out = run_seal("--check")
    check("--check now exits 0 with nothing under an old key", code == 0 and "0 under an old key" in out, f"{code} {out}")
    code, out = run_seal()
    check("running it again changes nothing", code == 0 and "Sealed 0 row(s)" in out, out)

    # ─────────────── 3b. facility records, and a service writing meanwhile ───────────────
    print("\n3b. FACILITY RECORDS, AND THE SERVICE WRITING DURING THE RUN")
    set_keys(KEY_A)
    client.post("/api/v1/records/patients", json=patient("P-RACE", "Read Before The Edit"), headers=ANM)
    r = client.post("/api/v1/records/facility", headers=ANM, json={
        "kind": "stock", "id": "MED-A", "facility_id": "sc-kothi", "updated_at": datetime.now(timezone.utc).isoformat(),
        "payload": {"id": "MED-A", "facilityId": "sc-kothi", "name": "Magnesium sulphate"}})
    check("a facility record is written under A", r.status_code == 202
          and opens_with(KEY_A, (raw("facility_records", "stock:MED-A") or {}).get("payload")), f"{r.status_code}")
    set_keys(KEY_B, KEY_A)
    real_reseal = vault.reseal
    fired = []

    def edit_meanwhile(value):
        # The service accepts a newer edit of P-RACE after seal_records has read it.
        if not fired:
            fired.append(client.post("/api/v1/records/patients", json=patient("P-RACE", "Edited Meanwhile"),
                                     headers=ANM).status_code)
        return real_reseal(value)

    vault.reseal = edit_meanwhile
    try:
        code, out = run_seal()
    finally:
        vault.reseal = real_reseal
    check("the edit made during the run was accepted", fired == [202], str(fired))
    check("seal_records keeps that edit rather than writing the old record back over it",
          name_of(client, "P-RACE") == "Edited Meanwhile"
          and opens_with(KEY_B, raw("patient_records", "P-RACE")["payload"])
          and "Edited Meanwhile" in vault.unseal(raw("patient_records", "P-RACE")["payload"]), f"{code} {out}")
    check("…and still exits 0, the facility record rotated", code == 0
          and opens_with(KEY_B, raw("facility_records", "stock:MED-A")["payload"])
          and "Magnesium sulphate" in vault.unseal(raw("facility_records", "stock:MED-A")["payload"]), f"{code} {out}")

    set_keys(KEY_A)
    client.post("/api/v1/records/patients", json=patient("P-BUSY", "Always Being Edited"), headers=ANM)
    set_keys(KEY_B, KEY_A)

    def edit_every_time(value):
        # P-BUSY is rewritten under A between every read and write (a service
        # still configured with the old key), so it never stops changing.
        set_keys(KEY_A)
        client.post("/api/v1/records/patients", json=patient("P-BUSY", "Always Being Edited"), headers=ANM)
        set_keys(KEY_B, KEY_A)
        return real_reseal(value)

    vault.reseal = edit_every_time
    try:
        code, out = run_seal()
    finally:
        vault.reseal = real_reseal
    check("a row that never stops changing is left to the service and reported (exit 2)",
          code == 2 and "kept changing" in out and "P-BUSY" in out
          and name_of(client, "P-BUSY") == "Always Being Edited", f"{code} {out}")
    code, out = run_seal()
    check("…and the next run reseals it", code == 0 and opens_with(KEY_B, raw("patient_records", "P-BUSY")["name"]), f"{code} {out}")
    set_keys(KEY_B)

    # ───────────────────────────── 5. mistakes ─────────────────────────────
    print("\n5. MISTAKES")
    GARBLED = "not-a-key-but-secret-looking"
    set_keys(KEY_B, GARBLED)
    try:
        vault.unseal(raw("patient_records", "P-A")["name"])
        check("a garbled previous key is refused", False, "it decrypted")
    except vault.RecordKeyError as exc:
        message = str(exc)
        check("a garbled previous key is refused, naming NALAMMESH_RECORD_KEY_PREVIOUS",
              "NALAMMESH_RECORD_KEY_PREVIOUS" in message and "not a Fernet key" in message, message)
        check("…without echoing the value", GARBLED not in message, message)
    check("vault.key_problems names it for a startup check",
          any("NALAMMESH_RECORD_KEY_PREVIOUS" in p for p in vault.key_problems()), str(vault.key_problems()))
    set_keys(KEY_B, f"{KEY_A},{GARBLED}")
    check("in a list, the bad entry is named by position", any("entry 2 of 2" in p for p in vault.key_problems()), str(vault.key_problems()))
    r = client.get("/api/v1/store", headers=DHO)
    check("the API answers 503, not a crash", r.status_code == 503, f"{r.status_code} {r.text[:200]}")
    r = client.post("/api/v1/records/patients", json=patient("P-GARBLED", "Should Not Store"), headers=ANM)
    check("…and a write stores nothing", r.status_code == 503 and raw("patient_records", "P-GARBLED") is None, f"{r.status_code}")
    code, out = run_seal()
    check("seal_records refuses to run and says why", code == 1 and "NALAMMESH_RECORD_KEY_PREVIOUS" in out
          and GARBLED not in out, f"{code} {out}")

    set_keys(None, KEY_A)
    try:
        vault.seal("x")
        check("a previous key with no current key is refused (not a silent plain-text mode)", False, "it sealed")
    except vault.RecordKeyError as exc:
        check("a previous key with no current key is refused (not a silent plain-text mode)",
              "NALAMMESH_RECORD_KEY is not" in str(exc), str(exc))

    set_keys(",", None)
    check("a current key that holds no key (\",\") is named as such",
          any("NALAMMESH_RECORD_KEY is set but holds no key" in p for p in vault.key_problems()), str(vault.key_problems()))
    set_keys(None, ",")
    check("…and a previous list of only commas with no current key is the previous-without-current error",
          any("NALAMMESH_RECORD_KEY_PREVIOUS is set but NALAMMESH_RECORD_KEY is not" in p for p in vault.key_problems()),
          str(vault.key_problems()))

    # Rows under A again, then a wrong-but-valid previous key (C).
    set_keys(KEY_A)
    client.post("/api/v1/records/patients", json=patient("P-A2", "Under A Again"), headers=ANM)
    client.post("/api/v1/records/referrals", json=referral("R-A2", "P-A2", "Bleeding after delivery"), headers=ANM)
    set_keys(KEY_B, KEY_C)
    snapshot = {k: raw("patient_records", "P-A2")[k] for k in PATIENT_COLUMNS}
    code, out = run_seal("--check")
    check("--check reports rows no configured key opens (exit 3)", code == 3 and "2 unreadable" in out
          and "P-A2" in out and "R-A2" in out, f"{code} {out}")
    code, out = run_seal()
    check("seal_records skips them without crashing and exits 3", code == 3 and "2 row(s) open under no configured key" in out, f"{code} {out}")
    check("…leaving them exactly as they were", {k: raw("patient_records", "P-A2")[k] for k in PATIENT_COLUMNS} == snapshot)
    check("…still readable once the right previous key is given", opens_with(KEY_A, raw("patient_records", "P-A2")["name"]))
    r = client.get("/api/v1/store", headers=DHO)
    check("the API reports the wrong key as 503", r.status_code == 503, f"{r.status_code}")

    # A comma-separated previous list opens rows from both old keys.
    set_keys(KEY_C)
    client.post("/api/v1/records/patients", json=patient("P-C", "Under C"), headers=ANM)
    set_keys(KEY_B, f"{KEY_A},{KEY_C}")
    check("a comma-separated previous list opens rows from every old key",
          name_of(client, "P-A2") == "Under A Again" and name_of(client, "P-C") == "Under C" and name_of(client, "P-A") == "Kamala Madavi")
    code, out = run_seal()
    check("…and seal_records moves them all to B", code == 0 and "3 were under an old key" in out, f"{code} {out}")
    set_keys(KEY_B)
    values = all_sealed_values()
    check("after which B alone opens every row", all(opens_with(KEY_B, v) for *_, v in values)
          and run_seal("--check")[0] == 0)

    # ───────────────────────────── 6. compatibility ─────────────────────────────
    print("\n6. WITHOUT A PREVIOUS KEY")
    set_keys(KEY_A, None)
    check("a single current key still seals with no previous key set", vault.key_of(vault.seal("x")) == "current")
    set_keys(f"{KEY_A},{KEY_B}", None)
    check("the older 'new,old' comma form still opens rows under the second key", name_of(client, "P-A") == "Kamala Madavi")
    check("…and counts them as under an old key", vault.key_of(raw("patient_records", "P-A")["name"]) == "previous")
    code, out = run_seal()
    check("…and seal_records still rotates them to the first key", code == 0 and opens_with(KEY_A, raw("patient_records", "P-A")["name"]), out)
    set_keys(None, None)
    check("with no key at all seal() passes plain text through", vault.seal("plain") == "plain" and not vault.configured())
    check("…and seal_records refuses to run (exit 1)", run_seal()[0] == 1)

print("\n7. PRODUCTION STARTUP")
os.environ.update({
    "NALAMMESH_DEPLOYMENT_MODE": "production",
    "NALAMMESH_RELAY_URL": "https://relay.example.test",
    "CORS_ORIGINS": "https://app.example.test",
    "NALAMMESH_PRODUCTION_WAIVE": "database",
})
set_keys(KEY_B, KEY_A)
check("production checks accept a current key with a previous one", deployment.production_problems() == [],
      str(deployment.production_problems()))
with TestClient(district.app) as client:
    health = client.get("/health").json()
    check("…and the service starts and reports records encrypted",
          health.get("deployment_mode") == "production" and health.get("records_encrypted") is True, str(health)[:200])
set_keys(None, KEY_A)
check("a previous key alone does not satisfy the record-key check",
      any("NALAMMESH_RECORD_KEY" in p for p in deployment.production_problems()))
for name in ("NALAMMESH_DEPLOYMENT_MODE", "NALAMMESH_RELAY_URL", "CORS_ORIGINS", "NALAMMESH_PRODUCTION_WAIVE"):
    os.environ.pop(name, None)
set_keys(None, None)

print(f"\n{'ALL KEY-ROTATION CHECKS PASSED' if not failures else f'{len(failures)} CHECK(S) FAILED'}")
sys.exit(1 if failures else 0)
