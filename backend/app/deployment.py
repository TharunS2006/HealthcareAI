"""
Evaluation or production — the same switch the relay reads (server/relay/mode.ts).

  NALAMMESH_DEPLOYMENT_MODE=production

A production district service holds identified records for real patients, so it
will not start in a configuration that is only acceptable for a demonstration.
`production_problems()` names what is missing; main.py refuses to start while
the list is not empty. Each item can be waived by name, for a host that covers
it another way, with NALAMMESH_PRODUCTION_WAIVE (comma-separated): a waiver is
a decision someone wrote down, not a default.

  record-key   NALAMMESH_RECORD_KEY — identified fields encrypted at rest
               (waive only where the database itself is encrypted and its
               backups are too)
  relay-url    NALAMMESH_RELAY_URL — without it a deactivated account keeps
               reading records until its token expires
  cors         CORS_ORIGINS — "*" lets any web page call this service from a
               signed-in browser
  auth-secret  NALAMMESH_AUTH_SECRET — the developer secret file is not a
               production secret
  database     DATABASE_URL — SQLite is one file on one disk: no concurrent
               writers, no point-in-time recovery
"""

import os

# Imported for its side effect: backend/.env is loaded before the reads below.
from . import env  # noqa: F401


def is_production() -> bool:
    return os.environ.get("NALAMMESH_DEPLOYMENT_MODE", "").strip().lower() == "production"


def _waived() -> set[str]:
    return {w.strip().lower() for w in os.environ.get("NALAMMESH_PRODUCTION_WAIVE", "").split(",") if w.strip()}


def production_problems() -> list[str]:
    """What stops a production service from starting; empty when it may (or when not in production)."""
    if not is_production():
        return []
    waived = _waived()
    problems: list[str] = []

    def need(name: str, ok: bool, message: str) -> None:
        if not ok and name not in waived:
            problems.append(f"{message} [waive with NALAMMESH_PRODUCTION_WAIVE={name}]")

    need("record-key", bool(os.environ.get("NALAMMESH_RECORD_KEY", "").strip()),
         "NALAMMESH_RECORD_KEY — identified records must be encrypted at rest "
         "(python3 scripts/seal_records.py --new-key)")
    from . import vault

    # Not waivable: a garbled current or previous key would refuse every request.
    problems += [f"NALAMMESH_RECORD_KEY — {p}" for p in vault.key_problems()]
    need("relay-url", bool(os.environ.get("NALAMMESH_RELAY_URL", "").strip()),
         "NALAMMESH_RELAY_URL — the relay's address, so a deactivated account is refused at once")
    origins = [o.strip() for o in os.environ.get("CORS_ORIGINS", "*").split(",") if o.strip()]
    need("cors", bool(origins) and "*" not in origins,
         "CORS_ORIGINS — the app's own origin(s), not '*'")
    has_public_key = bool(os.environ.get("NALAMMESH_AUTH_PUBLIC_KEY", "").strip()
                          or os.environ.get("NALAMMESH_AUTH_PUBLIC_KEY_FILE", "").strip())
    if has_public_key:
        from .access import auth_public_key

        try:
            auth_public_key()
        except ValueError as error:
            # Not waivable: a key that is named and unreadable refuses every request.
            problems.append(f"NALAMMESH_AUTH_PUBLIC_KEY — {error}")
    else:
        need("auth-secret", len(os.environ.get("NALAMMESH_AUTH_SECRET", "").strip()) >= 32,
             "NALAMMESH_AUTH_PUBLIC_KEY — the relay's Ed25519 public key (npm run auth:keygen), "
             "or NALAMMESH_AUTH_SECRET, the shared signing secret, 32+ characters")
    need("database", not os.environ.get("DATABASE_URL", "sqlite").startswith("sqlite"),
         "DATABASE_URL — PostgreSQL, not SQLite")
    return problems
