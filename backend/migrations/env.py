"""
Alembic environment for the district record service.

Two ways in:
  - the service at startup (app/migrate.py) passes its own open connection in
    config.attributes["connection"], so migrations run on the engine the
    service is about to use;
  - the command line (`python3 -m alembic ...` from backend/) builds an engine
    from DATABASE_URL, or with `--sql` prints the statements for that
    database's dialect without connecting.
"""

import os

from alembic import context
from sqlalchemy import create_engine, pool
from sqlmodel import SQLModel

from app import models  # noqa: F401  — registers every table on SQLModel.metadata

target_metadata = SQLModel.metadata


def _run(connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        # SQLite cannot ALTER most things in place; batch mode rebuilds the table.
        render_as_batch=connection.dialect.name == "sqlite",
        compare_type=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    supplied = context.config.attributes.get("connection")
    if supplied is not None:
        _run(supplied)
        return
    url = os.environ.get("DATABASE_URL", "sqlite:///./district.db")
    engine = create_engine(url, poolclass=pool.NullPool)
    with engine.connect() as connection:
        _run(connection)
        connection.commit()


def run_migrations_offline() -> None:
    """`python3 -m alembic upgrade head --sql` — print the SQL instead of running it."""
    url = os.environ.get("DATABASE_URL", "sqlite:///./district.db")
    context.configure(
        dialect_name=url.split(":", 1)[0].split("+", 1)[0],
        target_metadata=target_metadata,
        literal_binds=True,
        render_as_batch=url.startswith("sqlite"),
    )
    with context.begin_transaction():
        context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
