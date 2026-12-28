# NalamMesh (नलममेश)

NalamMesh follows a referred patient until someone knows what became of them. A Sub-Centre writes the referral once, with or without a network. The patient carries a printed slip. The hospital can answer by scanning the slip with any phone that has internet, with no app and no account. If nobody answers, the health worker and the district see it.

**No health worker has used it yet.** Whether it helps in practice is not known, and the next step is to ask them, not to add more to it.

It opens as this small app. OPD registration, queue, appointments, stock, laboratory and the rest are still here, behind one setting ([Which screens a district uses](#which-screens-a-district-uses)). The original proposal is in [`SIH_PROJECT_CONTEXT.md`](./SIH_PROJECT_CONTEXT.md), with notes where the software differs.

## Safety notice

**NalamMesh is not a certified medical device. It must not be used for real patient care without the approvals listed in [`docs/PRODUCTION_READINESS.md`](./docs/PRODUCTION_READINESS.md).** Its triage is decision support that has not been clinically validated, and a clinician decides.

This is a safety notice. It is not a condition of the [licence](#licence) and adds nothing to it.

## Live demo

| | |
|---|---|
| **App** | https://healthcare-ai-beryl.vercel.app |
| **Overview** | https://nalammesh-landing.vercel.app |
| **Demo video** | https://youtu.be/K2yBPrX-flQ |

This is an evaluation build: every patient, referral and staff member is fictional. Staff sign in from **Staff login** with any demo account; that page shows the PIN. To watch a referral travel between two facilities, sign in as the District Health Officer and open **Two-user demonstration**; on two devices, sign in as an ANM on one and the receiving Medical Officer on the other.

The district record service holds identified patient records, so it runs only on a facility or district network and is not hosted; the pre-arrival board and the data verification page say so when it is out of reach.

> **Before any real patient:** read [`docs/PRODUCTION_READINESS.md`](./docs/PRODUCTION_READINESS.md) — what the software already enforces, how to configure a production deployment, and the approvals (clinical validation, CDSCO, CERT-In audit, hosting, ABDM) that only the department and the team can obtain.
>
> Everything changed to get here — safety, privacy, reliability, tests — is listed, with the commit for each item, in [`docs/CHANGES.md`](./docs/CHANGES.md).
>
> **The next step is a supervised pilot on one referral chain**, not a district-wide rollout: the proposal, the validation protocol and the request to a department sponsor with the budget lines are in [`docs/pilot/`](./docs/pilot/).

## Stack

- **Next.js 15** (App Router, static export) + React 19 + TypeScript
- **Triage** — the IPHS danger-sign rules decide RED / YELLOW / GREEN (`lib/triage/rules.ts`), from the vitals, danger signs ticked on the form, and danger signs reported in the complaint in English, Hindi or Marathi, with plain negations ("no bleeding", "रक्तस्त्राव नाही") ignored (`lib/triage/dangerSigns.ts`). Children are judged against limits for their age (IMNCI fast breathing, age pulse and blood-pressure ranges). There is no AI in triage: a small neural network that used to run beside the rules was trained on made-up data and never changed a result, so it was removed. No confidence percentage is shown — a rule is not a probability.
- **IndexedDB** (`idb`) — offline-first patient/queue/referral/inventory storage (`lib/db.ts`)
- **Zustand** — app state (`stores/`)
- **Socket.io** — optional real-time mesh relay between facilities (`server/mesh-server.ts`, `lib/socket.ts`); signs staff in and holds the staff directory; the app runs fully standalone without it
- **FastAPI** district record service (`backend/`) — the pre-arrival hand-off, the data verification page and the access log; SQLite on one machine, PostgreSQL in production ([`backend/README.md`](./backend/README.md))
- **Service worker** (`public/sw.js`) — pre-caches every screen and the build's own files, so an installed app opens with no network
- **Capacitor 8** — the Android and iOS apps, for phones and tablets, from the same static build ([`docs/MOBILE.md`](./docs/MOBILE.md))

## Getting started

```bash
npm install
npm run dev:full     # app on :3000 + mesh relay on :3001
```

`dev:full` starts both the Next.js app and the Socket.io mesh relay so the
continuum-of-care sync (SC→PHC→CHC→DH) is live on a single machine without a second
terminal. The foot of the staff menu says **Online**.

For the app alone (no relay):

```bash
npm run dev          # http://localhost:3000
```

`npm run dev` always uses port 3000. If the app is already running it stops with
"address already in use" rather than starting a second copy on :3001 or :3002 —
two copies share the `.next` folder, overwrite each other's build and break with
"Cannot read properties of undefined (reading 'call')". Reload the tab you have,
or stop the old server (Ctrl-C in its terminal) before starting another.

The app works with no backend running — the foot of the staff menu then says
**Offline**, and all data is stored locally in IndexedDB.

### Optional: mesh relay server on its own

```bash
npm run server        # starts server/mesh-server.ts on :3001
```

> `dev:full` backgrounds the relay with `&`; stopping `next dev` (Ctrl-C) may leave the
> relay running — `npm run server` shares its port, or `pkill -f mesh-server` to stop it.

### Optional: cloud assistant (self-hosted model, Groq, Grok or Claude)

The in-app assistant has two layers with a scope gate between them.

**Layer 1 runs entirely offline** in the browser and answers from the app's own
data — triage thresholds, referral routing, facility services and equipment,
entitlements, clinic days, where a screen lives. It needs no key, no network,
and cannot hallucinate.

**The scope gate** (`lib/chat/scopeGuard.ts`) then decides whether the question
is one this assistant answers at all. It covers exactly two subjects: NalamMesh
itself, and rural public healthcare in India. Anything else — trivia, sport,
entertainment, creative writing, homework, financial or personal advice — is
declined on the device, with a reply naming what it does cover. The check runs
before any request is made, so a declined question is never a network call and
never reads as "the cloud is down", which is a different thing.

**Layer 2** is a cloud model, used only when Layer 1 finds no confident match,
the question is in scope, *and* the device is online. It is what answers open
questions — "what problem does this solve?", "how does a record reach the
hospital before the patient?" — because it is sent a brief describing the
platform alongside the clinical data.

The same boundary is written into the backend's system prompt, so a request
that reaches `/api/v1/chat` without passing through the app's own gate is
refused there too. `npm run verify:chat-scope` asserts the device-side rule
(including that everything Layer 1 answers offline also passes the gate, so no
question is stranded between the two); `npm run verify:chat-provider` asserts
the prompt still carries the rule.

Configure one provider in `backend/.env` (git-ignored, read at startup) and it
turns on. Nothing else changes:

```bash
cp backend/.env.example backend/.env
# then set ONE of these in it:
CHAT_BASE_URL=http://10.20.0.5:8000/v1   # a model the department hosts (vLLM, Ollama, TGI)
CHAT_MODEL=meta-llama/Llama-3.3-70B-Instruct
GROQ_API_KEY=gsk_...        # Groq   — api.groq.com
XAI_API_KEY=xai-...         # Grok   — xAI, api.x.ai
ANTHROPIC_API_KEY=sk-ant-.. # Claude — Anthropic
```

**A government deployment should use the self-hosted option**: questions then
never leave the department's own infrastructure, and `/health` reports
`chat_hosting: self-hosted`. Groq, Grok and Claude are third-party services
outside India's government cloud; whether the department's data-protection rules
allow them is its decision. Whichever is used:

- Phone, Aadhaar and ABHA numbers and email addresses are removed from a
  question on the device before it is sent, and again by the service
  (`npm run verify:chat-redaction`, `npm run verify:chat-guard`); the chat
  window tells the worker when something was removed.
- Callers are rate-limited per minute and per day, with a daily ceiling for the
  whole service (`CHAT_RATE_*`); `CHAT_REQUIRE_SIGN_IN=true` limits the cloud
  layer to signed-in staff. Also set a spending cap on the provider account.
- A signed-in caller's role comes from their session token, not the request.

> **Groq and Grok are different services.** Groq (api.groq.com) serves
> open-weight models and issues `gsk_...` keys; Grok is xAI's own model at
> api.x.ai with `xai-...` keys. The names are one letter apart, so the backend
> checks the prefix and routes a key found in the wrong variable to the service
> that can actually accept it, rather than failing with "Incorrect API key".

With several set, a self-hosted model answers first, then Groq;
`CHAT_PROVIDER=self-hosted|groq|grok|anthropic` pins one. With none set, `/api/v1/chat` returns 503 and the app falls back to its
offline answers — every clinical question still works.

Check which provider is live without sending a message:

```bash
curl -s localhost:8000/health
# → "chat_provider": "groq", "chat_model": "openai/gpt-oss-120b", "chat_hosting": "external"
```

All options are documented in [`backend/.env.example`](./backend/.env.example).
Never commit a real key — `backend/.env` is git-ignored for this reason.

### Showing the data: the data verification page (`/data`)

`/data` puts the device database and the district cloud database side by side
on one screen, because "it works offline and syncs when there is signal" is a
claim worth checking rather than believing.

- **Records on this device**: every IndexedDB object store, with row counts and
  the rows themselves, expandable to raw JSON. The list is read from
  `db.objectStoreNames`, so a store added later cannot quietly go missing from
  a screen whose whole job is completeness. What still waits to be sent is the
  row **Pending upload**.
- **Records at the district service**: everything the district service is holding, from
  `GET /api/v1/store` — patient records and care referrals, newest arrival
  first, each showing the device's own payload beside the columns the service
  indexes on, so nothing was reshaped in transit.
- **Patients also on this device**, under the service's records: computed from ids
  actually present on both sides, not from two totals that happen to match.
- **On the second tab, Pilot study**: the supervised pilot's measures (`lib/pilot/metrics.ts`) — how
  often the tool's triage was less urgent than the examining clinician's
  (under-triage), more urgent (over-triage), how many of the clinician's RED
  patients it also rated RED, and median minutes from referral to
  acknowledgement and to arrival, with a de-identified CSV for the study team
  (`docs/pilot/VALIDATION_PROTOCOL.md`).

**Checking synchronisation**, on the page, lists three steps for following one
record: turn the network off and register a patient, turn it back on, and open
the patient on each side. A fourth is worth doing in front of a judge: stop the
backend. The device's list is unchanged and the app keeps working, and the
district service's part says the service is not available rather than showing an
empty store, since "no records" and "no answer" are opposite claims about the
same screen.

`/api/v1/store` returns identified patient records, so it admits only the
District Health Officer and the Super Admin (a relay-signed session token is
required on every record route), and each call is written to the service's
access log — which the DHO reads on the audit trail, beneath the device's own
trail. The service still belongs on a facility or district network, behind TLS.

### Which screens a district uses

`"scope"` in [`config/district.json`](./config/district.json) decides:

| `scope` | Screens |
|---|---|
| `REFERRALS` (default) | Referrals and their slips, what became of each patient, the registers, the pre-arrival board, the district command centre, facilities, emergency numbers |
| `FULL` | The above, and OPD registration and queue, appointments, follow-up visits, teleconsultation, beds and equipment, medicine stock, laboratory, the assistant |

The small app is the default because health workers already enter the same
patients in government apps. Choose `FULL` only where nothing else keeps those
records. `NEXT_PUBLIC_APP_SCOPE` sets it for one build. A screen that is not in
use is in no menu, and its address says so. Code: `lib/config/scope.ts`.

### Evaluation and production builds

The same code builds two ways. **Evaluation** is the default: every device opens
with fictional records for the district in `config/district.json` (Ahilyanagar, taluka Sangamner) — patients, referrals, stock, bed reports and
one demo account per role on the public PIN **2468** — so every feature can be
tried at once, and a banner on every page says the data is fictional. A
**production** build seeds only the facility list and has no demo accounts.

| Setting | Where | Meaning |
|---|---|---|
| `NEXT_PUBLIC_DEPLOYMENT_MODE=production` | app build | no demonstration data, pages or accounts; Staff ID sign-in |
| `NALAMMESH_DEPLOYMENT_MODE=production` | relay | no demo accounts sign in; demonstration referrals refused; no reset |
| `NALAMMESH_BOOTSTRAP_ADMIN_PIN` | production relay | 6–8 digits, not a pattern such as 123456: the first Super Admin, created only while none exists — required. Set `NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID` to give it your own Staff ID instead of the default `ADMIN-01` |
| `NALAMMESH_BOOTSTRAP_ADMIN_NAME` | production relay | optional name for that account |
| `NALAMMESH_AUTH_PRIVATE_KEY_FILE` / `NALAMMESH_AUTH_PUBLIC_KEY_FILE` | relay / district service | preferred: an Ed25519 key pair from `npm run auth:keygen`; the relay signs session tokens, the district service only verifies them |
| `NALAMMESH_AUTH_SECRET` | relay and district service | the alternative to the key pair: 32+ random characters, the same value in both |
| `NALAMMESH_TLS_CERT_FILE`, `NALAMMESH_TLS_KEY_FILE` or `NALAMMESH_PLAIN_HTTP=behind-tls-proxy` | production relay | a production relay does not start on plain HTTP unasked |
| `NALAMMESH_ALLOWED_ORIGINS` | relay | browser origins allowed besides the relay's own host and the installed app (production default) |
| `NALAMMESH_RECORD_KEY` | district service | encrypts identified records at rest (`backend/scripts/seal_records.py --new-key`); `NALAMMESH_RECORD_KEY_PREVIOUS` only during a key rotation |
| `NALAMMESH_RELAY_STORE_FILE` | production relay on a server | where the staff directory and referrals in transit are kept (atomic, owner-only JSON); a production relay will not start with state in memory — required unless Upstash is set |
| `NALAMMESH_DHO_ALERT_PHONES`, with `TWILIO_*` or `NALAMMESH_ALERT_WEBHOOK_URL` | relay | texts the District Health Officer about an Emergency unanswered for 10 minutes (`server/relay/alerts.ts`); unset, the alert is in the app only |
| `NALAMMESH_RELAY_URL` | district service | the relay's address, so a deactivated or moved account is refused at once rather than when its token expires |
| `DATABASE_URL` | district service | PostgreSQL in production (`backend/requirements-postgres.txt`); migrated with Alembic on every start |
| `NEXT_PUBLIC_SESSION_IDLE_MINUTES` | app build | minutes before an idle signed-in screen locks and asks for the PIN (default 15) |
| `NEXT_PUBLIC_APP_SCOPE` | app build | `REFERRALS` or `FULL`, for one build; unset, `"scope"` in `config/district.json` decides |
| `NEXT_PUBLIC_REPLY_URL` | app build | the HTTPS address of the app that a hospital's phone opens from the slip's QR code. Needed for the Android and iOS apps, whose own address no other phone can open; on the web it is the page's own address |
| `NEXT_PUBLIC_MESH_URL`, `NEXT_PUBLIC_REPORTING_URL`, `NEXT_PUBLIC_CHAT_URL` | app build | relay, district service and assistant; also what the Content Security Policy allows the app to connect to |

Setting up production: start the relay with the `NALAMMESH_*` settings above
(mode, bootstrap PIN, signing key or secret, store file, TLS), sign in on the relay's network with
the bootstrap Staff ID (`NALAMMESH_BOOTSTRAP_ADMIN_STAFF_ID`, default `ADMIN-01`) and the bootstrap PIN, and create each staff member at
`/admin` with their own PIN. They sign in the first time with their Staff ID
while connected; after that the device knows them and they can sign in offline.
The full sequence, including the district service, is in
[`docs/PRODUCTION_READINESS.md`](./docs/PRODUCTION_READINESS.md). Running it —
health checks, backups, upgrades and migrations, key rotation, lost devices —
is in [`docs/OPERATIONS_RUNBOOK.md`](./docs/OPERATIONS_RUNBOOK.md); serving
another district (one file, `config/district.json`, checked by `npm run build`)
is in [`docs/DEPLOYING_A_DISTRICT.md`](./docs/DEPLOYING_A_DISTRICT.md).

### Staff sign-in

Staff sign in with a role, a posting, their name (or, on a device that does not
know them yet, their Staff ID) and a **PIN** (a new PIN is 6–8 digits and not a
pattern such as 123456). The mesh relay checks the PIN (five wrong tries lock the
account for five minutes, twenty in a day lock it for the day; unknown Staff IDs
are locked the same way) and returns a signed session token; the relay and the district service
accept only that token, and a referral event is only accepted from the user it
names. With no relay reachable, the PIN is checked on the device and work stays
there until the user re-enters their PIN while connected. A device holds the PIN
hashes of its own facility's staff only — never another facility's, a district
officer's or the Super Admin's. Patient records travel the same way: the relay
sends a record to the devices of the facility that registered the patient, of any
facility one of their referrals came from or went to, and of the district
officers — not to every device in the district — and only those may change it.

A signed-in screen left untouched for 15 minutes (`NEXT_PUBLIC_SESSION_IDLE_MINUTES`)
locks behind a PIN prompt; the work underneath is kept, and five wrong PINs sign
the user out. The OPD token TV display pauses the clock while it is shown.

### Hosting the relay (cross-device referrals on the live site)

```bash
bash scripts/build-relay-deploy.sh          # bundles server/relay/vercel.ts into ~/nalammesh-relay-deploy
cd ~/nalammesh-relay-deploy && npx vercel@latest deploy --prod
```

The project needs `NALAMMESH_AUTH_SECRET` and Upstash for Redis (Vercel Marketplace,
`upstash/upstash-kv`, created in `bom1` Mumbai; the relay function runs in `bom1`
too, so records are processed and stored in India). Missing either, every request
is a 503 naming what is missing — never a relay that keeps referrals in memory and
loses them. Rebuild the frontend with `NEXT_PUBLIC_MESH_URL=<relay URL>` and
`NEXT_PUBLIC_MESH_TRANSPORT=http`; devices then poll it every 10 seconds.

### Security

- Content Security Policy built from the three endpoint settings (scripts from
  the app only, no `eval`, connections only to the configured services), shipped
  in the page so it also covers a facility's own web server and the APK;
  `vercel.json` adds frame, MIME, referrer and permission headers (microphone
  and camera only).
- Fonts are bundled and images load only from the app's own origin (`img-src`),
  so no third-party CDN or tile server sees a citizen's page views.
- Every record route on the district service needs a relay-signed session
  token, scoped by role and posting; every request is access-logged; revoked
  accounts are refused at once (`NALAMMESH_RELAY_URL`); bodies over 2 MB are
  refused; record responses are never cached ([`backend/README.md`](./backend/README.md)).
- Patient records on a device are encrypted at rest (`lib/security/vault.ts`):
  AES-256-GCM, each record bound to its store and id, with a key that lives in
  memory only. The first PIN-proven sign-in on a device makes the key; a staff
  PIN opens it again after every page load (PBKDF2, 310,000 rounds), and copies
  are kept only for staff the device may keep a PIN hash for — its own
  facility's. A colleague who has used the device can open it for a new one,
  and the relay holds a recovery copy it opens only for the device's facility
  or a district role. A device nobody can open — handed to another facility,
  or every PIN on it lost — can be started over from the lock screen by its
  own facility's staff or a district role (a district office's device by the
  first facility to claim it), once they have typed their PIN, but
  only while nothing on it is waiting to reach the district service, no
  colleague posted there can open it, and no other tab has it open. An
  evaluation build also keeps a copy under a public demonstration secret, so
  every demo role opens the records on a shared browser. A production build
  never makes one, opens nothing an evaluation build left on a device (it
  removes that build's accounts and offers to start the device over), and a
  production relay signs in only production builds. Serve the production build
  at its own address. Settings:
  `NEXT_PUBLIC_DEVICE_ENCRYPTION`, `NEXT_PUBLIC_VAULT_ESCROW_KEY` (pin the
  relay's recovery key in production), `NALAMMESH_VAULT_ESCROW_SECRET` (a
  production relay requires it) and `NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS`
  on the relay. It needs HTTPS or localhost; the PIN, not the Android
  Keystore, protects the key — see
  [`docs/PRODUCTION_READINESS.md`](./docs/PRODUCTION_READINESS.md) §4.
- Idle screens lock behind the PIN; the lock screen keeps 108 and 102 call
  buttons. On Android, screenshots and the recent-apps thumbnail are blocked
  (`FLAG_SECURE`) and app data is excluded from cloud backup and device
  transfer. On iPhone and iPad, the app switcher and screen recording show a
  cover instead of the screen, and app data is excluded from iCloud and
  computer backups.
- The assistant strips phone, Aadhaar and ABHA numbers before anything leaves the
  device, and is rate-limited.
- `npm audit --omit=dev` and `pip-audit` report no known vulnerabilities; CI
  fails on any.
- A district officer's devices get only the patients the district acts on —
  ever RED, ever flagged high-risk, ever referred — not every patient in the
  district; the command centre's totals come from the district service
  (`NALAMMESH_DISTRICT_DEVICE_RECORDS=all` restores the old behaviour).
- Not done in code, and needed before real patients: a CERT-In-empanelled
  security audit, and device management (encryption, remote wipe) for facility
  phones — see [`docs/PRODUCTION_READINESS.md`](./docs/PRODUCTION_READINESS.md).

### What the platform does not do

- It does not dispatch ambulances. 108 and 102 are called by phone; the app
  raises the emergency referral so the record reaches the receiving facility
  first, and the worker records the vehicle number when the control room gives it.
- It has no audio or video. The teleconsult screen is a structured record beside
  an eSanjeevani call (a worked example on evaluation builds only).
- It never suggests a medicine or a dose.
- ABDM (ABHA) and Bhashini work only with credentials issued to the deploying
  department; without them each says it is not configured.

### Government services

| Service | What it does here | Settings |
|---|---|---|
| ABDM sandbox (ABHA V3) | Citizen sign-in: an OTP to the ABHA-linked mobile, verified by ABDM | `ABDM_CLIENT_ID`, `ABDM_CLIENT_SECRET` |
| Bhashini | Voice input in OPD triage; translating referral notes between English, Hindi and Marathi | `BHASHINI_USER_ID`, `BHASHINI_ULCA_API_KEY`, `BHASHINI_PIPELINE_ID` |
| data.gov.in | Rural Health Statistics on the Command Center (committed in `lib/data/official/rhs.json`) | `DATA_GOV_IN_API_KEY` (only to refresh) |

All three run through the relay, so no key reaches a browser. Without their
settings, each says it is not configured rather than pretending.

### Android and iOS apps

```bash
export NEXT_PUBLIC_MESH_URL=http://<LAN IP>:3001 NEXT_PUBLIC_REPORTING_URL=http://<LAN IP>:8000
npm run apk              # Android debug APK (JDK 21 and the Android SDK)
npm run apk:release      # Android release APK and Play bundle, signed with your key
npm run ios:simulator    # iOS Simulator build (a Mac with Xcode 26)
IOS_TEAM_ID=<team> npm run ios:archive   # signed iPhone and iPad archive
```

The apps run the same screens on phones and tablets, and may use plain HTTP only
to the relay and district hosts above. Signing, store release, device
management and what CI checks on emulators are in [`docs/MOBILE.md`](./docs/MOBILE.md).

### Working offline

Once the app has been opened online, the service worker holds every screen and
every file the build produced. Each build stamps its id and file list into
`out/sw.js` (`scripts/stamp-service-worker.mjs`, run automatically after `npm run
build`), so a deploy installs afresh and caches its own files; unchanged files are
copied from the previous cache, so an update costs a facility only what changed.
`npm run check:offline` proves it in a browser with the server stopped.

**A hospital that does not use the app.** Any phone's camera opens the slip's QR
code at `/reply`, where the hospital says "Arrived", "Admitted", "Treated and
sent home" and so on, with no account. The code carries what the page shows, so
it is the paper that gives the right to answer: a reply is marked as given from
the slip, and never counts as the hospital's own entry. The slip also has a part
to fill in by hand and send back, and the sending centre can record what it was
told by phone or by the family. Code: `server/relay/slipReply.ts`,
`lib/referrals/replyLink.ts`, `components/referrals/ReportForm.tsx`.

**A referral with no network at either end.** The referral slip carries the
referral in a QR code. The patient takes it along, and the receiving facility
opens it from there: Referrals, *Scan referral slip*, with the device's camera
or a handheld scanner. Until a referral has really gone, the screen says it is
not sent and offers the hospital's number and a text message.

A phone that replaces a lost or broken one gets its facility's recent records
from the relay at first sign-in, and the rest from the district service, which
keeps every record the facility's devices uploaded: the ANM dashboard and the OPD
screen offer to restore what the phone lacks. Patients are downloaded only when
missing; the OPD queue, stock counts and appointments also when the district's
copy is newer, never over a change still waiting to upload.

What a lost phone had not yet uploaded is lost with it, so every phone checks
in with the district service (`lib/sync/heartbeat.ts`): how many records it is
holding back and since when, never the records. The devices panel on the
command centre (and on beds and equipment, for a facility's own phones) puts a
phone that has gone quiet with records on it first, and marks an encrypted
phone that has no recovery copy at the relay. Staff see a warning on their own phone
once a record has waited 12 hours (`NEXT_PUBLIC_UNSENT_WARN_HOURS`;
`NALAMMESH_DEVICE_QUIET_HOURS` on the district service sets when a phone
counts as quiet). A check-in must carry a secret of the phone's own, so another
device cannot report in its name; a phone whose secret is refused (it lost its
stored secret but kept its id, say) takes a new id and checks in again. Two
copies of one browser profile restored from one backup share both, and report
as one device.

### Checks

```bash
npm run lint           # ESLint over app, server and scripts, zero warnings
npm run typecheck      # TypeScript over app, server and verify scripts
npm run verify         # every verify:* suite below, with a summary
npm run build          # static export to out/, then stamps the service worker
npm run check:a11y     # axe-core WCAG 2.1 A/AA on every page and the records lock screen, signed in per role (after a build)
npm run check:offline  # install, publish a new version under an open tab, stop the server, open the ANM's screens from cache and the records with the PIN (after a build)
npm run check:app-shell # the Android and iOS apps' web view, emulated: deep addresses, system bars, plugins (after a build)
npm run check:ui       # every page in every role: every control clicked, hi/mr, 375px phone (after an evaluation build)
npm run check:slip-reply # one referral to a hospital without the app and back, read from the slip's QR code (after a build with NEXT_PUBLIC_REPLY_URL)
npm run check:production # production build + relay + district service: the first day's flow in a browser
```

GitHub Actions runs all of these on every push, with the district service tested
against a real PostgreSQL, plus `npm audit` and `pip-audit`
(`.github/workflows/ci.yml`). The browser checks need Chromium:
`npx playwright install chromium` once. `check:production` rebuilds `out/` in
production mode, so run it after the others.

### Other scripts

```bash
npm run build          # production static export (output: 'export', writes to out/)
npm run lint            # eslint
npm run verify:triage   # scripts/verify-triage.mts — checks the triage rules' decisions
npm run verify:danger-signs # danger signs found when ticked or reported in English, Hindi or Marathi; plain negations ignored
npm run verify:metrics  # facility scorecards and travel burden avoided, against hand-computed values
npm run verify:services # patient entitlements and service information
npm run verify:chat-thresholds # the assistant quotes the same danger-sign thresholds triage uses
npm run verify:equipment # pre-arrival readiness: what a receiving facility must have ready
npm run verify:permissions # role-based access: routes, actions and facility scope
npm run verify:referral-flow # the referral lifecycle, created to discharged, and who may do each step
npm run verify:capacity # bed, equipment and specialist checks; where a referral goes by default
npm run verify:chat-retrieval  # the offline assistant answers how workers actually ask
npm run verify:chat-safety     # ...and still refuses what it must refuse
npm run verify:chat-render     # model Markdown renders as elements, and can never become markup
npm run verify:chat-scope      # the assistant answers its two subjects and declines everything else
npm run verify:chat-provider   # cloud provider selection, attribution and failure reporting (no network)
npm run verify:records-api     # pre-arrival record sync: upload → receiving facility's board
npm run verify:store-api       # the data verification page's totals, ordering and payload round-trip
npm run verify:cloud-records   # the device → cloud wire, against a real FastAPI on a spare port
npm run verify:referral-outcome # what became of a patient, told by phone or answered from the slip; what a slip may and may not do
npm run verify:registers       # the month's registers and their spreadsheet file
npm run verify:scope           # the small app and the full app: menus, addresses, roles, settings
npm run verify:referral-slip   # a referral opens from the patient's QR slip with no network, and joins the sender's copy later
npm run verify:escalation      # the relay escalates an unanswered Emergency with no app open, and texts the DHO where set up
npm run verify:relay           # relay sign-in, tokens, authorship, sockets, hosted (Upstash-protocol) mode
npm run verify:access-api      # district service accepts only relay-signed tokens
npm run verify:abha            # ABHA V3 contract: headers, RSA-OAEP encryption, OTP flow, throttling
npm run verify:bhashini        # Bhashini config + compute contract, staff-only access
npm run verify:official-data   # RHS figures sum to the published totals; ratios as published
npm run verify:db-upgrade      # every on-device database version a phone may hold upgrades cleanly
npm run verify:place-names     # devices seeded by the generic build get the demo district's place names
npm run verify:dates           # dates and times are written by the app, alike in every browser, in 3 languages
npm run verify:outbox          # the pre-arrival record waits for sign-in, is kept on refusal, never lost
npm run verify:referral-catchup # a device's catch-up point never passes a referral it has not stored
npm run verify:icons           # every inline SVG icon path parses
npm run verify:csp             # the Content Security Policy and security headers
npm run verify:intake          # OPD intake: required vitals, no invented readings
npm run verify:queue-tokens    # OPD tokens run in order per facility per day
npm run verify:production-mode # a production device starts with no demonstration data
npm run verify:followup        # follow-up tasks come from patients' records; visits are saved
npm run verify:consent         # DPDP notice and consent: under-18s need a guardian, emergencies never wait, notice in 3 languages
npm run verify:pilot-metrics   # clinician vs tool triage (raise only), under-triage, referral times, de-identified export
npm run verify:chat-redaction  # phone, Aadhaar and ABHA numbers are removed before a question leaves the device
npm run verify:chat-guard      # the service redacts again, rate-limits, and applies the sign-in policy
npm run verify:session-lock    # idle screens lock behind the PIN; queue figures come from real timestamps
npm run verify:vault           # records sealed at rest; the PIN, a colleague or the relay's recovery copy opens them; who keeps a copy; starting over; alerts held while locked
npm run verify:facility-sync   # queue, appointments, stock, lab orders, tickets and bed report reach the district and come back; device check-ins; the unsent warning
npm run verify:facility-records # the district service's side: ownership, sealing, restore, device check-ins, district totals
npm run verify:district-overview # the app's district figures and the district service's agree on the same records
npm run verify:stock           # every stock balance change is a counted receipt or issue
npm run verify:qr              # wristband QR codes decode to the patient's id
npm run verify:service-worker  # every role's screens are pre-cached with the build files they need
npm run verify:backend-hardening # access log, body limit, no-store, docs switch, revocation
npm run verify:postgres        # the district service on a real PostgreSQL (needs TEST_POSTGRES_URL)
npm run verify:record-safety   # district service: migrations, record ownership, clocks, encryption, retention, production mode
npm run verify:key-rotation    # record-key rotation: old keys only decrypt; seal_records re-encrypts and keeps edits made meanwhile
npm run verify:relay-hardening # relay limits, record shape, clock clamp, PIN limits, origins, TLS, Ed25519 key pair
npm run verify:sync-merge      # id randomness; two copies edited apart keep both edits, on the device and the relay
npm run verify:duplicates      # registration warns of a likely existing patient; search by name, phone, village
npm run verify:sync-cursors    # a device's catch-up point stays put when a record it was sent could not be saved
npm run verify:referral-ingest # an older copy of a referral that arrives never replaces the newer one stored here
npm run verify:district-config # config/district.json, plus self-tests of every check (the build runs the file check)
npm run verify:other-district  # the app, its database and the relay start with another district's facility list
npm run verify:facility-directory # one facility list on every screen, and every referral path routes on it
npm run verify:directory-publish # a staff or facility change counts as saved only when the relay has it
npm run verify:directory-socket # ...and over the websocket: saved, asked to sign in, or not confirmed
npm run verify:translations    # every text in en/hi/mr: complete, same values, own punctuation; prints how many nobody has reviewed
npm run verify:draft-notice    # staff who read Hindi or Marathi are told that it is an unreviewed draft
npm run verify:honest-copy     # no screen claims an ambulance was sent or a record saved when it was not
npm run verify:native-open     # the apps open a screen at its own address
npm run export:permissions     # regenerate backend/app/permissions.json from lib/auth/permissions.ts
npm run fetch:rhs              # refresh the official data from data.gov.in
npm run cap:sync        # build + sync into the Android and iOS projects
npm run cap:open        # open the Android project in Android Studio
npm run cap:open:ios    # open the iOS project in Xcode
```

## App map

`/opd`, `/queue`, `/teleconsult`, `/medicine`, `/followup`, `/appointments`, `/diagnostics` and `/facility-resources` are in the full app only.

| Route | Module |
|---|---|
| `/opd` | OPD registration — registration and triage (voice intake in English/Hindi/Marathi, danger-sign checklist, rule-based acuity, OPD token) |
| `/dashboard` | District command centre — referrals that need action, bed position, the district's figures, high-risk patients, devices, state figures |
| `/referrals` | Referral register — sent and received, what became of each patient, 108/102 ambulance details |
| `/reply` | Where a hospital without the app answers a referral from its slip (no sign-in) |
| `/registers` | The month's referrals, and OPD visits in the full app, to read, print or download |
| `/queue` | OPD queue, with a screen to show in the waiting room |
| `/teleconsult` | Structured teleconsult record beside an eSanjeevani call (no audio or video of its own) |
| `/medicine` | Medicine stock — receipts and issues, low stock, near expiry, reorder list |
| `/facilities` | Health facilities, from Sub-Centre to District Hospital, in a list and on a map: services, timings, beds, staff |
| `/followup` | High-risk follow-up — patients due (pregnancy, malnutrition, hypertension, diabetes, TB) |
| `/my-dashboard` | My work today — the ANM's patients, follow-ups and referrals |
| `/incoming` | Pre-arrival board — patients on their way to this facility, from the district service |
| `/record` | One patient's record (`?id=`), with a scannable QR wristband |
| `/appointments` · `/diagnostics` | Appointment register; Laboratory — test orders and results |
| `/facility-resources` | Beds and equipment, with repairs (Hospital Admin) |
| `/audit` | The device's audit trail and the district service's access log (DHO, Super Admin) |
| `/admin` | Users and facilities — staff accounts, PINs, what each role can do, the facility list (Super Admin) |
| `/staff` | A signed-in user's own links into the above |
| `/data` | Data verification — this device's IndexedDB beside the district service's store |

`/staff/*` and `/triage` are thin redirects to their canonical routes above.

## Notes for contributors

- Triage is fixed rules (`lib/triage/rules.ts`) — read the file header before changing it.
- `lib/socket.ts` reports real connection state (`CONNECTING` / `ONLINE` / `STANDALONE`); never hardcode a "connected" badge in a new page — use `lib/hooks/useMeshStatus.ts`.
- Colours, type sizes and spacing come from `tailwind.config.ts` and `app/globals.css`, which replace Tailwind's own: a stock class such as `bg-slate-100` does nothing. Red, yellow and green mean triage priority (red also danger), and nothing else. Use the parts in `components/ui/` before drawing a new one.
- Every sentence on screen is written in English, Hindi and Marathi, side by side: `say('Save', 'सहेजें', 'जतन करा')` from `lib/hooks/useSay.ts`. Times, dates and facility names come from `lib/utils/time.ts` and `lib/data/levels.ts`.
- The map of health facilities is drawn from lines in the app itself, so it works offline. `scripts/generate-map.py` makes them from open village boundaries; for another taluka, change the two names at its top and the neighbours in `components/public/FacilityMap.tsx`.
- The notices on the home page are in `lib/data/notices.ts`: real announcements only, each with its date and the government page it was published on.

## Licence

`SPDX-License-Identifier: Apache-2.0`

Copyright 2026 Team TechDevs_6 (SIH 2026 Team ID 178601), R M K College of Engineering and Technology: Tharun S, TamilMani B, Trilochan V, Jagasree K V, Surendar Hariprasad P and Yogesh S.

NalamMesh is licensed under the [Apache License, Version 2.0](./LICENSE). You may use, modify, distribute and deploy it, commercially or not, on that licence's terms. If you pass it on, keep [`NOTICE`](./NOTICE) with it.

**Name and logo.** The licence does not grant rights to the NalamMesh name or logo, except to say where the software came from (section 6 of the licence). Give a changed version, or a service of your own, another name.

**Third-party material keeps its own terms** and is not relicensed:

- `lib/data/talukaMap.ts` contains information from [Indian Village Boundaries](https://github.com/datameet/indian_village_boundaries) by DataMeet, which is made available here under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/1-0/).
- `public/leaflet/` is from Leaflet, under the [BSD 2-Clause License](./public/leaflet/LICENSE.txt).
- The Gradle wrapper in `android/` is under the Apache License 2.0 of its own authors.
- `public/emblem.svg` is the State Emblem of India, protected under the State Emblem of India (Prohibition of Improper Use) Act, 2005. No right to use it is given here.
- `lib/data/official/rhs.json` holds statistics from [data.gov.in](https://www.data.gov.in), under that platform's terms.
- The course reports in `docs/` (`NalamMesh_PD_Lab_III_Report`, `NalamMesh_Project_Report` and `NalamMesh_Project_Report_Team2`) have other authors as well and contain college documents. They are not licensed here.

To contribute, read [`CONTRIBUTING.md`](./CONTRIBUTING.md).
