"""
Baseline: the six tables the district service had when migrations were added.

A database made by the old `create_all` startup is stamped with this revision
rather than run through it (app/migrate.py).

PostgreSQL note: `triagepriority` and `referralstatus` are each used by several
tables. Left to `create_table`, the type would be created once per table and the
second attempt would fail, so on PostgreSQL the three enum types are created
here, once, and the columns refer to them without creating them.

Revision ID: 0001
Revises:
"""
from typing import Sequence, Union

import sqlalchemy as sa
import sqlmodel
from alembic import op


revision: str = '0001'
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


ENUMS = {
    'referralstatus': ('INITIATED', 'ACCEPTED', 'IN_TRANSIT', 'COMPLETED', 'CANCELLED'),
    'triagepriority': ('RED', 'YELLOW', 'GREEN'),
    'facilitytier': ('SC', 'PHC', 'CHC', 'SDH', 'DH'),
}


def _enum(name: str):
    """The column type for one enum: a named type on PostgreSQL, a checked string elsewhere."""
    if op.get_context().dialect.name == 'postgresql':
        from sqlalchemy.dialects import postgresql
        return postgresql.ENUM(*ENUMS[name], name=name, create_type=False)
    return sa.Enum(*ENUMS[name], name=name)


def upgrade() -> None:
    if op.get_context().dialect.name == 'postgresql':
        for name, values in ENUMS.items():
            listed = ', '.join(f"'{v}'" for v in values)
            op.execute(f'CREATE TYPE {name} AS ENUM ({listed})')
    referral_status = _enum('referralstatus')
    triage_priority = _enum('triagepriority')
    facility_tier = _enum('facilitytier')

    op.create_table('access_log',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('user_id', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('role', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('method', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('path', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('query', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('status', sa.Integer(), nullable=False),
    sa.Column('detail', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('client', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('access_log', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_access_log_at'), ['at'], unique=False)
        batch_op.create_index(batch_op.f('ix_access_log_path'), ['path'], unique=False)
        batch_op.create_index(batch_op.f('ix_access_log_user_id'), ['user_id'], unique=False)

    op.create_table('care_referrals',
    sa.Column('id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('patient_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('from_facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('to_facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('status', referral_status, nullable=False),
    sa.Column('priority', triage_priority, nullable=False),
    sa.Column('reason', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('clinical_summary', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('transport_mode', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('eta_minutes', sa.Integer(), nullable=True),
    sa.Column('raised_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('updated_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('payload', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('received_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('care_referrals', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_care_referrals_from_facility_id'), ['from_facility_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_care_referrals_patient_id'), ['patient_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_care_referrals_priority'), ['priority'], unique=False)
        batch_op.create_index(batch_op.f('ix_care_referrals_raised_at'), ['raised_at'], unique=False)
        batch_op.create_index(batch_op.f('ix_care_referrals_status'), ['status'], unique=False)
        batch_op.create_index(batch_op.f('ix_care_referrals_to_facility_id'), ['to_facility_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_care_referrals_updated_at'), ['updated_at'], unique=False)

    op.create_table('facilities',
    sa.Column('id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('name', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('tier', facility_tier, nullable=False),
    sa.Column('block', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('beds_total', sa.Integer(), nullable=False),
    sa.Column('beds_occupied', sa.Integer(), nullable=False),
    sa.Column('last_reported_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_table('patient_records',
    sa.Column('id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('name', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('age', sa.Float(), nullable=False),
    sa.Column('gender', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('triage_priority', triage_priority, nullable=True),
    sa.Column('updated_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('payload', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('received_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('patient_records', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_patient_records_facility_id'), ['facility_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_patient_records_triage_priority'), ['triage_priority'], unique=False)
        batch_op.create_index(batch_op.f('ix_patient_records_updated_at'), ['updated_at'], unique=False)

    op.create_table('encounters',
    sa.Column('id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('occurred_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('priority', triage_priority, nullable=False),
    sa.Column('age_band', sqlmodel.sql.sqltypes.AutoString(), nullable=True),
    sa.Column('is_maternal', sa.Boolean(), nullable=False),
    sa.Column('is_under_five', sa.Boolean(), nullable=False),
    sa.Column('received_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.ForeignKeyConstraint(['facility_id'], ['facilities.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('encounters', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_encounters_facility_id'), ['facility_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_encounters_occurred_at'), ['occurred_at'], unique=False)
        batch_op.create_index(batch_op.f('ix_encounters_priority'), ['priority'], unique=False)

    op.create_table('referrals',
    sa.Column('id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('from_facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('to_facility_id', sqlmodel.sql.sqltypes.AutoString(), nullable=False),
    sa.Column('status', referral_status, nullable=False),
    sa.Column('priority', triage_priority, nullable=False),
    sa.Column('raised_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.Column('dispatched_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True),
    sa.Column('completed_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=True),
    sa.Column('received_at', sqlmodel.sql.sqltypes.UTCDateTime(), nullable=False),
    sa.ForeignKeyConstraint(['from_facility_id'], ['facilities.id'], ),
    sa.ForeignKeyConstraint(['to_facility_id'], ['facilities.id'], ),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('referrals', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_referrals_from_facility_id'), ['from_facility_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_referrals_raised_at'), ['raised_at'], unique=False)
        batch_op.create_index(batch_op.f('ix_referrals_status'), ['status'], unique=False)
        batch_op.create_index(batch_op.f('ix_referrals_to_facility_id'), ['to_facility_id'], unique=False)



def downgrade() -> None:
    with op.batch_alter_table('referrals', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_referrals_to_facility_id'))
        batch_op.drop_index(batch_op.f('ix_referrals_status'))
        batch_op.drop_index(batch_op.f('ix_referrals_raised_at'))
        batch_op.drop_index(batch_op.f('ix_referrals_from_facility_id'))

    op.drop_table('referrals')
    with op.batch_alter_table('encounters', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_encounters_priority'))
        batch_op.drop_index(batch_op.f('ix_encounters_occurred_at'))
        batch_op.drop_index(batch_op.f('ix_encounters_facility_id'))

    op.drop_table('encounters')
    with op.batch_alter_table('patient_records', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_patient_records_updated_at'))
        batch_op.drop_index(batch_op.f('ix_patient_records_triage_priority'))
        batch_op.drop_index(batch_op.f('ix_patient_records_facility_id'))

    op.drop_table('patient_records')
    op.drop_table('facilities')
    with op.batch_alter_table('care_referrals', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_care_referrals_updated_at'))
        batch_op.drop_index(batch_op.f('ix_care_referrals_to_facility_id'))
        batch_op.drop_index(batch_op.f('ix_care_referrals_status'))
        batch_op.drop_index(batch_op.f('ix_care_referrals_raised_at'))
        batch_op.drop_index(batch_op.f('ix_care_referrals_priority'))
        batch_op.drop_index(batch_op.f('ix_care_referrals_patient_id'))
        batch_op.drop_index(batch_op.f('ix_care_referrals_from_facility_id'))

    op.drop_table('care_referrals')
    with op.batch_alter_table('access_log', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_access_log_user_id'))
        batch_op.drop_index(batch_op.f('ix_access_log_path'))
        batch_op.drop_index(batch_op.f('ix_access_log_at'))

    op.drop_table('access_log')
    if op.get_context().dialect.name == 'postgresql':
        for name in ENUMS:
            op.execute(f'DROP TYPE IF EXISTS {name}')
