# NalamMesh — District Record Service

FastAPI service with three jobs the device-first app cannot do on its own:

1. **Pre-arrival hand-off.** Every patient registered or updated on a device,
   and every referral, is queued on that device and uploaded here when it has a
   connection (`lib/sync/outbox.ts`). A receiving facility reads its
   **pre-arrival board** (`/incoming`) from here, so the record reaches the
   hospital before the ambulance does. These are **identified records** — name,
   age, vitals, history — and are treated as such below.
2. **District oversight.** The data verification page (`/data`) and the access log on
   the audit trail (`/audit`) read from here.
3. **Layer 2 of the in-app assistant** (`/api/v1/chat`), when a model is
   configured.

## This is not the clinical source of truth

Each device's own IndexedDB is. If this service is down, care continues: the
device keeps working, uploads wait in the outbox (retried forever, oldest
first), and every screen that reads the service says it could not be reached
rather than showing an empty list.

## Run

    pip install -r requirements.txt            # SQLite, for one machine
    pip install -r requirements-postgres.txt   # PostgreSQL, for a deployment
    uvicorn app.main:app --port 8000

Interactive API docs: http://localhost:8000/docs (turn off with `API_DOCS=off`).

## Who may call what

Every `/api/v1` route except the assistant needs the **session token the mesh
relay signs** when a staff member enters their PIN (`app/access.py`). It is
verified with the relay's Ed25519 public key (`NALAMMESH_AUTH_PUBLIC_KEY` or
`_FILE`, from `npm run auth:keygen`) — this service can then check tokens but
not make them, and refuses HS256 ones — or else with the same
`NALAMMESH_AUTH_SECRET` as the relay. The role and posting come from the
token, never from the request. Permissions are generated from the app's own
role table (`lib/auth/permissions.ts` → `app/permissions.json`, `npm run
export:permissions`), so the two cannot drift.

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | `/health` | anyone | Liveness, table counts, which assistant provider is live (never a key), `deployment_mode`, `records_encrypted`, `schema_revision`, `database` |
| POST | `/api/v1/records/patients` | the facility the record is filed under, a facility on a referral for that patient, or DHO / Super Admin | Upload a patient record (identified). An older copy never overwrites a newer one |
| POST | `/api/v1/records/referrals` | the referring facility to raise it; either facility on it to update it; DHO / Super Admin | Upload a referral with its clinical payload |
| GET | `/api/v1/records/incoming?facility_id=` | MO, Hospital Admin — own facility; DHO, Super Admin — any | Patients en route to a facility, most urgent first |
| GET | `/api/v1/records/patients?facility_id=` | a facility's own staff; DHO, Super Admin — any | The records filed under a facility, paged, ids first (`ids_only`) — how a replacement phone restores its facility's history |
| POST | `/api/v1/records/facility` | the facility the record belongs to; DHO, Super Admin — any | Upload a facility working record: `kind` is `queue`, `appointment`, `stock`, `diagnostic`, `ticket` or `resource` (the bed and equipment report, whose id is the facility id). An older copy never overwrites a newer one, and a record never moves to another facility (409) |
| GET | `/api/v1/records/facility?facility_id=&kind=&since_days=` | the facility's staff who work with that kind (queue, appointments, stock: MO; lab orders: MO, Specialist; tickets and bed reports: MO, Hospital Admin); DHO, Super Admin — tickets and bed reports of any | That facility's records of one kind, paged, ids and versions first (`ids_only`) — how a replacement phone restores them |
| POST | `/api/v1/devices/heartbeat` | any signed-in staff | A device's check-in: how many records it still holds, since when, how many were refused, whether it encrypts and whether the relay holds a recovery copy of its key. Counts only. It must carry a secret of the device's own (`device_secret`, 32–128 hex characters; without one, 422). The service keeps its SHA-256 from the first check-in and refuses (409) a check-in for that device id with any other; the device then takes a new id and secret. A device row stored before secrets were required is claimed by the first check-in with one, and only by staff of that row's facility or a district role (a row with no facility: a district role only) |
| GET | `/api/v1/devices?facility_id=` | MO, Hospital Admin, Specialist — own facility; DHO, Super Admin — any | Each device's last check-in: quiet devices still holding records (unsent or refused) first, then the longest silent; marked quiet after `NALAMMESH_DEVICE_QUIET_HOURS` |
| GET | `/api/v1/district/overview?days=` | DHO, Super Admin | Every figure on the DHO's command centre, computed here from all uploaded records (`app/district.py`). Counts only, never a record |
| GET | `/api/v1/store` | DHO, Super Admin | Everything the record store holds, newest first (data verification page) |
| GET | `/api/v1/store/records?table=patient_records\|care_referrals` | DHO, Super Admin | Every stored record in one table, paged by id — what the pilot measures on the data verification page are computed from |
| GET | `/api/v1/access-log` | DHO, Super Admin | Who read or uploaded identified records, refused attempts included |
| POST | `/api/v1/chat` | anyone, rate-limited (or signed-in staff only, with `CHAT_REQUIRE_SIGN_IN`) | Assistant Layer 2 |
| POST | `/api/v1/facilities`, `/api/v1/encounters`, `/api/v1/referrals` | any signed-in staff | De-identified reporting (no name, ABHA id, vitals or complaint) |
| GET | `/api/v1/district/summary`, `/api/v1/facilities/{id}/scorecard` | DHO, Super Admin | Aggregates over the de-identified tables |
| GET | `/api/v1/facilities` | any signed-in staff | Reporting facilities |

The DHO's command centre reads `/api/v1/district/overview`, computed from the
identified records devices upload. When the service cannot be reached it shows
its last answer, marked with its age, or failing that the device's own records,
and says so. The de-identified reporting tables behind `/district/summary` and
`/scorecard` are still **not fed by the app**: wire a sender before relying on
those two.

## Safeguards

- **Access log.** Every `/api/v1` request except the assistant is recorded:
  time, user, role and posting from the token (refused requests too, anonymous
  ones as anonymous), method, path, query, status, the caller's address, and
  which records it carried or returned (`patient P-1`, `3 incoming case(s): …`).
  The DHO reads it on the Audit screen.
- **Revocation.** With `NALAMMESH_RELAY_URL` set, a token whose user has since
  been deactivated, moved or re-roled is refused here at once, not when it
  expires (12 hours). Answers are cached for a minute. In production an
  unreachable relay refuses the token (`NALAMMESH_RELAY_CHECK=lenient` to
  admit it instead); in development it admits it.
- **Whose record it is.** A patient record belongs to the facility it is filed
  under. Another facility's upload for the same id is refused (403) unless a
  stored referral for that patient names that facility; a referral can be
  raised only by its `from` facility, for a patient that facility may write,
  and who it is from and about never changes afterwards. Where it goes changes
  only when the facility it was sent to has declined it and the referring
  facility sends it on; a late copy from before that is not applied. A receiving
  hospital's copy therefore waits (the app keeps it queued and retries) until
  the referring facility's referral has arrived. Refusals are in the access
  log with their reason. DHO and Super Admin may correct any record.
- **Device clocks.** An `updated_at` more than
  `NALAMMESH_CLOCK_TOLERANCE_SECONDS` (10 minutes) ahead of the server is
  stored as the arrival time, so a phone with its date set ahead cannot win
  every later edit. A phone whose clock runs slow still loses to copies with
  later times; set phones' clocks from the network.
- **Encryption at rest.** With `NALAMMESH_RECORD_KEY`, a patient's name and
  payload, a referral's reason, clinical summary and payload, and every
  facility working record's payload are sealed (Fernet: AES-128-CBC +
  HMAC-SHA256) before they reach the database; the columns the service filters
  on (ids, facility, priority, age, timestamps) stay plain.
  `scripts/seal_records.py` seals rows written before the key and rotates keys:
  set the new key as `NALAMMESH_RECORD_KEY` and the old one as
  `NALAMMESH_RECORD_KEY_PREVIOUS` (decrypt only), restart, run the script, run
  it with `--check` until it exits 0, then unset the previous key. It is safe
  while the service is writing (an edit made during the run is kept). Exit
  codes: 0 all current; 1 no key or a bad key; 2 rows still plain or under an
  old key (`--check`), or rows that were busy (run again); 3 rows no configured
  key opens. Full procedure: [`docs/OPERATIONS_RUNBOOK.md`](../docs/OPERATIONS_RUNBOOK.md)
  §4. Losing the key loses the records: back it up apart from the database. A
  missing or wrong key answers 503, never garbage. In production mode a garbled
  key stops the service from starting; run `--check` after any key change.
- **Access-log retention.** Rows older than `ACCESS_LOG_RETENTION_DAYS` (365;
  never below 180, the CERT-In minimum) are removed at startup and hourly.
- **Production mode.** With `NALAMMESH_DEPLOYMENT_MODE=production` the service
  does not start without a record key, a relay to check revocation with, a
  named CORS origin, the relay's public key or a real auth secret, and
  PostgreSQL; each can be waived by name in `NALAMMESH_PRODUCTION_WAIVE`
  (a public key that is set but cannot be read cannot be waived). `/health` reports the mode, whether
  records are encrypted, the schema revision and the database, for monitoring.
- **Limits and headers.** Request bodies over `MAX_REQUEST_BYTES` (2 MB) are
  refused with 413, counted as they arrive so a chunked upload cannot slip
  past. Responses are `nosniff`, unframeable and referrer-free; `/api/v1`
  responses are `no-store`, so no browser or proxy keeps a copy.
- **Assistant.** Phone, Aadhaar and ABHA numbers and email addresses are
  removed from a question before it is sent (on the device and again here);
  callers are rate-limited per minute and per day, with a daily ceiling for
  the whole process; a signed-in caller's role comes from their token. A
  self-hosted model (`CHAT_BASE_URL`) keeps questions inside the department's
  own infrastructure; `/health` says `chat_hosting: self-hosted | external`.

## Configuration

All environment variables; every one is documented in
[`.env.example`](./.env.example). The ones a deployment must decide:

| Variable | Default | Production |
|---|---|---|
| `NALAMMESH_DEPLOYMENT_MODE` | development | `production` — the service then refuses to start until the items below are set |
| `DATABASE_URL` | `sqlite:///./district.db` | `postgresql+psycopg://…` (install `requirements-postgres.txt`). The schema is migrated at startup |
| `NALAMMESH_RECORD_KEY` | unset (plain text) | A Fernet key (`python3 scripts/seal_records.py --new-key`), kept in a secret store and backed up separately from the database |
| `NALAMMESH_RECORD_KEY_PREVIOUS` | unset | Only during a key rotation: the old key(s), comma-separated, used to decrypt only |
| `ACCESS_LOG_RETENTION_DAYS` | 365 | As the department's retention policy says; never below 180 |
| `NALAMMESH_AUTH_PUBLIC_KEY` / `_FILE` | unset | The relay's Ed25519 public key (`npm run auth:keygen`); preferred over the shared secret |
| `NALAMMESH_AUTH_SECRET` | dev file | Only without a public key: the relay's value, 32+ random characters |
| `NALAMMESH_RELAY_URL` | unset | The relay's address, so revoked accounts are refused at once |
| `CORS_ORIGINS` | `*` | The app's own origin(s) only, plus `http://localhost` and `capacitor://localhost` for the Android and iOS apps ([`docs/MOBILE.md`](../docs/MOBILE.md)) |
| `NALAMMESH_CLOCK_TOLERANCE_SECONDS` | 600 | How far ahead of this server an upload's `updated_at` may be before it is stored as the arrival time |
| `API_DOCS` | on | `off` |
| `CHAT_BASE_URL` / `CHAT_MODEL` | unset | A model the department hosts, or leave the assistant offline-only |
| `CHAT_REQUIRE_SIGN_IN` | false | `true` unless citizens are meant to reach the cloud assistant |
| `NALAMMESH_DEVICE_QUIET_HOURS` | 24 | Hours without a check-in before a device holding unsent records is flagged |

## Deployment

The service holds identified health records. Run it on the facility or
district network or a State Data Centre / MeitY-empanelled cloud, behind TLS,
on PostgreSQL with backups — never on a public free tier. A `Procfile` is
included for hosts that use one:

    web: uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}

Point the app at it with `NEXT_PUBLIC_REPORTING_URL` (repository-root
`.env.example`).

### Schema changes

The schema is owned by Alembic (`migrations/`). Startup runs `upgrade head`;
a database created by an earlier release (`create_all`) is recognised and
stamped at the baseline rather than rebuilt. To change the schema: edit
`app/models.py`, then

    cd backend && python3 -m alembic revision --autogenerate -m "what changed"

review the generated file, and commit it. `npm run verify:record-safety`
fails while the models and the migrations disagree. The revisions today are
`0001` (baseline), `0002` (facility working records) and `0003` (devices'
check-ins).

By hand, from `backend/`: `python3 -m alembic current` and `history`. The
command line reads `DATABASE_URL` from the shell, not from `backend/.env`;
without it, it acts on `./district.db`. `upgrade head` by hand works only on
an empty database or one already under migrations — adopting a pre-migration
database happens only at the service's start-up. `upgrade head --sql` prints
the SQL without connecting. Migrations run on every start with no switch to
turn them off, so take a backup before deploying any release, and restore it
rather than downgrade (a downgrade drops the tables it removes). Upgrade order
and the rest of operations:
[`docs/OPERATIONS_RUNBOOK.md`](../docs/OPERATIONS_RUNBOOK.md).

The assistant alone can be deployed without the record store —
`scripts/build_assistant_deploy.sh` stages it with the same guards
(`api/index.py`).

## Checks

    npm run verify:records-api         # upload → pre-arrival board, stale replays
    npm run verify:store-api           # data verification page totals, ordering, payloads
    npm run verify:access-api          # only relay-signed tokens; facility scope
    npm run verify:facility-records    # queue, stock, appointments, check-ins, district overview
    npm run verify:backend-hardening   # access log, body limit, headers, docs, revocation
    npm run verify:chat-guard          # redaction, rate limits, sign-in policy
    npm run verify:chat-provider       # provider selection, hosting, failure reporting
    npm run verify:record-safety       # migrations, ownership, clocks, encryption, retention, production mode
    npm run verify:key-rotation        # record-key rotation: old keys decrypt only, seal_records re-encrypts, edits mid-run kept
    npm run verify:facility-records    # facility working records: upload, ownership, sealing, restore, district totals, migration
    npm run verify:postgres            # the same against a real PostgreSQL (TEST_POSTGRES_URL)
