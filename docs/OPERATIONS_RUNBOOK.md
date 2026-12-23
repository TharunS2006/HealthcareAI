# Operations runbook

For the department's IT team and the district programme manager. This covers
what software alone cannot: running the services, keeping data recoverable,
handling devices and keeping care going when systems fail. It is a starting
point — the department must adapt it, name the people responsible, and drill it
before a pilot.

Every command and setting below was checked against the code as of
23 December 2026. Where this document and the code disagree, the code wins;
please correct this document.

## 1. Services and health checks

| Service | Health | Alert when |
|---|---|---|
| District record service (`backend/`, FastAPI) | `GET /health` | non-200 for 2 minutes; `deployment_mode` is not `production`; `records_encrypted` is `false`; `schema_revision` is not the newest migration (`0003` today); `database` is not `postgresql` |
| Mesh relay (`npm run server`) | `GET /health` | non-200 for 2 minutes; `mode` is not `production`; `store` is `memory`; `signIn` is `not configured`; `tokens` is not the scheme you configured (`EdDSA key pair` with `npm run auth:keygen`); `dhoAlerts` is `not configured` where you set up texts; `uptime` drops (an unplanned restart) |
| PostgreSQL | `pg_isready` | down, disk over 80 %, replication lag |

What each `/health` reports:

- **District service:** `status`, row counts (`facilities`, `encounters`,
  `referrals`, `patient_records`, `care_referrals`, `facility_records` by kind,
  `devices`), the assistant
  (`chat_provider`, `chat_model`, `chat_hosting`), `deployment_mode`
  (`production` or `development`), `records_encrypted`, `schema_revision`,
  `database` (the SQLAlchemy dialect) and a `note`.
- **Relay:** `status`, `mode` (`production` or `evaluation`), `store`
  (`memory`, `file` or `upstash`), `signIn` (`enabled` or `not configured`),
  `tokens` (`HS256 shared secret` or `EdDSA key pair`), `tokenMinutes`,
  `origins`, `limits`, `abha`, `bhashini`, `dhoAlerts`, `sockets` and `uptime`. It does
  **not** name its store file; the path is printed in the relay's start-up log
  line (`storeFile`).

A relay in production mode does not start without a signing key of its own.
One in evaluation mode does: if `NODE_ENV=production` is set (or it runs on
Vercel) it runs with sign-in disabled (`signIn: not configured`), and otherwise
it creates a developer secret, `.nalammesh-dev-secret`, at the repository root
and signs HS256 tokens with it. So alert on `mode` and on `tokens`: they must
read `production`, and `EdDSA key pair` when you use `npm run auth:keygen`.

Poll both `/health` endpoints every minute from a monitor outside the hosting
(the department's NOC, or any uptime checker) and page the on-call person.
Ship both services' logs to central storage for at least 180 days (CERT-In
directions of April 2022). The district service's own access log is kept for
`ACCESS_LOG_RETENTION_DAYS` (default 365, never below 180).

## 2. Backups and the restore drill

- **PostgreSQL:** nightly `pg_dump -Fc` plus continuous WAL archiving to a
  second, encrypted location; keep 30 days.
- **Relay store** (`NALAMMESH_RELAY_STORE_FILE`): copy the file nightly and
  after each staff change. It holds the staff directory (with PIN hashes),
  referrals in transit, bed reports, tickets and courier copies of patient
  records. A hosted relay keeps the same in Upstash instead.
- **Keys:** these live in the department's secret store, **not** beside the
  backups:
  - `NALAMMESH_RECORD_KEY` (and `NALAMMESH_RECORD_KEY_PREVIOUS` during a
    rotation) — the records at rest;
  - the relay's token signing key (`NALAMMESH_AUTH_PRIVATE_KEY_FILE`, made with
    `npm run auth:keygen`), or `NALAMMESH_AUTH_SECRET` if the shared secret is
    used instead;
  - `NALAMMESH_VAULT_ESCROW_SECRET` (and `NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS`
    after a rotation) — what opens a phone's encrypted records when nobody who
    knows a PIN for it is left;
  - the database password.

  A backup without its record key cannot be read; a lost record key means lost
  records.
- **Drill, every quarter:**
  1. Restore last night's dump into a fresh database.
  2. Start the district service against it with the record key.
  3. From `backend/`, with the same `DATABASE_URL` and key:
     `python3 scripts/seal_records.py --check`. It must report 0 plain rows,
     0 under an old key and 0 unreadable, and exit 0.
  4. Check `/health` (`schema_revision`, `records_encrypted`) and read a known
     test patient.
  5. Record the time taken; it is your recovery time.

## 3. Upgrades

The district service migrates its database **on every start, in every mode**
(`backend/app/migrate.py`, called from `app/main.py`). There is no switch to
turn this off, and it does **not** refuse to start on an un-migrated database:

- an empty database is built to the newest revision;
- a database made by a release from before migrations (all six original tables,
  no `alembic_version`) is stamped as revision `0001` and upgraded;
- a database already under migrations is upgraded to the newest revision;
- only a database holding **some but not all** of the original six tables is
  refused, with a message naming the missing ones.

So the backup in step 2 is the only way back.

1. CI green on the release commit (see `PRODUCTION_READINESS.md` §5.8).
2. Back up the database and the relay store file.
3. Optional, to see where the database stands. From `backend/`, with
   `DATABASE_URL` **exported in the shell** (the Alembic command line does not
   read `backend/.env`; without the variable it acts on `backend/district.db`):

       python3 -m alembic current   # the revision the database is at (blank: not under migrations yet)
       python3 -m alembic history   # every revision in this release

   Let the service do the upgrade. `python3 -m alembic upgrade head` by hand
   gives the same result only on a database already under migrations
   (`current` shows a revision) or an empty one: adopting a database from
   before migrations, and refusing a partial one, happen only in the service's
   own start-up (`app/migrate.py`), and the command line fails on such a
   database. `upgrade head --sql` prints the SQL without connecting, for a
   review before the release.
4. Deploy and restart the **district service first**. Check that `/health`
   answers and shows the expected `schema_revision`.
5. Then restart the relay, then publish the app (web build and APK). The order
   matters: a newer app can send record kinds an older district service does
   not know. It answers 422, and the app's outbox treats a refusal as permanent:
   the upload is set aside as blocked and the worker is told.
6. Check both `/health` endpoints and sign in as a test ANM.
7. A browser tab that was open during the upgrade goes on with the old version
   until it loads a page afresh, which its next click may do by itself and then
   ask for the PIN. Tell staff to reload the app once.

Each migration has a `downgrade`, but downgrading drops what the migration
added (revision `0003` drops the devices' check-ins; revision `0002` drops the
`facility_records` table, with every queue token, appointment, stock line, lab
order, ticket and bed report in it). Restore from the backup instead.

## 4. Keys

### Record key (district service)

Run every command from `backend/`, with the same `DATABASE_URL` and key
variables the service uses (`seal_records.py` reads `backend/.env`, as the
service does).

1. `python3 scripts/seal_records.py --new-key` prints a new key.
2. Set the new key as `NALAMMESH_RECORD_KEY` and the old one as
   `NALAMMESH_RECORD_KEY_PREVIOUS` (comma-separated if there are several old
   keys). Restart the service. Rows sealed under either key still open; new
   writes use the new key only.
3. `python3 scripts/seal_records.py` re-encrypts every row under the new key.
   It is safe while the service is writing: a row edited during the run is
   left with the edit, never overwritten with the old copy.
4. `python3 scripts/seal_records.py --check` must report 0 under an old key and
   exit 0.
5. Unset `NALAMMESH_RECORD_KEY_PREVIOUS` and restart.

Exit codes of `seal_records.py`:

| Code | Meaning |
|---|---|
| 0 | Everything is sealed under the current key |
| 1 | No key is set, or a key is not a valid key (the message names the variable, never the value) |
| 2 | `--check`: rows are plain or under an old key. A run: some rows kept changing while it ran — run it again |
| 3 | Some rows open under no configured key — a key is missing or wrong. They are left untouched and listed by id |

The older form `NALAMMESH_RECORD_KEY=<new>,<old>` still works the same way.

In production mode the service does not start with a key it cannot use, and
names the variable. In any other mode it starts, and `/health` and every record
route answer 503. After changing a key, run
`python3 scripts/seal_records.py --check` (exit 1 names the bad variable) and
check `/health`.

### Token signing key (relay and district service)

1. `npm run auth:keygen -- /path/to/new-auth.pem` writes the private key
   (owner-only) and `new-auth.pem.pub`. It never overwrites an existing file,
   so give a new name.
2. Relay: `NALAMMESH_AUTH_PRIVATE_KEY_FILE=/path/to/new-auth.pem` (or the PEM
   itself in `NALAMMESH_AUTH_PRIVATE_KEY` on a hosted relay).
   District service: `NALAMMESH_AUTH_PUBLIC_KEY_FILE=/path/to/new-auth.pem.pub`
   (or `NALAMMESH_AUTH_PUBLIC_KEY`).
3. Restart both together. There is no overlap period: every existing session
   token stops working and everyone signs in again.

If the shared secret is used instead, change `NALAMMESH_AUTH_SECRET` to the
same new value on both and restart both. When a public key is configured, the
district service refuses HS256 tokens even if the secret is also set.

A suspected leak of either key is an incident (§6).

## 5. Devices

The app keeps patient records on the device so it works offline, encrypted
under the staff PINs. A PIN is short, so the phone's own encryption and screen
lock still have to be on.

- Facility-owned Android, iPhone or iPad devices only, enrolled in mobile
  device management (MDM): device encryption on (default on Android 10+ and on
  every iPhone and iPad with a passcode), a screen lock of at least 6 digits,
  automatic OS updates, the app installed and updated through MDM, remote wipe
  enabled.
- Shared PCs: one OS account per person, disk encryption (BitLocker), screen
  lock after 5 minutes.
- **Lost or stolen device:** the facility in charge reports it to the district
  the same day. The district:
  1. looks at the devices panel (command centre, or beds and equipment): it
     says how many records that phone was still holding back and since when.
     Then wipes the phone through MDM. A device holds its own facility's staff
     PIN hashes, so someone with the phone and a PIN can still sign in
     **offline** and read what is on it until it is wiped;
  2. deactivates the user's account at `/admin`. The relay refuses it at once.
     The district service refuses it within `NALAMMESH_RELAY_CHECK_SECONDS`
     (60 by default) if `NALAMMESH_RELAY_URL` is set, and otherwise only when
     the token expires (12 hours by default);
  3. records the incident.

  A replacement device offers to restore the facility's uploaded records after
  sign-in (on the ANM dashboard and the OPD registration page). It restores
  patients, and the facility's working records changed in the last 30 days
  (queue tokens, appointments, lab orders) or the last 365 days (stock lines,
  maintenance tickets, the bed and equipment report). A patient record the
  device already holds is never overwritten; a working record is replaced only
  by a newer one, and never while a change to it is still waiting to upload.
  Records the lost phone had not yet uploaded are lost, and the device's own
  audit trail is not restored; ask the staff member to re-enter that day's work
  from paper.

## 6. Incidents

- Report cyber incidents to CERT-In within 6 hours, and personal-data breaches
  to the Data Protection Board and the affected people as the DPDP Rules
  require. Name who files each.
- First actions: preserve logs; rotate any exposed key (§4); deactivate any
  exposed account; restore from backup if data was altered.

## 7. Paper fallback

When the app, a device or the network is down, care does not wait.

- Every facility keeps printed OPD registers, referral slips and a printed copy
  of the triage danger-sign list.
- A referral slip goes with the patient; the receiving facility phones the
  referral in (102/108 for transport, as today).
- When the system is back, the staff member enters the paper records the same
  day and marks them "entered from paper" in the notes.

## 8. Training and helpdesk

- Before go-live: half a day for ANMs (registration, triage, referral, sync,
  what to do offline), half a day for MOs (pre-arrival board, triage review),
  one hour for DHOs (district totals, audit log, staff administration).
- Each trainee completes a test registration and referral on a training build.
- A helpdesk number and an escalation path printed on every facility's wall.
