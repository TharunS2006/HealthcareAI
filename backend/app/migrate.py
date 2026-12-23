"""
Schema migrations for the district record service (Alembic).

The service used to call `SQLModel.metadata.create_all` at startup, which can
create a missing table but can never change an existing one: the first schema
change on a live database would have been made by hand. Startup now brings the
database to the newest revision in backend/migrations/versions instead.

A database that an earlier version made with `create_all` has the tables and no
`alembic_version` row. It is stamped as the baseline (0001) — its tables are
exactly what that revision creates — and later revisions are applied on top.

Adding a change:
  cd backend
  python3 -m alembic revision --autogenerate -m "what changed"
  # read the generated file in migrations/versions, then restart the service
"""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import inspect
from sqlalchemy.engine import Engine

BACKEND = Path(__file__).resolve().parents[1]
BASELINE = "0001"
# The tables revision 0001 creates. A database holding all of them and no
# alembic_version table was made by create_all before migrations existed.
BASELINE_TABLES = {"facilities", "encounters", "referrals", "patient_records", "care_referrals", "access_log"}


def _config(connection) -> Config:
    cfg = Config(str(BACKEND / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND / "migrations"))
    cfg.attributes["connection"] = connection
    return cfg


def upgrade(engine: Engine) -> str:
    """
    Bring the database to the newest revision. Returns what was done:
    "created" (empty database), "stamped" (a create_all database adopted as the
    baseline, then upgraded) or "upgraded" (already under migrations).
    """
    with engine.begin() as connection:
        tables = set(inspect(connection).get_table_names())
        cfg = _config(connection)
        if "alembic_version" in tables:
            outcome = "upgraded"
        elif BASELINE_TABLES <= tables:
            command.stamp(cfg, BASELINE)
            outcome = "stamped"
        elif tables & BASELINE_TABLES:
            # Some of the tables and not others: neither an empty database nor a
            # complete one. Guessing here could lose data; stop and say so.
            missing = ", ".join(sorted(BASELINE_TABLES - tables))
            raise RuntimeError(
                "The database has some of the district service's tables but not all of them "
                f"(missing: {missing}). Restore it from a backup or create the missing tables, then start again."
            )
        else:
            outcome = "created"
        command.upgrade(cfg, "head")
    return outcome


def current(engine: Engine) -> str | None:
    """The revision the database is at, or None when it is not under migrations."""
    from alembic.runtime.migration import MigrationContext

    with engine.connect() as connection:
        return MigrationContext.configure(connection).get_current_revision()
