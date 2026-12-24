"""
Device check-ins, and queue, stock and appointment records in one table.

device_status is each device's last check-in (app/models.py, DeviceStatus).

Releases of December 2026 that came before migrations kept the queue, stock and
appointment records in a table each. A database one of them made with
create_all is stamped at 0001 (app/migrate.py): its device_status is left as it
is, and what its three tables hold moves into facility_records. Their rows are
plain text; scripts/seal_records.py encrypts them once a record key is set.

Revision ID: 0003
Revises: 0002
"""
from typing import Sequence, Union

import sqlalchemy as sa
import sqlmodel
from alembic import op


revision: str = '0003'
down_revision: Union[str, None] = '0002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


OLD_TABLES = {'queue_records': 'queue', 'stock_records': 'stock', 'appointment_records': 'appointment'}


def upgrade() -> None:
    tables = set() if op.get_context().as_sql else set(sa.inspect(op.get_bind()).get_table_names())
    if 'device_status' not in tables:
        op.create_table('device_status',
        sa.Column('device_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
        sa.Column('facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('user_id', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('role', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('pending', sa.Integer(), nullable=False),
        sa.Column('blocked', sa.Integer(), nullable=False),
        sa.Column('oldest_pending_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True),
        sa.Column('last_upload_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True),
        sa.Column('secret_hash', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('recoverable', sa.Boolean(), nullable=True),
        sa.Column('encrypted', sa.Boolean(), nullable=True),
        sa.Column('app_version', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
        sa.Column('reported_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint('device_id')
        )
        with op.batch_alter_table('device_status', schema=None) as batch_op:
            batch_op.create_index(batch_op.f('ix_device_status_facility_id'), ['facility_id'], unique=False)
            batch_op.create_index(batch_op.f('ix_device_status_reported_at'), ['reported_at'], unique=False)
    for table, kind in OLD_TABLES.items():
        if table not in tables:
            continue
        op.execute(
            f"INSERT INTO facility_records (id, kind, facility_id, updated_at, payload, received_at) "
            f"SELECT '{kind}:' || id, '{kind}', facility_id, updated_at, payload, received_at FROM {table}"
        )
        op.drop_table(table)


def downgrade() -> None:
    with op.batch_alter_table('device_status', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_device_status_reported_at'))
        batch_op.drop_index(batch_op.f('ix_device_status_facility_id'))
    op.drop_table('device_status')
