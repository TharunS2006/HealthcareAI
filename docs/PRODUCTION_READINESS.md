# NalamMesh — production readiness and government handover

*Status as of 12 November 2026. Read this before NalamMesh is used for any real patient.*

## 1. Where it stands

**The software side is ready for a supervised pilot. It is not yet cleared for
use with real patients.** The code now enforces what a government deployment
needs from software: authenticated and audited access to records, a production
mode with no demonstration data, durable server state, offline operation
verified in a browser, and accessibility and dependency checks in CI. What
remains are approvals and operational arrangements that no code change can
supply: a licence from the team, clinical validation of the triage engine, the
regulator's view of it, an empanelled security audit, government hosting,
ABDM certification, and a language-cell review of the draft Hindi and Marathi
staff-screen text. Section 3 lists each one, with who owns it.

**The next step is a supervised pilot on one referral chain, not a wider
rollout.** The proposal, the validation protocol that measures triage safety
and referral times, a request to a department sponsor with the budget lines,
and a draft licence for the team to sign are in [`docs/pilot/`](./pilot/).

## 2. What the software enforces now

Every row is checked automatically on every push (`.github/workflows/ci.yml`)
unless marked otherwise. `verify:postgres` needs a PostgreSQL database
(`TEST_POSTGRES_URL`); CI provides one, and on a machine without one it skips.

| Area | What holds | Checked by |
|---|---|---|
| The whole system | A production build, the relay on its store file and the district service, driven in a browser: the Super Admin creates staff; an ANM on a new device registers a RED patient and the referral goes up a tier; the receiving MO sees the patient on the Pre-Arrival Board; the DHO sees the access log; a deactivated MO is refused by both servers; a restarted relay keeps every account; a replacement phone restores a record only the district service held | `check:production` (browser) |
| Replacement phones | A phone that replaces a lost one restores its facility's patients from the district service — only what it lacks, never overwriting — and the offer appears on the ANM dashboard and OPD screen | `verify:cloud-records`, `verify:access-api`, `check:production` |
| Sign-in | PIN checked by the relay. Five wrong tries lock the account for five minutes (unknown Staff IDs too); 20 wrong tries in a day lock it for the day; 40 wrong tries from one network address in five minutes stop that address. Signed session tokens last 12 hours by default (`NALAMMESH_TOKEN_TTL_MINUTES`, 15 minutes to 24 hours). A device holds PIN hashes of its own facility's staff only | `verify:relay`, `verify:relay-hardening`, `verify:permissions` |
| PIN policy | A new PIN is 6–8 digits and not one digit repeated, a run (123456, 987654) or a repeated block (121212); PINs set under the earlier 4–6 digit rule still sign in until changed. PINs are stored as PBKDF2-SHA256 hashes (600,000 iterations). Offline, five wrong PINs on a device lock it there for five minutes, each further wrong PIN doubles the wait up to a day, and only a correct PIN clears the count | `verify:session-lock`, `verify:relay-hardening` |
| Roles and scope | Six roles; every screen, action and server route checks the role and the posting — a PHC reads its own pre-arrival board, not the District Hospital's. A patient's record reaches only the devices of the registering facility, of facilities on the patient's referrals, and of district officers, and only they may change it | `verify:permissions`, `verify:access-api`, `verify:referral-flow`, `verify:relay` |
| Record ownership on the district service | A facility may write only the patients filed under it and patients a stored referral connects it to; it may raise a referral only from itself, and update only referrals that name it; who a referral is from, to and about never changes. A facility's working records are written and read by that facility only. The DHO and Super Admin may write any. Refusals are 403 and appear in the access log | `verify:record-safety`, `verify:facility-records`, `verify:postgres` |
| Production mode | App and relay: no demo patients, accounts or pages; the first Super Admin from a bootstrap PIN, ignored once one exists; demonstration referrals refused. District service: with `NALAMMESH_DEPLOYMENT_MODE=production` it will not start without a record key, the relay's address, named CORS origins, the relay's public key or a 32+ character secret, and PostgreSQL. Each can be waived only by name (`NALAMMESH_PRODUCTION_WAIVE`), and a public key that cannot be read cannot be waived | `verify:production-mode`, `verify:relay`, `verify:record-safety` |
| Relay transport | A production relay does not start on plain HTTP: it needs `NALAMMESH_TLS_CERT_FILE` and `NALAMMESH_TLS_KEY_FILE`, or `NALAMMESH_PLAIN_HTTP=behind-tls-proxy`. It answers browser pages only from its own host and the installed app unless other origins are named in `NALAMMESH_ALLOWED_ORIGINS`. Only a patient record of the right shape is stored as one; bed counts and tickets go to signed-in sockets only | `verify:relay-hardening` |
| Key-pair tokens | With `npm run auth:keygen`, the relay signs tokens with an Ed25519 private key and the district service holds only the public key, so it can check a token but not make one; it then refuses HS256 tokens even if the shared secret is also set. A key of the wrong kind stops the relay | `verify:relay-hardening` |
| Server state survives restarts | A production relay keeps staff accounts and referrals in transit in an atomically written, owner-only file, and refuses to start with them in memory | `verify:relay` (a real restart) |
| District record service | A relay-signed token on every record route; every request access-logged (refused ones too) and readable by the DHO on the Audit screen; revoked accounts refused within a minute when `NALAMMESH_RELAY_URL` is set; 2 MB body limit; record responses never cached; API docs can be turned off | `verify:backend-hardening`, `verify:cloud-records`, `verify:access-api` |
| Device clocks | The district service stores an `updated_at` more than 10 minutes ahead of its clock (`NALAMMESH_CLOCK_TOLERANCE_SECONDS`, default 600) as the time it arrived; the relay brings a patient record more than 5 minutes ahead back to its own clock. A phone with its date set ahead cannot win every later edit | `verify:record-safety`, `verify:facility-records`, `verify:relay-hardening` |
| Records at rest | With `NALAMMESH_RECORD_KEY`, a patient's name and record, a referral's reason, clinical summary and record, and every facility working record are sealed with Fernet before they reach the database. `seal_records.py` seals rows written before the key, and rotates keys: `NALAMMESH_RECORD_KEY_PREVIOUS` holds old keys for decrypting only, and a row edited during the run keeps the edit. Unreadable rows are listed, never half-rewritten | `verify:record-safety`, `verify:key-rotation` |
| Schema migrations | Alembic (`backend/migrations`, revisions 0001–0002). The service upgrades its database on every start; a database from before migrations is adopted, not rebuilt; one with only some of the tables is refused; the models and the migrations must agree | `verify:record-safety`, `verify:facility-records`, `verify:postgres` |
| PostgreSQL | The district service runs against a real PostgreSQL 16 | `verify:postgres` (CI service) |
| Offline | An installed app opens every ANM screen with the server stopped; uploads wait in a durable outbox, oldest first, and are never dropped; a change saved while its earlier version is uploading is not lost; every database version a phone may hold upgrades cleanly | `check:offline` (browser), `verify:service-worker`, `verify:outbox`, `verify:facility-sync`, `verify:db-upgrade` |
| Field-level merge and ids | Two copies of a patient record edited apart (on two devices, or on a device and the relay) keep both edits, field by field; a device told the relay's time stamps its changes on it. Patient ids carry 64 random bits and referral ids 40, so devices that cannot reach each other do not collide | `verify:sync-merge` |
| Duplicate patients | Registration stops before saving a record that looks like one already on this device (name, age, sex, phone, village, ABHA number) and asks the clerk to choose; the clerk can always answer "different person". The registration desk searches by name, phone and village | `verify:duplicates` |
| Facility working records | Queue tokens, appointments, stock lines, diagnostic orders, maintenance tickets and the bed and equipment report upload to the district service through the same outbox as patients, only from the facility's own staff or a district officer, and restore to a replacement phone without overwriting anything it holds | `verify:facility-sync`, `verify:facility-records` |
| District totals from the server | The DHO's "district records" panel is counted by the district service from what facilities uploaded (`GET /api/v1/district/records-summary`, DHO and Super Admin only): patients by triage colour, referrals, queue tokens, appointments and stock lines. A failure shows a reason, never zeros | `verify:facility-records`, `verify:facility-sync` |
| On the device | Idle screens lock behind the PIN (15 minutes); on Android no screenshots or recent-apps thumbnail, and app data is excluded from cloud backup and device transfer | `verify:session-lock`; Android flags by inspection |
| No invented figures | Every number on a screen comes from a record or says "not recorded" — vitals, stock, queue waits, follow-ups, scorecards | `verify:intake`, `verify:stock`, `verify:queue-tokens`, `verify:followup`, `verify:metrics` |
| Triage safety | The danger-sign rules decide RED / YELLOW / GREEN; the on-device model's opinion is shown beside the result and never changes it. With the model unavailable, all 42 test cases still get their expected acuity. The result slip says it is decision support and the health worker or MO decides | `verify:triage` (42 cases) |
| Triage rules | Children aged 5–17 are judged on limits for their age, not an adult's. Adults with normal readings and a danger sign in the complaint (chest pain, signs of a stroke, heavy bleeding, a bite or poisoning, self-harm, a stiff neck with fever, difficulty in breathing) are not rated routine. A danger sign counts whether ticked or written in English, Hindi or Marathi, and a plain negation ("no bleeding") is ignored. A reading not taken (SpO2, pulse, breathing rate, or blood pressure from age five) is never assumed normal: the patient is at least YELLOW and the slip names the missing reading | `verify:triage`, `verify:danger-signs`, `verify:intake` |
| Data notice and consent | Every new registration records the basis for processing — the patient's consent, a parent's or guardian's for a child under 18, or a medical emergency (care never waits; consent is completed later from the patient's record) — with the notice language (Marathi, Hindi, English), notice version, worker and time; it travels with the record to the district service | `verify:consent`, `check:production` (browser) |
| Measuring the triage | The examining worker or MO records their own acuity beside the tool's on the triage slip (a more urgent rating raises priority, a less urgent one never lowers it); the DHO's Data Inspector shows under-triage, over-triage, RED caught and median referral times — from every record the district service holds, merged with the device's own — and exports a de-identified CSV for the pilot | `verify:pilot-metrics`, `verify:store-api`, `check:production` (browser) |
| Edits reach every device | A record changed after registration (consent, a clinician's triage, a follow-up visit) reaches every device that holds it; an older copy from an offline phone never replaces a newer one | `verify:relay`, `verify:consent`, `check:production` |
| District configuration | The department, state, district, programme, station code, nodal officer, address and facility list come from one file, `config/district.json`. `npm run build` checks it first and stops on a broken file ([`DEPLOYING_A_DISTRICT.md`](./DEPLOYING_A_DISTRICT.md)) | `verify:district-config`; the build's `prebuild` step |
| Staff-screen translations (draft) | The referral and pre-arrival boards, ANM dashboard, patient record, teleconsult, facility resources, administration, audit and data screens have Hindi and Marathi interface text. **All 1,402 of those Hindi and Marathi strings are an unreviewed draft** (`STAFF_TEXT_REVIEW.status` is `DRAFT`). Clinical text, triage wording, vital-sign labels and drug names stay in English. The check proves every key exists in all three languages with the same placeholders, in Devanagari; it says nothing about whether a translation is right | `verify:i18n-keys` (prints the draft count) |
| Assistant | Phone, Aadhaar and ABHA numbers removed before a question leaves the device, and again on the server; rate limits; answers only NalamMesh and rural public health; a self-hosted model keeps questions in-house | `verify:chat-redaction`, `verify:chat-guard`, `verify:chat-scope`, `verify:chat-safety` |
| Accessibility floor | No axe-core WCAG 2.1 A/AA violation on 29 pages, signed in per role, and on the triage slip, Pre-Arrival Board, Audit screen and restore offer with real data; `<html lang>` follows the chosen language on every page in Hindi and Marathi, and the pages still in English only (policy pages, staff sign-in, staff home) are marked `lang="en"` | `check:a11y`, `check:production` (browser), `check:ui` |
| Dependencies | No known vulnerability in production npm dependencies or the Python services | `npm audit`, `pip-audit` |
| Wristbands | QR codes decode to the patient's id | `verify:qr` |

## 3. Before any real patient — what only the department or the team can do

Numbered in the order they block. None of these can be closed by changing code.

1. **Licence (the team).** [`LICENSE`](../LICENSE) reserves all rights: the
   department cannot lawfully deploy, host or modify the software today. The
   team must grant a written licence to the department, or release it under an
   open-source licence (the Government of India's policy on adopting open-source
   software prefers this for e-governance). A draft pilot licence for the team
   to amend and sign is in
   [`docs/pilot/LICENCE_GRANT_DRAFT.md`](./pilot/LICENCE_GRANT_DRAFT.md); it
   changes nothing until signed.
2. **Clinical validation of triage (department, with clinicians).** The
   on-device model is trained on a *synthetic* dataset, and the danger-sign
   thresholds come from IPHS and protocol documents but have not been reviewed
   by a clinical committee. The 42 test cases guard against regressions; they
   are not validation. Needed: a clinical review of every rule and threshold,
   then a study comparing the tool's triage with clinicians' on real
   presentations (with ethics committee approval), with sensitivity for RED
   cases as the primary measure. Until then, triage is a prompt a clinician
   confirms, and the slip says so. A draft protocol, with the danger-sign rules
   listed for the committee, is in
   [`docs/pilot/VALIDATION_PROTOCOL.md`](./pilot/VALIDATION_PROTOCOL.md); the
   app records the clinician's own triage and exports what the study needs.
3. **Regulatory status (department).** Software that ranks a patient's urgency
   may be a medical device under the Medical Devices Rules, 2017. Ask CDSCO
   for its classification of the triage engine, and for a licence if it is
   required, before triage output is used clinically. Record-keeping, referral
   and stock functions are not the question; triage is.
4. **Security audit (department).** An audit by a CERT-In-empanelled auditor —
   application and API testing of the app, relay, district service and Android
   build, and of the hosting — with findings fixed and re-tested before go-live.
5. **Hosting and data residency (department).** A State Data Centre or a
   MeitY-empanelled cloud, with TLS everywhere; PostgreSQL on encrypted storage
   with tested backups; the relay's store file on an encrypted, backed-up
   volume. The public demo sites (Vercel, Upstash) are for evaluation only.
6. **Data protection (department).** Under the Digital Personal Data Protection
   Act, 2023 and its Rules: decide the legal basis for processing patients'
   data (consent, or a legitimate use such as a State service or a medical
   emergency); give notice in the patient's language at registration; set a
   retention schedule; handle access, correction and erasure requests; name the
   officer responsible; and report incidents (CERT-In expects cyber incidents
   within 6 hours). The app shows citizens a privacy notice, keeps an access
   log, and records each patient's notice and the basis for processing at
   registration (`lib/consent/dataConsent.ts`). The department must still
   **confirm the legal basis and approve the notice text** — a draft written
   for its legal adviser and language cell — and decide how withdrawal of
   consent, access, correction and erasure requests are handled.
7. **ABDM (department).** ABHA verification works against the ABDM *sandbox*
   only, and FHIR R4 bundles are generated for download but not exchanged.
   Production needs ABDM integration certification (milestones M1–M3), the
   department's production credentials, and its facilities and professionals
   on the HFR and HPR registries.
8. **Accessibility certification (department).** Automated checks find roughly
   a third of WCAG failures. A manual audit with screen readers (NVDA,
   TalkBack) and keyboard-only use is still due, and STQC/GIGW certification
   for the public portal.
9. **Language (department).** Citizen-facing pages, OPD registration, the
   command centre, the queue, medicine, diagnostics and appointment screens and
   the navigation are in English, Hindi and Marathi. The staff screens — the
   referral and pre-arrival boards, the ANM dashboard, the patient record,
   teleconsult, facility resources, administration, audit and data screens —
   now carry Hindi and Marathi interface text, but **every one of those 1,402
   Hindi and Marathi strings is an unreviewed draft** written during
   development (`lib/i18n.staff.ts`, marked `DRAFT`; `npm run verify:i18n-keys`
   prints the count). The department's language cell, or Bhashini with review,
   must check them and record the reviewer and date in `STAFF_TEXT_REVIEW`
   before they are used with staff. Clinical instructions, danger-sign and
   triage wording, vital-sign labels and drug names are deliberately still
   English only; translating them needs a clinician's review as well.
   Unreviewed machine translation of clinical instructions is not acceptable.
10. **Devices (department).** Facility-owned Android devices under mobile device
    management: encryption, a screen lock, remote wipe, and controlled app
    updates. The app locks idle screens and blocks screenshots, but it cannot
    wipe a lost phone. On shared PCs, one OS account per person.
11. **The assistant (department).** Either a model the department hosts
    (`CHAT_BASE_URL`) or the offline answers only. If an external provider is
    used: a data-protection impact assessment, a spending cap on the account,
    and `CHAT_REQUIRE_SIGN_IN=true` if citizens are not meant to reach it.
12. **Operations (department).** A starting runbook — monitoring and what
    each `/health` reports, backups and the restore drill, upgrades and
    migrations, record-key and signing-key rotation, device management and the
    lost-device procedure, incidents, paper fallback, training — is in
    [`OPERATIONS_RUNBOOK.md`](./OPERATIONS_RUNBOOK.md). The department must name
    owners, set up the monitor and drill it. Schema migrations now exist
    (Alembic, `backend/migrations`): the district service upgrades its database
    on every start, so a backup before each release is the way back.
13. **A supervised pilot.** One chain (a Sub-Centre, its PHC, CHC and the
    District Hospital) for a fixed period, with outcomes measured, before any
    wider rollout. Proposal, gates, phases and ownership:
    [`docs/pilot/PILOT_PROPOSAL.md`](./pilot/PILOT_PROPOSAL.md); the request to
    a sponsor and the budget lines:
    [`docs/pilot/SPONSOR_AND_BUDGET_REQUEST.md`](./pilot/SPONSOR_AND_BUDGET_REQUEST.md).

## 4. Known limitations of the software

**What stays on one device**
- **A lost phone's unsent records are lost with it.** Records still waiting in
  its outbox never reached the district service.
- **Restore covers uploads, within a window.** A replacement phone restores its
  facility's patients, and the working records changed in the last 30 days
  (queue tokens, appointments, diagnostic orders) or 365 days (stock lines,
  maintenance tickets, the bed and equipment report). Anything older, and
  anything the device already holds, is not touched.
- **Still device-only:** the device's own audit trail (the district service
  keeps its own access log), and a citizen's booking until facility staff
  confirm or check it in (a citizen's session uploads nothing).
- **Duplicate-patient warnings** compare against the records on this device
  only, not the district's.
- **District totals** count patients, referrals, queue tokens, appointments and
  stock lines from what facilities uploaded; a facility that has not uploaded
  is absent, not zero. Diagnostic orders, tickets and bed reports are uploaded
  but not counted there, and the DHO dashboard's other panels are still
  computed on the DHO's device from what the relay delivers.

**Records and sync**
- **The district service keeps the newest whole record.** Devices and the
  relay merge patient records field by field; the district service does not:
  the copy with the latest `updated_at` wins (timestamps more than 10 minutes
  ahead of its clock are replaced with the arrival time).
- **A garbled record key is found late.** The production start-up check only
  confirms that `NALAMMESH_RECORD_KEY` is set. A key that is not a valid key
  lets the service start, and then `/health` and every record route answer
  503. Run `seal_records.py --check` after any key change
  ([`OPERATIONS_RUNBOOK.md`](./OPERATIONS_RUNBOOK.md) §4).
- **Migrations run on every start** with no switch to turn them off; a backup
  before each release is the only way back.

**Sign-in**
- **PINs.** A PIN hash copied off a device can be guessed offline: PBKDF2 slows
  this but a six-digit PIN space is small. The offline lockout counter lives on
  the device. PINs set under the old 4–6 digit rule stay valid until changed.
- **Lockout counts** on a facility relay (file or memory store) are kept in
  memory, so a relay restart ends a lockout early; accounts and referrals
  survive. On the hosted (Upstash) relay they persist.
- **Session tokens** last 12 hours by default (`NALAMMESH_TOKEN_TTL_MINUTES`,
  15 minutes to 24 hours). With `NALAMMESH_RELAY_URL` set, the district service
  refuses a revoked account within a minute; without it, only when the token
  expires.
- **A relay with no signing key still starts**, even in production mode:
  with sign-in disabled when `NODE_ENV=production`, otherwise signing with a
  developer secret it creates itself, which the district service will not
  accept. Monitor `signIn` and `tokens` on its `/health`
  ([`OPERATIONS_RUNBOOK.md`](./OPERATIONS_RUNBOOK.md) §1).
- **Migrations by hand.** The Alembic command line works on a database already
  under migrations; adopting a pre-migration database happens only when the
  service starts, and `alembic upgrade head --sql` does not work with the
  current migrations.

**On the device**
- **Data on the device** is protected by the phone's own encryption, the
  screen lock and MDM, and by the app's idle lock — not by encryption of its
  own. Someone with an unwiped phone and a valid PIN can sign in offline.

**Clinical**
- **Free-text danger signs** are matched by keyword lists in English, Hindi and
  Marathi, biased towards finding a sign; tick boxes are the reliable path.
  The limits for ages 5–17 and the adult danger signs come from published
  guidance and are not clinically validated.
- **Staff-screen Hindi and Marathi** are an unreviewed draft (section 3,
  item 9).

**Scope**
- **State-specific text.** Identity and facilities come from
  `config/district.json` ([`DEPLOYING_A_DISTRICT.md`](./DEPLOYING_A_DISTRICT.md)),
  but the installed app's name in `public/manifest.json`, one toast, the road
  speeds behind the travel metrics and the demonstration data still name or
  assume Maharashtra; the guide lists each file.
- **No audio or video teleconsultation** — by design, the teleconsult screen is a
  structured record beside an eSanjeevani call.
- **No ambulance dispatch** — 108 and 102 are called by phone; the app records
  the vehicle and the transit time.
- **APK builds skip the district-config check**: `scripts/build-apk.sh` calls
  `next build` directly, not `npm run build`.

## 5. Configuring a production deployment

On the department's servers, in this order. Every setting is documented in the
repository-root [`.env.example`](../.env.example) (app and relay) and
[`backend/.env.example`](../backend/.env.example) (district service).

1. **Keys.** Keep each in the department's secret store, not beside backups.
   - Token signing key pair: `npm run auth:keygen -- /etc/nalammesh/auth.pem`
     writes the private key (owner-only) and `auth.pem.pub`. The relay gets
     `NALAMMESH_AUTH_PRIVATE_KEY_FILE`; the district service gets only
     `NALAMMESH_AUTH_PUBLIC_KEY_FILE` (or the PEM inline in
     `NALAMMESH_AUTH_PUBLIC_KEY`). The simpler alternative is one shared
     `NALAMMESH_AUTH_SECRET` of 32+ random characters on both
     (`openssl rand -base64 36`), but then the district service could mint
     tokens too.
   - Record key: `cd backend && python3 scripts/seal_records.py --new-key`,
     set as `NALAMMESH_RECORD_KEY`. `NALAMMESH_RECORD_KEY_PREVIOUS` is used
     only during a rotation.
2. **District record service** (`backend/`): `pip install -r
   requirements-postgres.txt`; set `NALAMMESH_DEPLOYMENT_MODE=production`,
   `DATABASE_URL` (PostgreSQL), `NALAMMESH_RECORD_KEY`, the public key (or the
   shared secret), `NALAMMESH_RELAY_URL`, `CORS_ORIGINS` (the app's own
   origin), `API_DOCS=off`, and the assistant settings if any. In production
   mode it refuses to start until the record key, relay address, CORS origins,
   key or secret and PostgreSQL are set. On every start it migrates the
   database to the newest revision (Alembic, `backend/migrations`). Run
   `uvicorn app.main:app` behind a TLS reverse proxy.
3. **Mesh relay**: set `NALAMMESH_DEPLOYMENT_MODE=production`,
   `NALAMMESH_BOOTSTRAP_ADMIN_PIN` (6–8 digits, not a pattern; optionally
   `NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID`), the signing key
   (`NALAMMESH_AUTH_PRIVATE_KEY_FILE`, or `NALAMMESH_AUTH_SECRET`),
   `NALAMMESH_RELAY_STORE_FILE`, and TLS: `NALAMMESH_TLS_CERT_FILE` and
   `NALAMMESH_TLS_KEY_FILE`, or `NALAMMESH_PLAIN_HTTP=behind-tls-proxy` when a
   proxy on the same machine terminates TLS. If the app is served from another
   host, name it in `NALAMMESH_ALLOWED_ORIGINS`. Run `npm run server` as a
   service (it uses websockets). It refuses to start without the bootstrap PIN,
   a store file (or Upstash), or TLS, and with a signing key it cannot read.
   With **no** signing key it still starts (sign-in disabled, or signing with a
   self-made developer secret the district service refuses), so check step 7.
4. **The app**: `NEXT_PUBLIC_DEPLOYMENT_MODE=production`, with
   `NEXT_PUBLIC_MESH_URL`, `NEXT_PUBLIC_REPORTING_URL` and
   `NEXT_PUBLIC_CHAT_URL` set to the HTTPS addresses above; then `npm ci && npm
   run build` (which checks `config/district.json` first), and serve `out/`
   over HTTPS (the service worker needs it) with the headers in `vercel.json`.
5. **Android**: build with the same settings (`npm run cap:sync`), sign the APK
   with the department's key, and distribute it through device management.
6. **First accounts**: sign in with the bootstrap Staff ID
   (`NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID`; default `ADMIN-01`) and the bootstrap
   PIN; at `/admin` create named administrators, then each staff member with
   their own PIN. The bootstrap PIN is ignored once a Super Admin exists.
7. **Check it end to end**: the district service's `/health` shows
   `deployment_mode: production`, `records_encrypted: true`, the newest
   `schema_revision` and `database: postgresql`; the relay's `/health` shows
   `mode: production`, `store: file`, `signIn: enabled` and, with the key
   pair, `tokens: EdDSA key pair`. Then an ANM signs in on a device and
   registers and refers a test patient; the receiving MO sees the patient on
   the Pre-Arrival Board; the DHO sees both requests in the access log on the
   Audit screen. Remove the test patient afterwards.
8. **On each release**, CI must be green on the release commit: lint,
   typecheck, `npm run verify`, the build, `check:a11y`, `check:offline`,
   `check:production`, both dependency audits, and the separate `ui-sweep`
   job (`check:ui`). Then follow the upgrade
   order in [`OPERATIONS_RUNBOOK.md`](./OPERATIONS_RUNBOOK.md) §3: back up,
   district service first, then the relay, then the app.
