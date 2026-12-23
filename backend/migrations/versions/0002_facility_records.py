"""
Facility working records: queue tokens, appointments, medicine stock lines,
diagnostic orders, maintenance tickets and bed reports.

They were kept on the device that made them and nowhere else. This table holds
a copy so a replacement device can restore them (app/models.py, FacilityRecord).

Revision ID: 0002
Revises: 0001
"""
from typing import Sequence, Union

import sqlalchemy as sa
import sqlmodel
from alembic import op


revision: str = '0002'
down_revision: Union[str, None] = '0001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # A database the service built with create_all before migrations existed
    # is stamped at 0001 (app/migrate.py); if it was built by a release that
    # already had this table, leave the table and its indexes as they are.
    if not op.get_context().as_sql and 'facility_records' in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table('facility_records',
    sa.Column('id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('kind', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('updated_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('payload', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('received_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('facility_records', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_facility_records_facility_id'), ['facility_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_facility_records_kind'), ['kind'], unique=False)
        batch_op.create_index(batch_op.f('ix_facility_records_updated_at'), ['updated_at'], unique=False)


def downgrade() -> None:
    with op.batch_alter_table('facility_records', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_facility_records_updated_at'))
        batch_op.drop_index(batch_op.f('ix_facility_records_kind'))
        batch_op.drop_index(batch_op.f('ix_facility_records_facility_id'))
    op.drop_table('facility_records')
