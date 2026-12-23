"""
Encrypt the record store's identified columns in place — or rotate their key.

  python3 scripts/seal_records.py --new-key   print a new key for NALAMMESH_RECORD_KEY
  python3 scripts/seal_records.py             encrypt every plain row; re-encrypt rows
                                              sealed under an older key with the current one
  python3 scripts/seal_records.py --check     count rows that are plain, sealed under the
                                              current key, under an old key, or unreadable;
                                              change nothing

Run it from backend/ with the same DATABASE_URL, NALAMMESH_RECORD_KEY and
NALAMMESH_RECORD_KEY_PREVIOUS the service uses. It is safe to run twice, safe
to interrupt and safe while the service is writing: each row is committed whole,
only if it has not changed since it was read (an edit that arrives meanwhile is
kept, never overwritten with the old record), and a row already sealed under
the current key is left as it is. A row no configured key opens is skipped and
reported, never half-rewritten.

Rotating a key:
  1. python3 scripts/seal_records.py --new-key
  2. set the new key as NALAMMESH_RECORD_KEY and the old one as
     NALAMMESH_RECORD_KEY_PREVIOUS (comma-separated if there are several);
     restart the service — rows under either key still open
  3. python3 scripts/seal_records.py           re-encrypts every row under the new key
  4. python3 scripts/seal_records.py --check   must say 0 under an old key, exit 0
  5. unset NALAMMESH_RECORD_KEY_PREVIOUS and restart
(The older form, NALAMMESH_RECORD_KEY=<new>,<old>, still works the same way.)

Exit codes: 0 everything is sealed under the current key (after a run: nothing
was left behind); 1 no key is set; 2 (--check) rows are plain or under an old
key, or (a run) rows the service kept rewriting meanwhile — run it again;
3 rows that no configured key opens — a key is missing or wrong.

Take a database backup first. A sealed store whose key is lost cannot be read
by anyone; keep the key in the host's secret store, and a copy wherever the
department keeps its other recovery secrets — not beside the database backups.
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

SEALED_COLUMNS = {
    "PatientRecord": ("name", "payload"),
    "CareReferral": ("reason", "clinical_summary", "payload"),
    "FacilityRecord": ("payload",),
}


ATTEMPTS = 3


def _reseal_row(session, model, columns, row_id, check: bool):
    """
    Classify one row and, unless `check`, rewrite it under the current key.

    Returns the row's state ("plain", "current", "previous", "unreadable"),
    "resealed:<state>" when it was rewritten, "busy" when the service kept
    rewriting it, or None when it no longer exists.

    The write is a compare-and-swap: it only lands if every sealed column still
    holds what was read. The service keeps writing during a rotation (the
    runbook restarts it with both keys first), and a plain read-then-write would
    put a re-encrypted copy of the OLD record over an edit that arrived in
    between. Each seal produces new ciphertext, so any write by the service
    makes the comparison fail; the row is then read again and re-judged.
    """
    from sqlalchemy import update

    from app import vault

    for _ in range(ATTEMPTS):
        session.expire_all()
        row = session.get(model, row_id)
        if row is None:
            return None
        stored = {c: getattr(row, c) for c in columns}
        kinds = {vault.key_of(v) for v in stored.values()} - {None}
        # The worst state of any column is the row's state.
        state = next((k for k in ("unreadable", "previous", "plain") if k in kinds), "current")
        if check or state in ("current", "unreadable"):
            return state
        # Every column is worked out before any is written, so a row is
        # rewritten whole or not at all.
        try:
            fresh = {c: vault.reseal(v) for c, v in stored.items()}
        except vault.RecordKeyError:
            return "unreadable"
        still_as_read = [getattr(model, c) == v if v is not None else getattr(model, c).is_(None)
                         for c, v in stored.items()]
        result = session.exec(
            update(model).where(model.id == row_id, *still_as_read).values(**fresh),
            execution_options={"synchronize_session": False},
        )
        session.commit()
        if result.rowcount == 1:
            return f"resealed:{state}"
    return "busy"


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--new-key", action="store_true", help="print a new key and exit")
    parser.add_argument("--check", action="store_true", help="count plain rows without changing anything")
    args = parser.parse_args(argv)

    if args.new_key:
        from cryptography.fernet import Fernet

        print(Fernet.generate_key().decode())
        return 0

    from sqlmodel import Session, select

    from app import models, vault
    from app.main import engine

    try:
        configured = vault.configured()
    except vault.RecordKeyError as exc:
        print(f"Record key problem: {exc}")
        return 1
    if not configured and not args.check:
        print("NALAMMESH_RECORD_KEY is not set, so there is nothing to seal with. "
              "Generate one with --new-key and set it for this script and for the service.")
        return 1

    counts = {"plain": 0, "current": 0, "previous": 0, "unreadable": 0}
    changed = 0
    unreadable_ids: list[str] = []
    busy_ids: list[str] = []
    with Session(engine) as session:
        for model_name, columns in SEALED_COLUMNS.items():
            model = getattr(models, model_name)
            ids = session.exec(select(model.id)).all()
            for row_id in ids:
                state = _reseal_row(session, model, columns, row_id, check=args.check)
                if state is None:  # deleted by the service while this ran
                    continue
                if state == "busy":
                    busy_ids.append(f"{model_name} {row_id}")
                    continue
                if state == "resealed:plain" or state == "resealed:previous":
                    changed += 1
                    state = state.split(":")[1]
                counts[state] += 1
                if state == "unreadable":
                    unreadable_ids.append(f"{model_name} {row_id}")

    if not configured:
        sealed = counts["current"] + counts["previous"] + counts["unreadable"]
        print(f"{counts['plain']} row(s) hold plain text, {sealed} are sealed "
              "(set NALAMMESH_RECORD_KEY to tell which key they are under).")
        return 0 if counts["plain"] == 0 else 2

    unreadable_note = ""
    if counts["unreadable"]:
        shown = ", ".join(unreadable_ids[:10]) + (" …" if len(unreadable_ids) > 10 else "")
        unreadable_note = (f"\n{counts['unreadable']} row(s) open under no configured key "
                           f"({shown}). Add the key they were sealed with as "
                           "NALAMMESH_RECORD_KEY_PREVIOUS and run this again.")
    if args.check:
        print(f"{counts['plain']} row(s) hold plain text, {counts['current']} are sealed under the current key, "
              f"{counts['previous']} under an old key, {counts['unreadable']} unreadable.{unreadable_note}")
        if counts["unreadable"]:
            return 3
        return 0 if counts["plain"] == 0 and counts["previous"] == 0 else 2
    busy_note = ""
    if busy_ids:
        shown = ", ".join(busy_ids[:10]) + (" …" if len(busy_ids) > 10 else "")
        busy_note = (f"\n{len(busy_ids)} row(s) kept changing while this ran and were left to the service "
                     f"({shown}). Run this again.")
    print(f"Sealed {changed} row(s) under the current key: {counts['plain']} were plain text, "
          f"{counts['previous']} were under an old key, {counts['current']} were already current.{unreadable_note}{busy_note}")
    if counts["unreadable"]:
        return 3
    return 2 if busy_ids else 0


if __name__ == "__main__":
    sys.exit(main())
