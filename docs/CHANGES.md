# NalamMesh — every change made for real-world readiness

This lists everything changed on branch `claude/exciting-goodall-3vpqgq`, compared with the default branch `new`: **21 commits, 138 files, about 7,000 lines added and 1,750 removed**, made on 10–11 October 2026. Each item names the commit that made it, so you can open the exact change with `git show <commit>`.

**Where this leaves the project.** The software side is done and tested end to end in production mode, but NalamMesh is **not yet cleared for real patients**. That needs approvals only the team and the health department can obtain: a licence, clinical validation, CDSCO, a CERT-In audit, government hosting and ABDM certification. See [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md). The licence file was **not** changed. It still reserves all rights, and changing it is the team's decision.

## Update, 21 December 2026 — Android, iPhone and iPad apps

The app now ships as an Android app and an iOS app for phones and tablets, from the same static build. How to build, sign, release and test them is in [`MOBILE.md`](./MOBILE.md).

- **An iOS app** (`ios/`), for iPhone and iPad on iOS 16 or later, and Capacitor 8.5 → 8.7.1. It keeps a patient's screen out of the app switcher and screen recordings with a cover, and keeps the web view's records out of iCloud and computer backups, as the Android app already did with `FLAG_SECURE` and no backups. Its privacy manifest declares the patient data it sends to the deployment's own servers.
- **Plain HTTP on the facility LAN, on iOS 17 and later.** iOS 17 stopped exempting IP addresses from App Transport Security, so an app built for `http://192.168.1.20:3001` could not have reached its relay. `scripts/ios-network-config.mts` lists exactly the build's relay and district hosts, as `scripts/android-network-config.mts` does for Android.
- **Saving a file did nothing in the apps.** The stock requisition, the pilot CSV and a patient's FHIR record used a download link, which an app's web view ignores. In the apps they now open the system share sheet (Files, Drive, print, another app); the file is written to the app's cache and deleted at the next export and at every start. Browsers download as before. Code: `lib/native/files.ts`.
- **Printing a wristband did nothing in the apps.** It now opens the system print dialog through a small native plugin on each platform, with scripts off in the printed page and a Content Security Policy in it that lets it load nothing. The print job is named "NalamMesh wristband" rather than after the patient, in browsers too, because a shared printer's queue shows job names to anyone. Code: `lib/native/print.ts`, `PrintPlugin.java`, `PrintPlugin.swift`.
- **A second Print button in the OPD wristband dialog printed the whole OPD screen**, other patients' queue rows included. Removed; the wristband's own button prints the band alone.
- **Android's back button did nothing on the first screen.** It now goes back a screen, and from the first screen puts the app in the background. Code: `components/shared/NativeApp.tsx`.
- **Edge to edge.** Both apps draw behind the status bar, a notch or Dynamic Island, the home indicator and Android's navigation bar, and every screen, dialog, toast and floating button keeps clear of them (`app/globals.css`). On Android both bars show light icons on the header's navy.
- **Phone and tablet layouts.** All 28 screens were checked at 360, 393, 640, 768, 820, 1024, 1180 and 1280 px. Nine were wider than a phone or a tablet in portrait and scrolled sideways: the command centre, the two-user simulation, staff sign-in, pre-arrival, queue, medicine, teleconsult, services and OPD search. Most were grids with no phone layout; 28 grids now have one column on phones, and four rows wrap or shrink. On phones the large portal header now scrolls away instead of covering a third of the screen, and small header buttons get a finger-sized target.
- **App icon and splash screens** for both platforms, drawn by `scripts/generate-app-icons.py`, in place of Capacitor's placeholders; Android 13's themed icons included.
- **Release builds.** `npm run apk:release` signs the APK and Play bundle with the department's key (`android/keystore.properties` or environment variables, never in the repository); `npm run ios:archive` signs for an Apple Developer team. Version names come from `package.json`.
- **CI** (`.github/workflows/mobile.yml`) builds both apps on every pull request, runs the Android app on a phone and a tablet emulator with Android 15 and a phone with the newest Android image, with a relay (sign-in, back button, system bars, landscape, no sideways scrolling, screens opened at their own address, an address with no screen), and the iOS app on iPhone and iPad simulators, and attaches the screenshots, the debug APK and the simulator app to the run.
- **Found by an independent safety review of the apps, and fixed:**
  - **The iOS app did not compile** with Xcode 26: the privacy cover called a main-thread-only UIKit method from code Swift could not prove ran on the main thread. Code: `ios/App/App/PrivacyCover.swift`.
  - **A screen loaded at its own address threw a hydration error.** Inside the apps Capacitor serves the home screen's HTML for every address, and iOS reloads the page at its current address after ending the web view to free memory. The address now moves to the home screen before the page starts, and the app then opens the screen (`lib/native/openAt.ts`, new suite `verify:native-open`).
  - **The tests could pass a broken app.** The Android run checked the status bar against a size of 0 on an emulator whose WebView never reports one; it now checks whichever of the two ways the WebView uses, and a third emulator runs the newest Android image. The iOS run only checked that the app was still running; the CI build now reports what each screen rendered (`lib/native/smokeProbe.ts`), and its relay is at an IP address, so App Transport Security's exception is tested.
  - **A patient's whole FHIR record could be copied to the clipboard** in the apps, where keyboards keep a history and iOS passes it to the user's other devices. The apps share it from private storage instead.
  - **Voice input on iOS fell back to Apple's speech recognition** when Bhashini was not set up, sending a patient's dictated vitals to Apple without a word in the privacy declarations. The apps now use Bhashini only, and the iOS app no longer asks for speech recognition.
  - **On a phone, nothing kept the menu in reach on a long page**: the portal header scrolls away there, and the menu bar meant to stay sat in a container that never scrolls. It now stays at the top of the screen.
  - **The Android app allowed plain HTTP to the emulator's address, 10.0.2.2,** in every build; on a facility's 10.x network that can be a real machine. Now only when a build names it.
  - The iOS privacy manifest now declares identifiers (ABHA numbers, staff IDs). `MOBILE.md` now says that plain HTTP is not encrypted in transit (and what Play's Data safety form needs because of it), exactly which hosts each platform allows over plain HTTP, that every iOS plain-HTTP exception needs a reason at App Review, and what no automated run checks.
- **Found by a second independent review, and fixed:**
  - **An address with no screen reloaded the Android app in a loop.** Next loads such an address in full when it cannot fetch the screen's data, which on Android serves the home screen's page again, which opened the address again: over ten reloads a second. The app now checks that it has a screen before navigating there and otherwise stays on the home screen, loading the page once; as a backstop the page notes the address it opens, clears the note once the screen renders, and on finding it still noted stays on the home screen (`lib/native/openAt.ts`, `verify:native-open`; both device runs and `check:app-shell` open such an address). iOS never looped: its failed request leaves the page in place, but Next then reloaded the page on the next tap, which the check before navigating also prevents. A first version that let the page load twice left Android's back button doing nothing in one emulator run.
  - **The iOS run could not open the app at an inner screen.** Capacitor quits at launch when its start path names no file, and the app has `staff/login.html`, not `staff/login`; the run now puts an empty file there for the launch. The real reload at an inner screen never passes that check.
  - **No run had a WebView of 140 or newer**, though the docs said one did: the newest emulator image (Android 16) ships WebView 133. The run now picks the newest image by version, minor versions included, and warns while its WebView is older than 140. That way, the one most phones take, is now checked by emulation on every pull request (`npm run check:app-shell`, which also covers screens opened at their own address and an address with no screen) and is on the by-hand list.
  - Release builds refuse to carry the smoke-test probe (`scripts/build-apk.sh`, `scripts/build-ios.sh`), from the shell or from an `.env` file, and check the export for it; the probe reports a screen's path without its query.
- **Found by a third independent review, and fixed:**
  - **Two tests could not fail.** `check:app-shell` passed with the head script removed, because every screen it opened was public and the fallback still opened those. It now also opens a screen behind sign-in (the home screen's HTML under its address throws a hydration error there), counts the fallback's requests, and opens a screen twice in a row; the iOS run opens the screen behind sign-in too. The iOS no-screen check expected up to two loads, which iOS never exceeds; it now expects one and says it checks where the app ends.
  - The iOS run made its stand-in files before the step that cleans up after it, so a failure early on left them in the uploaded app. The emulator image step now fails with a message when the SDK lists no image or platform.
- **Found by the runs on GitHub, and fixed:** the newest Android image's run (Android 17, `android-37.2`) never installed the app. The runner's Android command-line tools (12.0) write `target=android-0` into an emulator made from an image with a minor version, so the emulator took it for a very old Android and left out graphics features the image needs, and the image's display server crashed every 20 seconds. The emulator jobs now install version 20 of the tools, which writes the image's version (later versions hand over to Google's new Android CLI, which once failed to download the emulator here), and check, before starting the emulator, that it will read the image's version; the Android run also waits for the package manager and gives up on a hung install after 5 minutes, printing the device's crash log. With that fixed, the newest image's WebView is 149, so a real emulator now checks the way most phones lay the app out, under the system bars with the page padding itself: every check passed, upright and turned. Some runs failed once and passed on the next run. On Android 17 the header did not appear after a reload, and once the app's web view never appeared; on Android 15 the page went away while the OPD screen was photographed. A step that fails, waiting for the web view included, now records the page's state, a screenshot of the device, the window in focus and the recent log, so a repeat shows its cause. One tablet run's check of the relay ran before the emulator's network was up (the page logged `net::ERR_ADDRESS_UNREACHABLE`, which no passing run did, and the host answered under a minute later); that check now keeps trying for up to 90 seconds, and a web view that refuses plain HTTP still fails it.

## Update, 12 December 2026 — fixes from a review of the November changes

- **Triage missed ongoing danger signs in Hindi word order.** Hindi puts the negator before the verb, so "खून नहीं रुक रहा" and "khoon nahi ruk raha" (bleeding not stopping) or "sir dard nahi ja raha" (headache not going away) read as "no bleeding" and "no headache": a pregnant woman with normal vitals reporting either came out GREEN, while the English "bleeding not stopping" came out RED. A negator followed by a verb of stopping, going away, easing or getting better (रुक, थम, जा, कम, ठीक, बंद, सुधर and their romanised forms) now leaves the sign standing; "खून नहीं", "रक्तस्त्राव नाही" and "khoon nahi aaya" are still read as no bleeding. Code: `lib/triage/dangerSigns.ts`.
- **"Fit" in its everyday sense read as a convulsion.** "Otherwise fit", "fit and well" and "she is fit now" made a well adult RED, while "child fitting since 10 minutes" was missed. Both fixed in the same file. `verify:danger-signs` has 12 new checks (45 in all): 9 fail without these fixes, and 3 make sure plain negations are still read as negations.
- **A referral could be lost on the receiving phone.** On catching up from the relay, a device moved its catch-up point before the referrals in that batch were saved. A page closed or reloaded in between (in `check:production`, the MO's new phone opening another screen straight after signing in) left the point past a referral that was never stored, and the relay was never asked for it again. The point now moves only once every referral in the batch is stored, and a referral that could not be saved keeps it where it was. Code: `lib/referrals/transport.ts`, `stores/referralStore.ts`, `components/referrals/ReferralRuntime.tsx`; new suite `verify:referral-catchup`.
- **A flaky check in `check:production`.** The replacement-phone step left the old phone's page open, so when the relay restarted that page sent its record through the relay and the replacement sometimes had nothing left to restore from the district service. The old phone is now closed first, as a lost phone would be.

## Update, 26 October 2026 — what the trial found

A structured review put the proposal *"NalamMesh should be adopted by Maharashtra's health department for a district-wide rollout next year"* on trial. It came back **guilty, 3 to 0**: the proposal skips the pilot the project's own readiness document requires, the triage is untested on real patients, and nobody owns it. These changes act on its conditions. Unlike the sections below, they are not split by commit.

**In the software**

- **Data notice and consent at registration (DPDP Act 2023).** OPD, a new patient on the referral form, and the Emergency screen now record the basis for processing each patient's data: the patient's consent; a parent's or guardian's for a child under 18 (named, with the relationship); or a medical emergency, recorded as pending so care never waits. The worker reads a five-point notice in Marathi, Hindi or English. The record stores the basis, notice language, notice version, worker and time, and travels with the patient record to the district service. A pending or missing consent is completed from the patient's record. A patient who declines is not registered in the app, and the screen says to treat them and record the visit on paper. The notice text is a draft for the department's legal adviser and language cell. Code: `lib/consent/dataConsent.ts`, `components/shared/DataConsentFields.tsx`, `components/shared/PatientConsentPanel.tsx`.
- **The clinician's own triage, beside the tool's.** On the OPD slip, the worker or Medical Officer who examined the patient records their RED / YELLOW / GREEN. A more urgent rating raises the patient's priority and their queue token. A less urgent one is kept for the study but never lowers anything, the same rule as the danger signs. Code: `lib/pilot/triageReview.ts`.
- **Pilot measures for the DHO.** The Data Inspector shows clinician reviews, under-triage, over-triage, RED caught, and median minutes from referral to acknowledgement and to arrival. Every figure comes from recorded data, or reads "not recorded". It also downloads a de-identified CSV (no name, ID, phone, ABHA number, village or exact age) for the study team. Code: `lib/pilot/metrics.ts`, `components/dashboard/PilotStudyPanel.tsx`.
- **Fixed: edits never reached other devices.** Devices and the relay compared copies of a patient record by its registration time, so any later change was ignored by every other device: a follow-up visit, and now a consent or a clinician's triage. Records now carry `updatedAt`, a last-changed time. Devices keep the newer copy, and the relay ignores an older copy from an offline phone and does not pass it on. The relay also stamps patients with its own clock for catch-up, as it already did for referrals. Code: `lib/sync/patientVersion.ts`, `stores/patientStore.ts`, `server/relay/app.ts`.
- **Security updates.** `body-parser` 1.20.8 → 1.20.9 (used by the relay through Express) and `zod` 4.3.6 → 4.6.7, for two new high-severity advisories that would have failed CI's audit. Only these two lockfile entries changed. The earlier critical Next.js advisory was already fixed on this branch by the upgrade to 15.5.28.
- **Found by an independent code review of this update, and fixed:**
  - **A newborn missed the paediatric danger signs.** A child entered as 0 months failed the "is a child" test, because 0 is falsy, so a newborn with SpO₂ 91% came out YELLOW instead of RED. Fixed in `lib/triage/model.ts`, with a newborn case added to `verify:triage` (now 21 cases).
  - **A returning patient lost their history at OPD.** Registering a returning patient again rebuilt the record from the form, dropping earlier visits, high-risk flags and clinician reviews. It now keeps them, with today's details on top.
  - **Re-running triage left the last review on the new slip**, so the new result could not be reviewed. The review is now cleared for each triage.
  - **Live sync wrote refused copies to disk.** It kept the newer copy on screen but saved the older one, so a reload brought it back. Devices now save only a copy they accept, judged against the stored copy too.
  - **The pilot figures depended on one device.** They now come from every record the district service holds, through a new paged, access-logged `GET /api/v1/store/records` (DHO and Super Admin only), merged with the device's own. The panel says when it could only use the device's records.
  - The relay locks each patient while it checks and stores a copy, as it does for referrals. A malformed review from another device is now left out rather than crashing the panel. Exported values that a spreadsheet would run as formulas are neutralised. Review dates are in IST. The number of referral times excluded as clock errors is shown. After a clinician records a review, focus moves to the result and it is announced.
- **Tests.** New suites: `verify:consent` and `verify:pilot-metrics`. `verify:relay` now checks that an edit reaches a device catching up, and that an older copy neither replaces the newer one nor is passed on. `check:production` now records consent and the worker's triage, checks that both reach the district service and the DHO's device, and runs axe-core on the triage slip. `check:a11y` adds the patient record page, making 29 pages.

**Documents** — new folder [`docs/pilot/`](./pilot/)

- `PILOT_PROPOSAL.md`: one supervised chain instead of a district-wide rollout. It sets out the gates before the first patient, the phases, what would justify going further (set before measurement starts), who owns what, and the stopping rules.
- `VALIDATION_PROTOCOL.md`: under-triage and sensitivity for RED as primary measures, with the clinician's triage as the reference standard and its anchoring bias stated. The sample size is 139 clinician-RED patients for ±5 points. It covers the de-identified data, the analysis, safety monitoring, and every danger-sign rule listed for the clinical committee.
- `SPONSOR_AND_BUDGET_REQUEST.md`: a letter to a department sponsor and the budget lines for one chain. Amounts are left for department rates, not guessed.
- `LICENCE_GRANT_DRAFT.md`: a **draft** pilot licence from the six copyright holders to the department. It is **not in force**, and `LICENSE` is unchanged.

**Still not possible in code:** a named sponsor and budget, signatures on the licence, clinical committee and ethics approval, CDSCO's view, the CERT-In audit, government hosting, and the department's confirmation of the legal basis and notice text.

## At a glance

| | Before | After |
|---|---|---|
| Automated test suites (`npm run verify`) | 30 | **38**, all passing, one of them against a real PostgreSQL |
| Checks CI runs on every push | lint, typecheck, suites, build, two dependency audits | the same, plus **accessibility, offline and a full production-mode rehearsal in a browser**, with a PostgreSQL service |
| Production dependency audit (`npm audit --omit=dev`) | 2 critical, 2 high, 4 moderate | **0** |
| Automated accessibility (axe-core, WCAG 2.1 A/AA) | 62 low-contrast elements, unlabelled controls, tables a keyboard could not scroll | **0 violations on 28 pages** |
| Staff screens that open with no network | **0 of 11** | **11 of 11** |
| Full production rehearsal (`npm run check:production`) | did not exist | **34 of 34 steps pass** |

---

## 1. Patient safety

- **The triage result says it is decision support** (`070854a`). The OPD slip now states, in English, Hindi and Marathi, that triage ranks urgency, does not diagnose, and that the attending health worker or Medical Officer decides. Before, this was written only on the Terms page.
- **No medicine or dose suggestions** (`d081281`). The patient record had a "Required Resources" panel. It suggested medicines with doses (for example "Inj Magnesium Sulfate 50% 4g IV", "Tab Labetalol 100mg") picked by keyword from the injury field. That broke the platform's own rule that it never suggests a medicine or a dose, so the panel and the code behind it were removed.
- **No invented patient history** (`d081281`). The patient "journey" showed five made-up steps at fixed times after registration, such as "Transport assigned" at +3 minutes. It is now built only from what was recorded: registration, visits, referral events (who and when), lab orders and results (`lib/analytics/patientTimeline.ts`).
- **No invented patient descriptions** (`d081281`). The district high-risk list described patients by their first name: anyone named Ramesh "had" a diabetic foot ulcer. It now uses the patient's own visits, flags and notes (`lib/analytics/patientSummary.ts`), and "Open Record" opens that patient's record.
- **No invented dose schedule** (`070854a`). In the evaluation teleconsult example, adding a medicine without a schedule recorded "1-0-1 for 5 days", which nobody had entered. It now records "not specified".
- **No invented waiting times** (`9b88bf4`, `070854a`). The OPD screens showed fixed waits (0, 8 or 25 minutes by triage colour, "14 min" average, "~15 mins" estimate). They now show the real wait, measured from each token's own times (`lib/queue/stats.ts`), or a dash when there is nothing to measure.
- **The triage fallback is tested** (`070854a`). When the AI model cannot run (on a low-end phone, for example), rules alone decide. No test covered that path. It is now `classifyByRules()`, and all 20 clinical test cases are also run through it: every case gets the expected result, and all three decision paths are now tested.

## 2. Privacy and data protection

- **Patient records only go where they are needed** (`583b47b`). The relay used to send every patient record to every device of every facility, so a phone lost at one sub-centre held the whole district's patients. A record now goes only to:
  - the facility that registered the patient,
  - any facility on one of the patient's referrals,
  - the district officers (DHO, Super Admin).

  Another facility can no longer overwrite a patient's record. When a referral is sent, the receiving facility gets the patient's record.
- **The chatbot is protected** (`7453be3`):
  - Phone, Aadhaar and ABHA numbers and email addresses are removed from a question before it leaves the phone, and again on the server. The chat window says when something was removed.
  - Rate limits per user per minute and per day, plus a daily cap for the whole server.
  - Size limits on questions and on the background information sent with them.
  - Optional staff-only mode (`CHAT_REQUIRE_SIGN_IN`).
  - Support for a model the department hosts itself (`CHAT_BASE_URL`), so questions never leave government infrastructure. `/health` reports whether the model is self-hosted or external.
- **Who looked at which record is logged** (`9673290`, `fd1dd28`). The district service writes every request for patient records to an access log: who (from their sign-in), their role and facility, what they asked for, the result, and which records. Refused attempts are logged too. The DHO sees this log on the Audit screen.
- **Removed accounts stop working at once** (`9673290`). The district service now asks the relay whether a user is still active, moved or re-roled, instead of trusting their sign-in for 12 hours. The answer is reused for up to a minute (`NALAMMESH_RELAY_CHECK_SECONDS`, `9b46664`). A full production rehearsal confirms a deactivated MO is refused by both servers.
- **Screens lock when left alone** (`9b88bf4`). After 15 minutes without use (`NEXT_PUBLIC_SESSION_IDLE_MINUTES`), the screen locks behind a PIN prompt. Unsaved work is kept underneath. Five wrong PINs sign the user out. Reloading the page does not get past the lock.
- **Android: no backups, no screenshots** (`9b88bf4`). Google backup and phone-to-phone transfer used to copy the app's data, including patient records and staff PIN hashes. Both are now off. Patient screens can no longer appear in screenshots, screen recordings or the recent-apps preview (`FLAG_SECURE`).
- **Truthful privacy policy and consent** (`d081281`). The privacy policy said patient records were never uploaded. It now describes what really happens: referral upload to the district service, ABHA, Bhashini and the chatbot. The citizen login had three consent boxes ticked in advance and saved nowhere. They were replaced by a plain notice.
- **No third-party map tiles** (`070854a`, `9c751e8`). An unused map component loaded tiles from OpenStreetMap's servers, so the security policy allowed images from another site. The component, its stylesheet and that exception were removed. Images now load only from the app itself.
- **Server hardening** (`9673290`):
  - Requests over 2 MB are refused.
  - Responses with patient records are never stored by browsers or proxies.
  - Responses cannot be framed by other sites.
  - The API documentation can be turned off (`API_DOCS=off`).

## 3. Things that silently did not work, now fixed

- **Offline mode did not work** (`8d0d9df`). With the server stopped, 0 of 11 staff screens started. The offline cache held each page but not the code the page needs, and it did not include the ANM's home screen. Every build now writes its full file list into the service worker, so each deploy caches everything. Files that did not change are copied from the old cache, not downloaded again. Now 11 of 11 screens start offline.
- **Restarting the relay deleted every staff account** (`ae7ecaf`). The relay kept accounts and in-transit referrals in memory. It now saves them to a file (`NALAMMESH_RELAY_STORE_FILE`), written safely so a crash never leaves half a file. A production relay refuses to start without one.
- **Emergency referrals reached the hospital up to a minute late** (`52ffab2`). A referral created just after its patient waited for the next one-minute upload cycle. It now uploads immediately.
- **New phones missed referrals already on their way** (`8e9745a`). Two bugs made a device skip referrals sent before its first sign-in: the relay gave signed-out devices a timestamp they saved as "caught up", and it answered a request sent right after sign-in as if the user were still signed out. Both are fixed, and progress is now kept per user. The same problem in patient records was fixed in `583b47b`.
- **Admins could not deactivate staff** (`cd52704`). Saving a change to a user, for example unticking "Active", demanded a new PIN, because the admin's phone does not hold other staff members' PINs. Only new accounts need a PIN now.
- **Lost phones could not get their records back** (`0f36f36`). A replacement phone now offers, on the ANM dashboard and the OPD screen, to restore its facility's records from the district service. It downloads only what is missing and never overwrites what the phone already holds. Records are now also filed under the facility that registered the patient. Before, a new patient arrived with no facility at all.
- **Lab orders were not saved** (`d081281`). "Order Diagnostic Test" said "Requisition Created" but saved nothing. Orders are now saved and move through the sample → lab → result steps, and results appear in the patient's record.
- **Medicine stock used made-up quantities** (`d081281`). "Restock" added a fixed 50, "Auto-Restock All" set lines to 100, and "Emergency Supply Request" claimed to have sent a requisition. Stock now changes only by a counted quantity received (with batch and expiry) or issued, never below zero. The reorder list can be copied or downloaded as a CSV file, and the screen says the app does not send it anywhere.
- **QR wristbands could not be scanned** (`58208b8`). The "QR code" was a pattern that looked like one. It is now a real QR code holding the record id, checked by decoding it again in the tests and in a browser.
- **Demo patients could be added to a real system** (`58208b8`). "Start Demo Flow" could add made-up patients to a production device. It now works only in evaluation builds.

## 4. Screens now show only what the records say

- **OPD queue** (`9b88bf4`). Figures are computed from the tokens; previously the consulted count was inflated by 38, among other invented numbers. Calling a token records the signed-in doctor, not a demo doctor's name. The waiting-room TV shows first names and initials only, and works properly in full screen.
- **District dashboard** (`d081281`). The facility tree's bed counts, doctors, ambulances and "7 Nodes Connected" were hand-drawn. They now come from the facility records. Rates with nothing to measure show a dash, not 0%.
- **Home page** (`d081281`). Labels that claimed "live district census" or "ambulances in transit" were corrected, and "patients examined today" now counts only today.
- **Header notice** (`d081281`). It no longer says emergency obstetric care is "fully operational" at two named hospitals, permanently.
- **Free medicines page** (`d081281`). It reads the real stock instead of demo data.
- **Notifications and search wording** (`58208b8`). Notifications say "will be notified" where delivery may still be waiting for a network. The OPD search no longer claims to search Aadhaar.
- **Chatbot's description of the system** (`7453be3`). It said Next.js 14, React 18 and SIH 2025; corrected. "Open emergency dispatch" became "Open the emergency page", because the app has never dispatched vehicles.
- **District service self-description** (`b141bbe`). It said it held only anonymous summaries. It now says it holds identified records for the pre-arrival board, and how they are protected.

## 5. Security updates (dependencies)

- **Dependency upgrades** (`dfd1932`):
  - Capacitor 8.5.2 → 8.5.3, fixing a critical WebView issue.
  - Next.js 15.5.26 → 15.5.27.
  - proxy-addr, sharp and source-map-js updated.
  - Overrides for argparse, uuid and postcss-selector-parser.
  - Production audit: 0 findings.
- **Added packages:**
  - `qrcode-generator`, for real QR codes.
  - Test tools only: `jsqr`, `playwright`, `axe-core`.
- **Removed packages:** `leaflet` and its type definitions, which were unused.
- **Python:** a compiled `.pyc` file that had been committed was removed, and bytecode is now ignored (`9673290`).

## 6. Accessibility (`d6430f6`, `3f9c167`)

- Low-contrast text and badges were darkened to meet the WCAG AA ratio of 4.5:1. That was 62 elements, including 106 direct uses of the muted grey.
- Missing labels were added to the facility picker, the stock filter and search, and the OPD complaint box.
- Wide tables can be scrolled with the keyboard.
- People whose system asks for reduced motion no longer get page animations (`3f9c167`).
- `npm run check:a11y` checks 28 pages, signed in as each role, and CI runs it. Automated checks catch only about a third of problems, so a manual audit is still needed.

## 7. Running it in production

- **Production mode, end to end** (`9b46664`). `npm run check:production` builds the app in production mode, starts the relay and the district service, and drives a district's first day in a real browser:
  1. The admin creates staff.
  2. An ANM on a new phone registers an emergency patient; the referral goes to the PHC.
  3. The MO sees the patient on the pre-arrival board.
  4. The DHO sees the access log.
  5. A deactivated MO is refused by both servers.
  6. The relay restarts and keeps every account.
  7. A replacement phone restores a record.

  CI runs it on every push. While being built, it found three of the bugs in section 3: the admin PIN problem, the late emergency referral and the missed referrals.
- **PostgreSQL** (`9673290`). The district service runs on PostgreSQL with `backend/requirements-postgres.txt`, and `npm run verify:postgres` tests it against a real database. SQLite remains the default for a single machine.
- **Safe relay storage** (`ae7ecaf`). See section 3.
- **Configuration documented** (`ae7ecaf`, `c9a8169`). Every setting is explained in the two `.env.example` files, and the production setup steps are in `PRODUCTION_READINESS.md`.

## 8. Documentation

- **New: [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md)** (`c9a8169`, updated since). It covers:
  - what the software enforces and which test proves each item;
  - the 13 steps that only the department or the team can take, with owners;
  - known limitations;
  - production setup, step by step.
- **README.md** brought up to date (`c9a8169` and later). It no longer says the record store is unauthenticated, and it documents the new settings, offline behaviour, security, the chatbot's protections, every test, and every screen.
- **backend/README.md** rewritten (`c9a8169`). It wrongly said facilities send only anonymous summaries. It now covers who may call each route, the protections and how to deploy.
- **Handover PDF** rebuilt from `docs/handover-build.py` (`c9a8169` and later). Stale facts were corrected: Next.js 15 not 14, real servers exist, database version 6, the current roles and audit access, three triage paths, the current tests, and honest gaps.
- **SIH_PROJECT_CONTEXT.md** is marked as the hackathon proposal, with "As built" notes wherever the software differs (`c9a8169`). For example, there is no e-prescription, ambulance dispatch or video call, and the indicators are computed instead of fixed numbers.
- **This file** (`docs/CHANGES.md`).

## 9. New tests and checks

| Command | What it proves | Commit |
|---|---|---|
| `verify:chat-redaction` | the phone removes phone, Aadhaar and ABHA numbers before asking the chatbot | `7453be3` |
| `verify:chat-guard` | the server removes them again, applies rate limits and staff-only mode | `7453be3` |
| `verify:session-lock` | idle screens lock and unlock only with the PIN; queue figures are real | `9b88bf4` |
| `verify:stock` | stock changes only by counted receipts and issues | `d081281` |
| `verify:qr` | wristband QR codes decode to the patient's id | `58208b8` |
| `verify:backend-hardening` | access log, size limit, no caching, docs switch, revocation | `9673290` |
| `verify:postgres` | the district service works on a real PostgreSQL | `9673290` |
| `verify:service-worker` | every role's screens and build files are cached for offline use | `8d0d9df` |
| `check:a11y` | 28 pages pass automated WCAG 2.1 A/AA checks | `d6430f6` |
| `check:offline` | the ANM's screens open with the server stopped | `8d0d9df` |
| `check:production` | the whole system in production mode, in a browser (34 steps) | `9b46664`, `0f36f36` |

Existing suites were extended:
- `verify:relay`: real restarts, the store file, catch-up after sign-in, patient record scoping.
- `verify:outbox`: a record queued during an upload goes up at once.
- `verify:cloud-records`: the access log, and restoring a replacement phone.
- `verify:access-api`: the restore endpoint is limited to the user's own facility.
- `verify:triage`: the rules-only path.
- `verify:csp`: no images from other sites.
- `verify:metrics`: the patient timeline and summary.
- `verify:production-mode`: the demo flow adds nobody.
- `verify:chat-provider`: the self-hosted model.

## 10. New settings

App build and relay (`.env.example`):

| Setting | Purpose |
|---|---|
| `NEXT_PUBLIC_DEPLOYMENT_MODE` | `production` builds without demo data or demo accounts |
| `NEXT_PUBLIC_SESSION_IDLE_MINUTES` | minutes before an idle screen locks (default 15) |
| `NALAMMESH_DEPLOYMENT_MODE` | `production` relay: no demo accounts |
| `NALAMMESH_BOOTSTRAP_ADMIN_PIN` / `_NAME` | the first Super Admin's PIN, used only while none exists |
| `NALAMMESH_RELAY_STORE_FILE` | where the relay keeps accounts and referrals (required in production unless Upstash is used) |

District service (`backend/.env.example`):

| Setting | Purpose |
|---|---|
| `NALAMMESH_AUTH_SECRET` | the same signing secret as the relay |
| `NALAMMESH_RELAY_URL`, `NALAMMESH_RELAY_CHECK`, `NALAMMESH_RELAY_CHECK_SECONDS` | ask the relay whether a user is still active; strict mode; how long the answer is reused |
| `API_DOCS` | `off` hides the API documentation |
| `MAX_REQUEST_BYTES` | largest request accepted (default 2 MB) |
| `CHAT_BASE_URL`, `CHAT_MODEL`, `CHAT_API_KEY` | a chatbot model the department hosts |
| `CHAT_RATE_PER_MINUTE`, `CHAT_RATE_PER_DAY`, `CHAT_GLOBAL_PER_DAY` | chatbot rate limits |
| `CHAT_REQUIRE_SIGN_IN` | chatbot for signed-in staff only |
| `CHAT_CLIENT_IP_HEADER` | the header a trusted proxy sets with the caller's address |
| `CHAT_MAX_CONTEXT_CHARS` | largest background text accepted with a question |

## 11. Files added and removed

**Added:**
- Patient safety and data:
  - `lib/analytics/patientTimeline.ts`
  - `lib/analytics/patientSummary.ts`
  - `lib/queue/stats.ts`
  - `lib/stock/movement.ts`
  - `lib/qr.ts`
  - `components/dashboard/FacilityTree.tsx`
- Privacy and security:
  - `lib/chat/redact.ts`
  - `backend/app/chat_guard.py`
  - `backend/app/hardening.py`
  - `lib/auth/idleLock.ts`
  - `components/auth/SessionLock.tsx`
  - `android/app/src/main/res/xml/data_extraction_rules.xml`
- Reliability:
  - `scripts/stamp-service-worker.mjs`
  - `lib/sync/restore.ts`
  - `components/shared/RestoreRecords.tsx`
- Production:
  - `backend/requirements-postgres.txt`
  - `docs/PRODUCTION_READINESS.md`
  - `docs/CHANGES.md`
- Tests:
  - `scripts/check-a11y.mjs`
  - `scripts/check-offline.mjs`
  - `scripts/check-production-flow.mjs`
  - `scripts/verify-chat-redaction.mts`
  - `scripts/verify-qr.mts`
  - `scripts/verify-service-worker.mts`
  - `scripts/verify-session-lock.mts`
  - `scripts/verify-stock.mts`
  - `scripts/fixtures/redaction-cases.json`
  - `backend/scripts/verify_chat_guard.py`
  - `backend/scripts/verify_hardening.py`
  - `backend/scripts/verify_postgres.py`

**Removed:**
- `components/dashboard/LiveMap.tsx`: unused, and it loaded third-party map tiles.
- `backend/api/__pycache__/index.cpython-314.pyc`: a compiled file that should never have been committed.

## 12. Not changed, and still to do

- **Licence:** unchanged. It still reserves all rights, so a government department cannot legally use the software until the team grants permission.
- **Not possible in code**, owned by the department or the team:
  - clinical validation of triage, whose model was trained on synthetic data;
  - CDSCO's view on whether triage is a medical device;
  - a CERT-In-empanelled security audit;
  - State Data Centre or MeitY-empanelled hosting;
  - DPDP Act decisions (the app records per-patient notice and consent since the 26 October update; the department confirms the legal basis and notice text);
  - ABDM certification (ABHA works only in the sandbox);
  - translation of the English-only staff screens;
  - device management for lost phones;
  - a supervised pilot.

  Each is described in [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md).
- **Known limitations of the software:**
  - Records still waiting in a lost phone's upload queue are lost with it.
  - Queue, stock and appointment entries are not restored to a replacement phone.
  - The district service's anonymous reporting endpoints are not yet fed by the app.
  - There is no audio or video consultation, by design.
  - There is no ambulance dispatch.

---

## Appendix: all commits, oldest first

| Commit | Change |
|---|---|
| `dfd1932` | Dependencies: clear the critical Capacitor and proxy-addr advisories |
| `7453be3` | Cloud assistant: size caps, rate limits, identifier redaction, staff-only mode |
| `9b88bf4` | Lock idle sessions; real queue figures; no backups or screenshots on Android |
| `d081281` | Screens state what the records say: no invented figures, events or doses |
| `58208b8` | Real QR wristbands; no demo patients in production; honest notifications |
| `9673290` | District service: access log, revocation, body limit, no-store, PostgreSQL |
| `d6430f6` | Accessibility: zero axe-core WCAG 2.1 A/AA violations on 28 pages, checked in CI |
| `fd1dd28` | Audit screen shows the district service's access log |
| `8d0d9df` | Offline: pre-cache each build's own files, so screens work with no signal |
| `ae7ecaf` | Relay keeps staff accounts and referrals across restarts |
| `070854a` | Triage slip says it is decision support; no invented waits or dose schedules |
| `c9a8169` | Docs: production readiness checklist; README, backend and handover brought up to date |
| `9c751e8` | Remove the unused map's stylesheet, packages and third-party tile allowance |
| `cd52704` | Admin can deactivate or re-post staff without resetting their PIN |
| `b141bbe` | District service describes itself accurately |
| `52ffab2` | Emergency referral uploads at once, not after the minute sweep |
| `8e9745a` | A device's first sign-in catches up on referrals already on their way |
| `3f9c167` | Pages appear without animation for users who ask for reduced motion |
| `9b46664` | check:production: the whole system in production mode, in a browser, in CI |
| `583b47b` | Patient records reach only the facilities that need them |
| `0f36f36` | A replacement phone restores its facility's records from the district service |
