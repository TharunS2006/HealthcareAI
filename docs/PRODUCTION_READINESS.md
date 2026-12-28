# NalamMesh — production readiness and government handover

*Status as of 24 December 2026. Read this before NalamMesh is used for any real patient.*

## 1. Where it stands

**The software side is ready for a supervised pilot. It is not yet cleared for
use with real patients.** The code now enforces what a government deployment
needs from software: authenticated and audited access to records, a production
mode with no demonstration data, durable server state, offline operation
verified in a browser, and accessibility and dependency checks in CI. What
remains are approvals and operational arrangements that no code change can
supply: clinical validation of the triage engine, the
regulator's view of it, an empanelled security audit, government hosting,
ABDM certification, and a language-cell review of the draft Hindi and Marathi
staff-screen text. Section 3 lists each one, with who owns it.

**The next step is a supervised pilot on one referral chain, not a wider
rollout.** The proposal, the validation protocol that measures triage safety
and referral times, and a request to a department sponsor with the budget lines
are in [`docs/pilot/`](./pilot/).

## 2. What the software enforces now

Every row is checked automatically on every push (`.github/workflows/ci.yml`)
unless marked otherwise. `verify:postgres` needs a PostgreSQL database
(`TEST_POSTGRES_URL`); CI provides one, and on a machine without one it skips.

| Area | What holds | Checked by |
|---|---|---|
| The whole system | A production build, the relay on its store file and the district service, driven in a browser: the Super Admin creates staff; an ANM on a new device registers a RED patient and the referral goes up a tier, the record sealed on the phone; the receiving MO sees the patient on the pre-arrival board; the DHO's command centre takes its totals from the district service and lists the phones that checked in; the DHO sees the access log; a deactivated MO is refused by both servers and their PIN no longer opens their phone's records; a restarted relay keeps every account; a replacement phone restores a record only the district service held | `check:production` (browser) |
| Replacement phones | A phone that replaces a lost one restores its facility's records from the district service — patients only where it lacks them; the working records below also where its copy is older, never over a change of its own still waiting to upload — and the offer appears on the ANM dashboard and the OPD registration page | `verify:cloud-records`, `verify:facility-sync`, `verify:facility-records`, `verify:access-api`, `check:production` |
| Facility working records | Queue tokens, appointments, stock lines, laboratory orders, maintenance tickets and the bed and equipment report upload to the district service through the same outbox as patients, only from the facility's own staff or a district officer | `verify:facility-sync`, `verify:facility-records` |
| Records not yet sent | Every phone reports to the district service how many records it is holding back and since when — counts and times, never a record. The devices panel (command centre; beds and equipment for a facility's staff) puts a phone that has been quiet for 24 hours with records on it first, in red, while it may still be found; staff see a warning on their own phone once a record has waited 12 hours | `verify:facility-sync`, `verify:facility-records`, `check:production` |
| District totals | The command centre's figures are computed by the district service from every record the phones uploaded, not from what the officer's phone holds; the app's own rules give the same answer on the same records, field by field. A district officer's phone receives only patients the district acts on: ever RED, ever flagged high-risk, or ever referred | `verify:district-overview`, `verify:facility-records`, `verify:relay`, `check:production` |
| Sign-in | PIN checked by the relay. Five wrong tries lock the account for five minutes (unknown Staff IDs too); 20 wrong tries in a day lock it for the day; 40 wrong tries from one network address in five minutes stop that address. Signed session tokens last 12 hours by default (`NALAMMESH_TOKEN_TTL_MINUTES`, 15 minutes to 24 hours). A device holds PIN hashes of its own facility's staff only | `verify:relay`, `verify:relay-hardening`, `verify:permissions` |
| PIN policy | A new PIN is 6–8 digits and not one digit repeated, a run (123456, 987654) or a repeated block (121212); PINs set under the earlier 4–6 digit rule still sign in until changed. PINs are stored as PBKDF2-SHA256 hashes (600,000 iterations). Offline, five wrong PINs on a device lock it there for five minutes, each further wrong PIN doubles the wait up to a day, and only a correct PIN clears the count | `verify:session-lock`, `verify:relay-hardening` |
| Roles and scope | Six roles; every screen, action and server route checks the role and the posting — a PHC reads its own pre-arrival board, not the District Hospital's. A patient's record reaches only the devices of the registering facility, of facilities on the patient's referrals, and of district officers (those the district acts on, above), and only they may change it | `verify:permissions`, `verify:access-api`, `verify:referral-flow`, `verify:relay` |
| Staff and facility lists | A change made at `/admin` counts as saved only when the relay has taken it, and it then reaches every device. When the relay cannot be reached, or refuses, the form stays open and says so | `verify:directory-publish`, `verify:directory-socket`, `verify:facility-directory` |
| Record ownership on the district service | A facility may write only the patients filed under it and patients a stored referral connects it to; it may raise a referral only from itself, and update only referrals that name it; who a referral is from, to and about never changes. A facility's working records are written and read by that facility only. The DHO and Super Admin may write any. Refusals are 403 and appear in the access log | `verify:record-safety`, `verify:facility-records`, `verify:postgres` |
| Production mode | App and relay: no demo patients, accounts or pages; the first Super Admin from a bootstrap PIN, ignored once one exists; demonstration referrals refused; only a production build of the app may sign in. The relay does not start without a signing key and a separate recovery secret. District service: with `NALAMMESH_DEPLOYMENT_MODE=production` it will not start without a record key, the relay's address, named CORS origins, the relay's public key or a 32+ character secret, and PostgreSQL. Each can be waived only by name (`NALAMMESH_PRODUCTION_WAIVE`), and a public key that cannot be read cannot be waived | `verify:production-mode`, `verify:relay`, `verify:record-safety` |
| Relay transport | A production relay does not start on plain HTTP: it needs `NALAMMESH_TLS_CERT_FILE` and `NALAMMESH_TLS_KEY_FILE`, or `NALAMMESH_PLAIN_HTTP=behind-tls-proxy`. It answers browser pages only from its own host and the installed app unless other origins are named in `NALAMMESH_ALLOWED_ORIGINS`. Only a patient record of the right shape is stored as one; bed counts and tickets go to signed-in sockets only | `verify:relay-hardening` |
| Key-pair tokens | With `npm run auth:keygen`, the relay signs tokens with an Ed25519 private key and the district service holds only the public key, so it can check a token but not make one; it then refuses HS256 tokens even if the shared secret is also set. A key of the wrong kind stops the relay | `verify:relay-hardening` |
| Server state survives restarts | A production relay keeps staff accounts and referrals in transit in an atomically written, owner-only file, and refuses to start with them in memory | `verify:relay` (a real restart) |
| District record service | A relay-signed token on every record route; every request access-logged (refused ones too) and readable by the DHO on the Audit screen; revoked accounts refused within a minute when `NALAMMESH_RELAY_URL` is set; 2 MB body limit; record responses never cached; API docs can be turned off | `verify:backend-hardening`, `verify:cloud-records`, `verify:access-api` |
| Device clocks | The district service stores an `updated_at` more than 10 minutes ahead of its clock (`NALAMMESH_CLOCK_TOLERANCE_SECONDS`, default 600) as the time it arrived; the relay brings a patient record more than 5 minutes ahead back to its own clock. A phone with its date set ahead cannot win every later edit | `verify:record-safety`, `verify:facility-records`, `verify:relay-hardening` |
| Records at rest | With `NALAMMESH_RECORD_KEY`, a patient's name and record, a referral's reason, clinical summary and record, and every facility working record are sealed with Fernet before they reach the database. `seal_records.py` seals rows written before the key, and rotates keys: `NALAMMESH_RECORD_KEY_PREVIOUS` holds old keys for decrypting only, and a row edited during the run keeps the edit. Unreadable rows are listed, never half-rewritten | `verify:record-safety`, `verify:key-rotation` |
| Schema migrations | Alembic (`backend/migrations`, revisions 0001–0003). The service upgrades its database on every start; a database from before migrations is adopted, not rebuilt; one with only some of the tables is refused; the models and the migrations must agree | `verify:record-safety`, `verify:facility-records`, `verify:postgres` |
| PostgreSQL | The district service runs against a real PostgreSQL 16 | `verify:postgres` (CI service) |
| Offline | An installed app opens every ANM screen with the server stopped; uploads wait in a durable outbox, oldest first, and are never dropped; a change saved while its earlier version is uploading is not lost; every database version a phone may hold upgrades cleanly | `check:offline` (browser), `verify:service-worker`, `verify:outbox`, `verify:facility-sync`, `verify:db-upgrade` |
| Two edits to one record | Two copies of a patient record edited apart (on two devices, or on a device and the relay) keep both edits, field by field; a device told the relay's time stamps its changes on it. Patient and queue ids carry 64 random bits and referral ids 40, so devices that cannot reach each other do not collide | `verify:sync-merge`, `verify:qr` |
| Duplicate patients | Registration stops before saving a patient who looks like one already on this device (ABHA number, phone, name, age, sex, village) and asks the clerk whether it is the same person; the clerk can always answer "different person". The registration desk searches by name, phone, village and number | `verify:duplicates` |
| On the device | Patient records — patients, referrals, queue, appointments, diagnostics, notifications and the upload queue — are encrypted at rest (AES-256-GCM, each record bound to its store and id). The key exists in memory only: a staff PIN opens it (PBKDF2, 310,000 rounds), and copies are kept only for staff the device may keep a PIN hash for (its facility's); a recovery copy is sealed to the relay, which opens it only for the facility's staff or a district role. A page load or sign-out locks the records; the lock screen keeps 108 and 102 call buttons. Idle screens lock behind the PIN (15 minutes); on Android no screenshots or recent-apps thumbnail, and app data is excluded from cloud backup and device transfer; on iPhone and iPad a cover in the app switcher and screen recordings, and app data excluded from backups | `verify:vault`, `verify:session-lock`, `check:offline`, `check:production`; the native flags by inspection, and by hand on devices before each release (`docs/MOBILE.md`, Testing): the emulator and simulator runs in `.github/workflows/mobile.yml` do not check them |
| No invented figures | Every number on a screen comes from a record or says "not recorded" — vitals, stock, queue waits, follow-ups, scorecards | `verify:intake`, `verify:stock`, `verify:queue-tokens`, `verify:followup`, `verify:metrics` |
| Triage safety | Fixed danger-sign rules decide RED / YELLOW / GREEN, with no AI; all 42 test cases get their expected acuity. The result slip says it is decision support and the health worker or MO decides | `verify:triage` (42 cases) |
| Triage rules | Children aged 5–17 are judged on limits for their age, not an adult's. Adults with normal readings and a danger sign in the complaint (chest pain, signs of a stroke, heavy bleeding, a bite or poisoning, self-harm, a stiff neck with fever, difficulty in breathing) are not rated routine. A danger sign counts whether ticked or written in English, Hindi or Marathi, and a plain negation ("no bleeding") is ignored. A part of the complaint that is neither an everyday symptom nor a danger sign makes the patient at least YELLOW, and the slip quotes it. A reading not taken (SpO2, pulse, breathing rate, or blood pressure from age five) is never assumed normal: the patient is at least YELLOW and the slip names the missing reading | `verify:triage`, `verify:danger-signs`, `verify:intake` |
| Data notice and consent | Every new registration records the basis for processing — the patient's consent, a parent's or guardian's for a child under 18, or a medical emergency (care never waits; consent is completed later from the patient's record) — with the notice language (Marathi, Hindi, English), notice version, worker and time; it travels with the record to the district service | `verify:consent`, `check:production` (browser) |
| Measuring the triage | The examining worker or MO records their own acuity beside the tool's on the triage slip (a more urgent rating raises priority, a less urgent one never lowers it); the DHO's Data verification page shows under-triage, over-triage, RED caught and median referral times — from every record the district service holds, merged with the device's own — and exports a de-identified CSV for the pilot | `verify:pilot-metrics`, `verify:store-api`, `check:production` (browser) |
| Referral with no network | The referral slip carries the referral in a QR code; the receiving facility opens and answers it with neither side connected, and the two copies join later. Until the referral has gone, the sender's screen says it is not sent and gives the number to phone | `verify:referral-slip`; by hand in a browser with a simulated camera |
| Unanswered emergencies | The relay escalates an Emergency not acknowledged in 10 minutes whether or not any app is open, and texts the District Health Officer where a message service is set (`server/relay/alerts.ts`); the text does not name the patient | `verify:escalation` |
| Edits reach every device | A record changed after registration (consent, a clinician's triage, a follow-up visit) reaches every device that holds it; an older copy from an offline phone never replaces a newer one | `verify:relay`, `verify:consent`, `check:production` |
| Referrals without the hospital's app | A hospital answers from the slip's QR code with no account; the sending centre records what it was told. Whoever holds the slip can answer, so a reply is marked as given from the slip, never changes the hospital's own entries, and the relay gives its holder no name, phone number or address of the patient. A reply that comes before the referral waits at the relay, up to 14 days | `verify:referral-outcome` |
| Only the screens in use | `"scope"` in `config/district.json`: referrals only (default) or the full app | `verify:scope`, `check:a11y`, `check:ui` on both |
| District configuration | The department, state, district, programme, nodal officer, address and facility list come from one file, `config/district.json`. `npm run build` and the Android and iOS builds check it first and stop on a broken file; a district with its own facilities builds and starts ([`DEPLOYING_A_DISTRICT.md`](./DEPLOYING_A_DISTRICT.md)) | `verify:district-config`, `verify:other-district`; the build's `prebuild` step |
| Hindi and Marathi (draft) | Every screen is in English, Hindi and Marathi, each sentence written once with its three languages side by side; the policy pages, except the copyright policy, are in English only. **All of the Hindi and Marathi is an unreviewed draft** (`lib/translationReview.ts`), and staff who read the app in either are told so on every screen, and again beside the danger signs, until a review is recorded there. The check proves that no text lacks a language and that each language carries the same names and numbers; it says nothing about whether a translation is right | `verify:translations` (prints how many texts there are), `verify:draft-notice`, `check:ui` |
| Assistant | Phone, Aadhaar and ABHA numbers removed before a question leaves the device, and again on the server; rate limits; answers only NalamMesh and rural public health; a self-hosted model keeps questions in-house | `verify:chat-redaction`, `verify:chat-guard`, `verify:chat-scope`, `verify:chat-safety` |
| Accessibility floor | No axe-core WCAG 2.1 A/AA violation on 42 pages and tabs, signed in per role, on the records lock screen, and on the triage slip, pre-arrival board, command centre, audit trail and restore offer with real data; `<html lang>` follows the chosen language, and the policy pages that are in English only are marked `lang="en"` | `check:a11y`, `check:production` (browser), `check:ui` |
| Dependencies | No known vulnerability in production npm dependencies or the Python services | `npm audit`, `pip-audit` |
| Wristbands | QR codes decode to the patient's id | `verify:qr` |

## 3. Before any real patient — what only the department or the team can do

Numbered in the order they block. None of these can be closed by changing code.

1. **Licence (the team): done.** The software is released under the
   [Apache License 2.0](../LICENSE), so the department may deploy, host and
   modify it without a separate licence. The licence is not an approval: it
   gives no warranty, and everything below is still required. It does not cover
   the NalamMesh name and logo, or the third-party material listed in
   [`NOTICE`](../NOTICE). The earlier
   [draft pilot licence](./pilot/LICENCE_GRANT_DRAFT.md) is superseded.
2. **Clinical validation of triage (department, with clinicians).** The
   danger-sign thresholds come from IPHS and protocol documents but have not
   been reviewed by a clinical committee. The 42 test cases guard against regressions; they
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
9. **Language (department).** Every screen is in English, Hindi and Marathi,
   but the Hindi and Marathi were machine-written and nobody has reviewed
   them, so the app tells staff who read it in either language that the text
   is a draft. Have the department's language cell read every screen, and a
   clinician the clinical terms and the danger signs, before real use; then
   record the reviewer and the date in `lib/translationReview.ts`, which takes
   the notice off. `npm run verify:translations` prints how many texts there
   are. Unreviewed machine translation of clinical instructions is not
   acceptable.
10. **Devices (department).** Facility-owned Android, iPhone or iPad devices
    under mobile device management: encryption, a screen lock, remote wipe, and
    controlled app updates ([`MOBILE.md`](./MOBILE.md)). The app encrypts its
    patient records, locks idle screens and blocks screenshots, but it cannot
    wipe a lost phone, and a short PIN is the only thing between someone
    holding a copy of the device's storage and its records (section 4). On
    shared PCs, one OS account per person, and staff sign out when they leave.
    Decide whether district officers need every patient's record on their
    devices; by default they get only those the district acts on
    (`NALAMMESH_DISTRICT_DEVICE_RECORDS`).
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
- **A lost phone's unsent records are still lost with it.** A replacement
  phone restores everything its facility's phones uploaded, but a record still
  waiting in the lost phone's outbox never reached anyone. What the software
  now does is make that visible early: each phone reports how much it is
  holding back, so a phone that goes quiet with records on it is flagged while
  it may still be found, and staff are warned when records have waited 12
  hours. Handing records from phone to phone without any network is not built;
  build it only if the pilot shows long stretches with no signal at all.
- **Restore covers uploads, within a window.** A replacement phone restores its
  facility's patients, and the working records changed in the last 30 days
  (queue tokens, appointments, laboratory orders) or 365 days (stock lines,
  maintenance tickets, the bed and equipment report). Anything older is not
  restored.
- **Still device-only:** the device's own audit trail (the district service
  keeps its own access log), and a citizen's booking until facility staff
  confirm or check it in (a citizen's session uploads nothing).
- **Duplicate-patient warnings** compare against the records on this device
  only, not the district's.

**Records and sync**
- **District totals need the district service.** When it cannot be reached
  the command centre keeps its last answer, saying how old it is, or counts
  the records on the officer's own phone and says those may be low. A facility
  that has not uploaded is absent, not zero. The travel-burden panel and the
  facility scorecards are still computed on the device. A district officer's
  phone that already holds every patient (from before this change) keeps them
  until its app data is cleared once.
- **The district service keeps the newest whole record.** Devices and the
  relay merge patient records field by field; the district service does not:
  the copy with the latest `updated_at` wins (timestamps more than 10 minutes
  ahead of its clock are replaced with the arrival time).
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
- **Migrations by hand.** The Alembic command line works on a database already
  under migrations; adopting a pre-migration database happens only when the
  service starts.

**Clinical**
- **Free-text danger signs** are matched by keyword lists in English, Hindi and
  Marathi, biased towards finding a sign; tick boxes are the reliable path.
  Words the lists do not know make the patient Yellow, never Green. The Hindi
  and Marathi phrases have not been reviewed by a clinician who speaks them.
  The limits for ages 5–17 and the adult danger signs come from published
  guidance and are not clinically validated.
- **The Hindi and Marathi** are an unreviewed draft (section 3, item 9).

**Scope**
- **State-specific content.** Identity and facilities come from
  `config/district.json`, but the notices and official documents on the home
  page, its map, the road speeds behind the travel figures and the
  demonstration data are Maharashtra's or Sangamner's.
  [`DEPLOYING_A_DISTRICT.md`](./DEPLOYING_A_DISTRICT.md) lists each file.
- **No audio or video teleconsultation** — by design, the teleconsult screen is a
  structured record beside an eSanjeevani call.
- **The text to the District Health Officer needs a message service.** None
  comes with the app: the department supplies the account, the numbers and, in
  India, the registration of the sender and the wording (TRAI, DLT).
- **On a hosted relay with no device open anywhere** the escalation waits for a
  schedule. On Vercel's free plan that runs every 15 minutes and may start up to
  15 minutes late; on a paid plan it can run every minute, and a relay on a
  server checks every 30 seconds. While any device is open it is on time.
- **A referral slip names the patient,** in print and in its QR code, like the
  paper slip it replaces.
- **No ambulance dispatch** — 108 and 102 are called by phone; the app records
  the vehicle and the transit time.

**On the device**
- **On-device encryption has limits.** The key is protected by the staff
  PIN, not by the Android Keystore or a hardware module: someone with a copy
  of the phone's or browser's storage can try every PIN offline (six to eight
  digits, or four to six where an older PIN has not been changed; 310,000
  PBKDF2 rounds slow each guess, they do not stop it). The phone's
  own encryption and device management remain the first line. While the
  records are open the key is in the page's memory. The staff directory (with
  its PIN hashes, as before), facilities, stock and the audit log (ids and
  statuses; of a referral note only its length) are not encrypted. A page
  served over plain HTTP from another machine, or an old browser, cannot
  encrypt at all: that device stores records as before and says so on the
  devices panel. The relay's recovery key is derived from
  `NALAMMESH_VAULT_ESCROW_SECRET`, which a production relay requires. To
  rotate it, move the old value to `NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS`
  (comma-separated, so no secret may contain a comma): the relay still opens
  copies sealed to the old key, and each phone re-seals its copy to the new
  one the next time its records are open with signal. Until then the devices
  panel still counts that phone as having a recovery copy, which opens only
  while the old value stays listed. A production relay does not open a copy
  sealed to the sign-in secret's key unless that secret is listed there too. A
  relay reached over plain HTTP (a clinic LAN) sends a recovered key back
  unencrypted, as it already does the sign-in token; a production Android
  build that reaches its relay that way must pin the relay's key, and the
  build refuses otherwise.
- **An emergency on a page nobody has touched is heard late.** Browsers allow
  sound only once a page has been tapped or typed in. An emergency that
  reaches a phone whose page was just reloaded and is still locked shows on the
  lock screen at once but sounds only at the first touch. A system
  notification would sound sooner; the app does not send one.
- **The evaluation build is for evaluation only.** It keeps every device's
  records key under a public demonstration secret as well, so a production
  relay signs in only an app that says it is a production build. Deploy only
  a production build (`npm run build` with
  `NEXT_PUBLIC_DEPLOYMENT_MODE=production`) for real staff, and serve it at an
  address the evaluation build never used. On a device where it did, the
  production build opens none of its records, removes the accounts it left and
  offers to start the device over (the relay checks the PIN first), but the
  evaluation build's audit entries and any facility-list edits stay until the
  browser's data for the site is cleared.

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
   origin), `API_DOCS=off`, and the assistant settings if any; optionally
   `NALAMMESH_DEVICE_QUIET_HOURS` (default 24: when a phone that stopped
   checking in is flagged). In production mode it refuses to start until the
   record key, relay address, CORS origins, key or secret and PostgreSQL are
   set. On every start it migrates the database to the newest revision
   (Alembic, `backend/migrations`). Run `uvicorn app.main:app` behind a TLS
   reverse proxy.
3. **Mesh relay**: set `NALAMMESH_DEPLOYMENT_MODE=production`,
   `NALAMMESH_BOOTSTRAP_ADMIN_PIN` (6–8 digits, not a pattern; optionally
   `NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID`), the signing key
   (`NALAMMESH_AUTH_PRIVATE_KEY_FILE`, or `NALAMMESH_AUTH_SECRET`),
   `NALAMMESH_VAULT_ESCROW_SECRET`, `NALAMMESH_RELAY_STORE_FILE`, and TLS:
   `NALAMMESH_TLS_CERT_FILE` and `NALAMMESH_TLS_KEY_FILE`, or
   `NALAMMESH_PLAIN_HTTP=behind-tls-proxy` when a proxy on the same machine
   terminates TLS. If the app is served from another host, name it in
   `NALAMMESH_ALLOWED_ORIGINS`. Run `npm run server` as a service (it uses
   websockets). It refuses to start if any of these is missing, or with a
   signing key it cannot read.
   The recovery secret (`NALAMMESH_VAULT_ESCROW_SECRET`) is a second secret of
   32+ characters that is not the token secret: the phones' recovery copies
   of their keys are sealed to the key pair derived from it. When you rotate
   it, put the old value in `NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS` and keep
   it as long as any phone may need recovering. At start the relay prints its
   recovery public key; that goes into the app's build in step 4.
   `NALAMMESH_DISTRICT_DEVICE_RECORDS=all` sends district officers' phones
   every patient, as before; leave it unset for only the patients the district
   acts on.
4. **The app**, published together with the relay of the same version (an older
   relay refuses what a newer app sends about a patient's outcome):
   `NEXT_PUBLIC_DEPLOYMENT_MODE=production`, `NEXT_PUBLIC_REPLY_URL` set to the
   app's own HTTPS address (what a hospital's phone opens from a slip), with
   `NEXT_PUBLIC_MESH_URL`, `NEXT_PUBLIC_REPORTING_URL` and
   `NEXT_PUBLIC_CHAT_URL` set to the HTTPS addresses above, and
   `NEXT_PUBLIC_VAULT_ESCROW_KEY` set to the recovery key the relay printed
   (the `publicKey` it serves at `/api/vault/escrow-key`), so a device seals
   its recovery copy only to the department's relay. A production app build
   whose relay address is plain HTTP and not this machine refuses to build
   without it. Then `npm ci && npm run build` (which checks
   `config/district.json` first), and serve `out/` over HTTPS (the service
   worker and the encryption both need it) with the headers in `vercel.json`.
5. **Android and iOS apps**: build with the same settings (`npm run
   apk:release`, `npm run ios:archive`), sign with the department's Android key
   and Apple Developer team, add the apps' origins to the district service's
   `CORS_ORIGINS`, and distribute them through device management or the stores
   ([`MOBILE.md`](./MOBILE.md)).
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
   the pre-arrival board; the DHO sees both requests in the access log on the
   audit trail. Remove the test patient afterwards.
8. **On each release**, CI must be green on the release commit: lint,
   typecheck, `npm run verify`, the build, `check:a11y`, `check:offline`,
   `check:app-shell`, `check:production`, both dependency audits, the separate
   `ui-sweep` job (`check:ui`), and both apps on their emulators and simulators
   (`.github/workflows/mobile.yml`). Then follow the upgrade order in
   [`OPERATIONS_RUNBOOK.md`](./OPERATIONS_RUNBOOK.md) §3: back up, district
   service first, then the relay, then the app.
