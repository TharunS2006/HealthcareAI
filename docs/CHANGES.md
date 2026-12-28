# NalamMesh — every change made for real-world readiness

This lists everything changed on branch `claude/exciting-goodall-3vpqgq`, compared with the default branch `new`: **21 commits, 138 files, about 7,000 lines added and 1,750 removed**, made on 10–11 October 2026. Each item names the commit that made it, so you can open the exact change with `git show <commit>`.

**Where this leaves the project.** The software side is done and tested end to end in production mode, but NalamMesh is **not yet cleared for real patients**. That needs approvals only the team and the health department can obtain: a licence, clinical validation, CDSCO, a CERT-In audit, government hosting and ABDM certification. See [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md). The licence file was **not** changed. It still reserves all rights, and changing it is the team's decision.

## Update, 28 December 2026 — only what a referral needs

The team asked whether anyone could use NalamMesh in real life. The honest answer was that it had five problems: no health worker had asked for it, it made them enter a patient twice, it needed the hospital to use it too, nobody can roll it out alone, and its AI did nothing. This update deals with the ones that code can.

**The hospital does not need the app**

- **It answers from the slip.** Any phone's camera opens the slip's QR code at `/reply`: "Can take the patient", "Arrived", "Admitted", "Treated and sent home" and so on, with no app and no account. The same page opens from the link in the text message. Code: `lib/referrals/replyLink.ts`, `app/reply/page.tsx`, `server/relay/slipReply.ts`.
- **Or on paper.** The printed slip has a part for the hospital to fill in and send back.
- **Or not at all.** The sending centre records what it was told by phone, by the family, on a visit or from the returned slip. Earlier a referral stayed "sent" for ever unless the hospital signed in and opened it.
- **What the hospital says itself and what someone was told stay apart.** A report never changes the hospital's own status or its beds, and every screen says where it came from. The lists, the district figures and the escalation clock go by both.
- **Who can answer.** Whoever holds the slip. The relay gives that person no name, phone number or address of the patient, and takes a limited number of replies. A reply that arrives before the referral waits at the relay.

**A patient is written down once**

- **Registers** (`/registers`): a month's referrals sent, received or in the district, with what became of each patient, to print for the file or save for a spreadsheet. Whether a printed register is accepted is for the Medical Officer to say.
- **The ABHA card.** The referral form takes the name, age, sex, phone and ABHA number from the card's QR code, and warns when the patient is already on the device.
- **Fewer boxes.** The referral form has the danger signs to tick, and asks for no reading that was not taken.

**The app is smaller**

- **`"scope": "REFERRALS"`** in `config/district.json` is the new default: referrals, their outcomes, the registers, the pre-arrival board, the command centre, facilities and emergency numbers. OPD, queue, appointments, follow-up, teleconsultation, beds, stock, laboratory and the assistant need `"FULL"`. Nothing was deleted, and records made in those screens are kept. Code: `lib/config/scope.ts`.
- **It claims nothing that nobody keeps a list of.** With no bed or staff list in use, the small app does not say that a bed is free, pick the hospital for the worker, name a ward or mark equipment as missing.

**There is no AI in triage**

- The neural network is gone (`lib/triage/model.ts`, TensorFlow.js). It had been trained on made-up samples labelled by the danger-sign rules, so it knew nothing that they did not, and it was never able to change a result. The rules decide alone, as they did before. Code: `lib/triage/rules.ts`.

**Fixed on the way:** the district service's pre-arrival board left out referrals sent by an older version of the app.

**Publish the relay and the app together.** An older relay refuses the new entry about what became of a patient.

**What code cannot fix, and this does not:** no health worker has used it, no clinician has reviewed its rules or its Hindi and Marathi, the health department has not approved it, and it cannot supply a doctor, a bed or an ambulance. The next step is to ask five health workers, before adding anything.

**Tests.** `npm run verify` has 68 suites; `verify:referral-outcome`, `verify:registers` and `verify:scope` are new. `check:slip-reply` is new: a nurse refers a patient, a phone with no account answers from the slip's QR code, and the nurse sees the answer, in real browsers with a relay. The browser checks run on the small app and on the full one.

## Update, 24 December 2026 — released under the Apache License 2.0

NalamMesh was "All rights reserved" until today. With the agreement of all six copyright holders it is now open source under the Apache License 2.0. Where an older entry below, or the summary above, says that all rights are reserved or that a licence is still needed, this entry replaces it.

- **`LICENSE`** is the official Apache 2.0 text, unmodified. **`NOTICE`** is new: the copyright holders, and the third-party material that keeps its own terms (the map boundaries under the ODbL, Leaflet's images, the Gradle wrapper, the State Emblem, the data.gov.in statistics, and the course reports in `docs/`, which have other authors as well).
- **The name and the logo are not licensed.** The README and the copyright policy say so.
- **The safety warning moved** from the old licence to a "Safety notice" in the README: not a certified medical device, and not for real patient care without the approvals in [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md). It is a notice, not a condition of the licence.
- **No separate licence to the department is needed.** The readiness document and the pilot papers say so, and `pilot/LICENCE_GRANT_DRAFT.md` is marked superseded. **Every other approval is still required:** clinical validation, CDSCO, the CERT-In audit, government hosting, data protection and ABDM.
- **The copyright policy in the app** (`/copyright`) asked for conditions that the Apache License does not. It now gives the software's licence first and keeps those conditions for information the department publishes. It is the first policy page in Hindi and Marathi as well as English; both are unreviewed drafts, and the page says that the English text prevails.
- **`CONTRIBUTING.md`** is new. `package.json`, `package-lock.json`, `CITATION.cff` and `.zenodo.json` name the new licence.

Nothing else in the app changed.

## Update, 23 December 2026 — three gaps in the emergency path closed

A review of the project as a judge would see it found three places where an emergency could be missed. Each is fixed here, with a test that failed before the fix.

**A complaint the app does not know is never routine**

- "बाळंतपणानंतर जास्त रक्तस्त्राव" (heavy bleeding after delivery), "श्वास घेता येत नाही" (cannot breathe), "Road accident, head injury" and "Burns on face and chest" came out Green when the readings were normal and no box was ticked. They now come out Red.
- **New danger signs, each with a box on the form:** a serious injury, a severe burn, and heavy bleeding or infection after a delivery, with a box for a delivery in the last 42 days. The signs already there know many more Hindi, Marathi and Roman-letter phrases.
- **A part of the complaint that is neither an everyday symptom nor a danger sign makes the patient at least Yellow,** and the slip quotes it, so words the lists lack are read by a person. Code: `lib/triage/complaint.ts`.
- **The beds, blood bank and specialists asked for** follow the same signs, so a Hindi or Marathi reason asks for what an English one does. Code: `lib/capacity/requirements.ts`.
- The phrases need a clinician who speaks Hindi and Marathi to review them, like the rest of the rules.

**A referral reaches the hospital with no network at either end**

- **The slip that travels with the patient carries the referral in a QR code.** The receiving facility scans it with the device's camera or a handheld scanner ("Scan referral slip" on Referrals), opens the referral and answers it, all offline. When either side finds signal the two copies join, and the sender's own words replace what the slip had to cut. Code: `lib/referrals/slip.ts`, `components/referrals/ScanSlip.tsx`.
- **A referral that has not been sent says so.** The triage slip used to say that an emergency referral had been raised while it still waited on the phone. It now says "Not sent yet", that the hospital does not know of the patient, and to phone them, with a call button and a text message ready to send that does not name the patient.
- The relay takes a slip's copy only from the facility it is addressed to, and marks it. A step that two devices recorded counts at the earlier of its two times, so a late "sent" no longer undoes the hospital's answer.

**The 10-minute escalation no longer needs an open app**

- **The relay runs the clock itself:** every 30 seconds on a facility's server, also for what fell due while it was off. The hosted relay runs it whenever a device asks for news, and on a schedule when no device is open. Code: `server/relay/clock.ts`.
- **The District Health Officer can be texted.** Set `NALAMMESH_DHO_ALERT_PHONES` and one message service (`server/relay/alerts.ts`): up to three texts, ten minutes apart, that name the referral and the hospital to phone but not the patient. One that fails is tried again. Without a service nobody is texted, and the relay's `/health` says `dhoAlerts: not configured`.
- A referral that reached the relay counts as sent even if the phone lost signal before recording it, and a phone whose clock is ahead cannot hold the ten minutes back.
- Devices no longer send the relay clock steps for referrals between other facilities. It refused them, with a red message on screen soon after sign-in.

**Tests.** `npm run verify` has 65 suites; `verify:referral-slip` and `verify:escalation` are new. The Android run on GitHub sometimes failed on the back button: on a slow start the emulator's own launcher hung, and Android's "isn't responding" box for it took the key. The run now turns those boxes off and checks that the app has the focus first.

## Update, 23 December 2026 — the published version joined with this one

The version on the website since 11 December 2026 had been uploaded from a computer with about a month of work that was not in this repository, while the updates of December below were on GitHub only. This update joins the two, so that neither is lost. The screens, the wording and the design are those of 22 December; what follows came from the published version and is now part of them.

**Any district, from one file**

- **`config/district.json`** holds the department's and district's names, the nodal officer, the address, which state's statistics to show and the facility list. The build checks it and stops on a broken file, for the website and for both apps. A district with its own facilities builds and starts without the demonstration data (`verify:other-district`). How to: [`DEPLOYING_A_DISTRICT.md`](./DEPLOYING_A_DISTRICT.md).
- **One facility list on every screen, kept by the relay.** A Super Admin adds, edits, retires or restores a facility at `/admin`; the relay takes it, and every device has it at its next sync. A change to the staff or facility list counts as saved only when the relay has taken it. When the relay cannot be reached, refuses or does not answer in time, the form stays open and says which. Code: `lib/facilities/directory.ts`, `stores/directoryStore.ts`, `stores/facilityStore.ts`.

**Triage**

- **Children of 5 to 17 are judged on limits for their age.** A seven-year-old with a pulse of 128 and 32 breaths a minute is not normal, though an adult's limits said so. The age and the "under five" box must agree.
- **A danger sign in the complaint of a patient with normal readings is not routine:** chest pain, signs of a stroke, heavy bleeding, a bite or poisoning, self-harm, a stiff neck with fever, difficulty in breathing. In English, Hindi and Marathi, by tick box or in the text; "no chest pain" is ignored.
- **"Could not be measured".** Oxygen level, blood pressure and breathing rate can each be marked so where there is no working instrument. The patient is still registered, the slip names the missing reading, and the result is never routine. Earlier a missing reading was counted as a healthy one.
- The rules decide; the model's opinion stands beside the result and never changes it. All of these limits still need a clinical committee.

**Records**

- **Two edits to one patient record are both kept.** When two centres change the same patient while out of touch, visits, flags and clinicians' reviews from both are kept, other fields come from the later copy, and a merge never lowers the urgency. The relay joins them the same way. Code: `lib/sync/patientMerge.ts`.
- **A device with a wrong clock** stamps its changes with the relay's time and tells its user that its date is wrong. The district service allows ten minutes (`NALAMMESH_CLOCK_TOLERANCE_SECONDS`), where the update of 21 December allowed five. Code: `lib/sync/clock.ts`.
- **A patient who is already registered** is found before a second record is saved: registration compares ABHA number, telephone, name, age, sex and village with the records on the device and asks whether it is the same person. "Different person" is always an answer. Code: `lib/patients/duplicates.ts`.
- **Six kinds of working records reach the district service:** queue tokens, appointments, medicine stock, laboratory orders, maintenance tickets, and the bed and equipment report. They share one address, `/api/v1/records/facility`, in place of the three of 21 December, and a replacement phone restores each kind for the roles that work with it.
- **Longer ids.** Patient ids carry 64 random bits and referral ids 40, so devices that cannot reach each other do not make the same one.
- **The countdown on the pre-arrival board** starts when the patient leaves, and there is none without a departure time.

**Sign-in and the servers**

- **PINs.** A new PIN has 6 to 8 digits and no pattern such as 111111 or 123456; an older one of 4 to 6 digits works until it is changed. Twenty wrong tries in a day lock an account for the day, and forty from one address stop that address for five minutes.
- **Tokens signed with a key pair** (`npm run auth:keygen`): the district service can then check a sign-in but not make one.
- **The relay** starts in production only with a TLS certificate, or behind a proxy that has one, and answers only its own web pages and those it is told to. It stores as a patient record only what has the shape of one. It checks every step of a referral it has not seen, so a step nobody was allowed to take is refused, whoever sends it.
- **The district service** starts in production only with its record key, the relay's address, named origins, the signing key and PostgreSQL. A facility writes only its own patients, referrals and records. The record key can be changed without stopping the service (`backend/scripts/seal_records.py`), and the database is upgraded by Alembic at each start. The device check-ins of 21 December are its third revision.
- **[`OPERATIONS_RUNBOOK.md`](./OPERATIONS_RUNBOOK.md)**: monitoring, backups, upgrades, keys, lost devices and incidents, for the department's IT team.

**Words on the screens**

- **Staff who read the app in Hindi or Marathi are told that the text is an unreviewed draft,** once above every page and again beside the danger signs, where the English name stands under each. The notice goes when a review is recorded in `lib/translationReview.ts`.
- **No promise the software does not keep.** `verify:honest-copy` reads the texts on the screens for claims that are not true of it, such as an ambulance sent by the app, and for telephone numbers that are not on the list of helplines.

**Found while joining them, and fixed**

- Queue entries had ids of 24 random bits, though the district service files every facility's together. They now have 64.
- A referral sent on to another hospital stayed on the first hospital's pre-arrival board at the district service. Code: `backend/app/main.py`.
- Registration did not ask for the telephone number, which the check for duplicates compares. It now does, and the number is optional.
- For an oxygen reading nobody took, the reason of an automatic referral, the list of returning patients and the referral SMS said "SpO2 0%". They no longer do.
- A list asked for while the device's records were locked was logged as a fault on the emergency page. It waits for the PIN.
- The database upgrade could not be written out as SQL for an administrator to review (`alembic upgrade head --sql`). It can.
- `npm run ios:simulator` and `ios:archive` did not check the district file, as the Android build did.
- A browser tab left open while a new version was published could end on a page of raw text at its next click, because Next.js opens a page's data file when it cannot use it. The service worker and `vercel.json` now send the reader to the page itself. Code: `pageBehind` in `public/sw.js`.

**Tests.** `npm run verify` has 63 suites, from the 48 of 22 December and the 15 that came with the published version, brought together. `verify:triage` loads its model before the first case, so it no longer fails on a slow machine. `check:production` has 46 checks. `check:ui` is new here: for a visitor and each of the six roles it opens every page, presses every button that is safe to press, and opens the page again in Hindi, in Marathi and at a phone's width.

## Update, 22 December 2026 — a tidier government portal

The team asked for an interface that looks professionally made and keeps its government-website style. Every screen, the wristband, the app icons and the launch screens were redrawn in that style. The triage rules, the referral steps, the roles, the storage and the network code work as before: where those files changed, it was their wording, except for the faults listed below.

**The design**

- **It follows the Government of India's own manual.** The typeface, the type sizes, the dark footer, the sticky menu, the header's tools and the footer's links come from the [Digital Brand Identity Manual, version 3.0](https://stqc.gov.in/sites/default/files/2025-06/DBIM%20Manual%20V%203.0.pdf) (January 2025), and the page furniture from GIGW 3.0: skip link, text size, high contrast, language, the way back to Home, last-updated date and website policies.
- **One frame on every page.** The tricolour line; a strip with the government's names and the reader's settings; the portal's name, with 108, 102 and 104 beside it for a visitor; one menu bar; and, for staff, a menu at the side under their place of posting. On a phone the menu opens from the header and the four screens a role uses most are along the bottom. The two notice bars became one.
- **The home page starts with what a citizen came for:** a search for a health facility, and under it the way from the village to the district hospital, with Sub-Centre, PHC, CHC, Sub-District Hospital and District Hospital as stations on one line, each with what it offers and the district's own. Beside the stations is a map with the same facilities on it. Down the side are the notices, the clinic days and a health calendar; below, the health schemes, links to the staff's screens and three official documents.
- **Registers instead of cards.** Coloured tiles, charts and cards inside cards became ruled tables and forms with numbered parts, as in a paper register. There is one kind of table. A navy bar marks the page's main register and a red bar what needs action now; everything else has a plain heading. On a phone a table drops the columns that do not fit and prints them under the name.
- **A facility opens where it is listed.** On the facilities page its address, who is in charge, the beds, ambulances and services open under its own row. On a computer the map stays in view beside the list.
- **What is urgent comes first.** The command centre opens with the referrals that need action and for how long each has waited, including an emergency whose ambulance is past its expected time. The pre-arrival board lists patients by urgency, each with what to prepare before they arrive, by name and without advice ("Resuscitation bay", "Radiant warmer, pre-warmed").
- **One typeface and one blue.** Noto Sans for English, Hindi and Marathi; navy for headings and controls; saffron only for "you are here". Red, yellow and green mean triage, and red also danger. `tailwind.config.ts` replaces Tailwind's palette and type sizes, so a stock class such as `bg-slate-100` does nothing.
- **The words of a health office.** "OPD Intake & Triage" is now "OPD registration", "Diagnostic Network" is "Laboratory", "Essential Medicines" is "Medicine stock", "4-Tier Health Centers" is "Health facilities", "Data Inspector" is "Data verification", and so on. Slogans and sentences that explained the screen are gone. The addresses did not change. A patient is an emergency, urgent or routine everywhere; red, yellow and green stay on the triage result and the wristband.
- **A new emblem.** The old mark was a red cross on white, which Indian law keeps for the medical service of the armed forces (Geneva Conventions Act, 1960, section 12). The new one is a mother, a health worker and a child, hand in hand under one thatched roof with fields in front, their bodies two triangles each as in the Warli wall paintings of Maharashtra. Its shapes are in `components/brand/Mark.tsx`; `scripts/generate-app-icons.py` reads them from there and draws the icons and launch screens for the website, Android and iOS.
- **Whose website it is.** The header still names the Government of Maharashtra and its Public Health Department. In an evaluation build a line under the menu on every page says that the patients and staff are fictional and that this is a student prototype, not an official government website. The State Emblem appears only in a production build.
- **Every screen is now in English, Hindi and Marathi**, including the referral and pre-arrival boards, the patient record, administration, audit and data screens, sign-in refusals, triage reasons, the restore offer and the lock screen, which were English only. `const say = useSay(); say(en, hi, mr)` keeps the three side by side in the code. The policy pages are in English. **The Hindi and Marathi were machine-written and nobody has reviewed them.** A language cell and a clinician must do so before real use (`PRODUCTION_READINESS.md`, gap 9).
- **Shared parts instead of a style per page.** Page headings, sections, figures, fields, choices, dialogs and tags are in `components/ui/`; the header, menus and footer in `components/shell/`; each role's menu in `lib/nav.ts`.

**New on the pages**

- **A map of the health facilities,** on the home page and beside the list on the facilities page: Sangamner taluka with its villages, and the whole district small in the corner for the District Hospital. Each facility stands where its village is and opens its record. The lines come with the app, so the map works offline and no map server learns what was looked up. The boundaries are from [Indian Village Boundaries](https://github.com/datameet/indian_village_boundaries) by DataMeet, which are those of the 2001 census, under the Open Database License (ODbL); the map names its source, as the licence asks. A deployment should put the department's own boundaries in their place. Code: `components/public/FacilityMap.tsx`, `scripts/generate-map.py`.
- **Notices,** on the home page: five announcements about health in Maharashtra and India during 2026, each with its date, who issued it and a link to the government page it was published on. They are fixed in the app, so someone has to keep them current. Code: `lib/data/notices.ts`.
- **Health calendar,** on the home page: the next observances from the Union health ministry's [calendar of important health days](https://aam.mohfw.gov.in/download/document/e7ab4f530a1456960d5e1828f1119122.pdf), and the free antenatal check-up on the 9th of every month. Code: `lib/data/healthDays.ts`.
- **Official documents,** on the home page: the [Charter of Patients' Rights and Responsibilities](https://clinicalestablishments.mohfw.gov.in/sites/default/files/2023-06/3181.pdf), the [essential medicine list for Sub-Centres and PHCs](https://qps.nhsrcindia.org/sites/default/files/2022-03/Essential%20Medicine%20List%20HWC%2C%20SHC%20and%20PHC%20%20%20-.pdf) and the [Maharashtra Right to Public Services Act, 2015](https://www.indiacode.nic.in/handle/123456789/19708). Code: `lib/data/documents.ts`.
- **Grievance redressal** names whom to go to at each level, and ends with the State's own [Aaple Sarkar portal](https://grievances.maharashtra.gov.in/en).
- **The patient record** shows a registration number that the OPD page's search finds, the consent with a button to record it while it is pending, the vital signs in one ruled block, and the case history with one line for each visit.
- **State figures** give the population norm beside each count of facilities.
- **The sample data has appointments,** so the appointment register is not empty in a demonstration.

**Wrong facts, corrected**

- **Five health facilities were not where their villages are.** Pemgiri, Sawargaon Ghule, Dhandarphal, Jawale Baleshwar and Sakur were placed roughly, between 3 and 20 km out, so the distances shown for a referral were wrong too. They and the sample patients now stand in the village they are named after. A device that opened the app before is corrected at the next start. Code: `lib/data/facilities.ts`, `lib/data/placeNames.ts`; `verify:place-names` checks both.
- **The Tele-MANAS helpline is 14416** ([Directorate General of Health Services](https://dghs.mohfw.gov.in/national-mental-health-programme.php)). The app printed 14477 in three places. The numbers are now in one file, `lib/data/helplines.ts`.
- **The privacy policy said that a patient's record leaves the device only with a referral.** Every saved record goes to the district service, and so do the OPD queue, appointments and medicine stock. The policy now says so, in a table of what is sent, why and to whom.
- **The command centre no longer shows targets nobody set:** an 85% completion target and a 30-minute waiting norm had no source.
- **Sample data:** the ABHA numbers have the real 14-digit form, and the facilities' phone numbers have the right area codes. They go on with a 0, which no number in India does, so a call made from the demonstration reaches nobody. The same was done with the sample patients' numbers, which could have been somebody's. Their complaints are now in a patient's words and the referral notes as short as staff write them. A browser that opened the demonstration before keeps its old sample records until the demonstration data is reset.

**Faults found and fixed on the way**

- **The exported health record invented an ABHA number** for a patient without one, and gave 0 for readings nobody took. Both are now left out. Code: `lib/fhir.ts`.
- **Token numbers could start again at 1** when the registration page was opened or reloaded before the queue page, giving two patients one number.
- **The preparation list asked for warmed IV fluids because of a high fever.** For a fever it now asks for IV fluids without the warming. Code: `lib/care/equipment.ts`.
- **A name in the sample OPD queue opened another patient's record,** and some sample patients were waiting at one facility and admitted at another on the same day. The sample records now agree from page to page. Code: `lib/data/facilities.ts`.
- **A medicine that expired after its last movement still read as in stock.** It now reads "Expired". Code: `lib/stock/movement.ts`.
- **A medicine both below its minimum and near its expiry** was counted only as below minimum. It is now in both lists and carries both tags. Code: `lib/stock/movement.ts`.
- **Dates looked different from one browser to the next,** because the browser wrote them: "11 Sep" on an iPhone, "11 Sept" in Chrome. A page built with one and opened in the other is drawn twice. The app now writes every date and time itself, in the three languages. Code: `lib/utils/time.ts`.
- **Follow-up:** the filters always said 6, 2, 2 and 2, whatever the list held.
- **Pre-arrival board:** the time to arrival was counted from the referral, not from when the patient left.
- **Laboratory:** the nearest facility for a test was a fixed text with a wrong distance and, in Hindi and Marathi, a facility in another district. It is now worked out from the signed-in facility. Code: `lib/lab/tests.ts`.
- **Teleconsultation:** some buttons did nothing, and one said it had saved a note that it had not. They are gone.
- **High-risk patients** at the command centre were described by their last visit, even after they had been registered again for something else. Code: `lib/analytics/patientSummary.ts`.
- **Two-user demonstration:** the emergency clock said "Escalated" even when the referral was answered in time.
- **The assistant** sent nurses to a page their role cannot open, left PMJAY out of its answer about PMJAY, and could not answer some of the questions it suggests. It now answers all of them, in the three languages. Code: `lib/chat/knowledgeBase.ts`, `lib/chat/retrieve.ts`.
- **Small phones:** on a 360 px screen, a common Android width, the emergency button covered the portal's name, and several tables and tab rows ran off the side. Every page now fits a 360 px screen in the three languages. At 320 px, or with larger text, two tables scroll inside their own frame.

**Tests.** Lint, the type check, the 48 `verify:*` suites and the browser checks were run on the finished version: accessibility (WCAG 2.1 AA on 42 pages and tabs), offline use (11 screens), the apps' web view (`check:app-shell`) and the production flow (45 checks). All pass but one. On the machine used, `verify:triage` cannot train its model in the 4 seconds the suite allows, and the code before this update misses the same limit there; CI's machines are fast enough. New checks cover the registration number, the health calendar, the corrected sample data, the facilities' positions, dates and times (`verify:dates`) and every question the assistant suggests; `check:app-shell` now also opens the app in a browser that writes dates its own way. The two browser checks that measure contrast no longer measure a message half way through its fade. The Android app test opens the app only once the system has heard of its installation; heard later, the newest Android starts an open app anew, which now and then failed the test, before this update too.

**Before and after:** [home page](./screenshots/2026-12-22-home.jpg), [command centre](./screenshots/2026-12-22-command-centre.jpg), [patient record](./screenshots/2026-12-22-patient-record.jpg), [on a phone](./screenshots/2026-12-22-phone.jpg).

## Update, 21 December 2026 — the three known data gaps

The readiness document listed three gaps that code could close: records not yet sent were lost with a lost phone, the District Health Officer's totals were counted on their own phone from whatever it held, and records on a device were stored in plain text. This update closes all three as far as code can. Two questions in the plan were still open for the team, so a default was chosen for each, and a third default came up on the way. They are marked **Default** below, and each can be changed with one setting. A second agent then reviewed the finished change for safety, twice: once when it was built and again after the first fixes. What both reviews found is fixed in the items below and summed up at the end. Like the October update, this section is not split by commit.

**Records not yet sent, and a lost phone**

- **Queue tokens, medicine stock and appointments now reach the district service.** Before, only patients and referrals went through the upload outbox, so a facility's queue, stock and bookings existed on one phone. They now go through the same outbox to `POST /api/v1/records/queue`, `/stock` and `/appointments`: each change is queued under an id of its own, the newer change wins, and an older copy from a phone that was offline never replaces a newer one. Only the facility's own staff, or a district-wide role, may file a record under a facility. A record whose body names another facility, or that would move to another facility, is refused. Code: `lib/sync/outbox.ts`, `lib/sync/cloudRecords.ts`, `backend/app/main.py`.
- **A replacement phone restores them.** Restore records now brings back queue tokens, stock and appointments as well as patients, for the kinds the signed-in role manages: all three for a Medical Officer, none for an ANM, who restores patients only. The phone takes the district's copy only where it lacks the record, or holds an older copy with no change of its own waiting to upload, and it checks again at the moment it saves each one, so a restore never overwrites work that has not been sent, even work done while the restore was running. Code: `lib/sync/restore.ts`, `lib/db.ts`, `components/shared/RestoreRecords.tsx`.
- **Phones check in, so a quiet phone is noticed while it can still be found.** Every 15 minutes, and soon after anything changes, a signed-in device tells the district service how many records it is still holding (records the service refused count too), since when, whether its records are encrypted, and whether the relay holds a recovery copy of its key. "Since when" is the time the oldest of them first had a change waiting; editing the record again does not reset it. These are counts and times only, never a record (`POST /api/v1/devices/heartbeat`), so a device checks in while its records are locked too. Each check-in must carry a random secret of the device's own: the service refuses a check-in without one, keeps the secret's hash from the first check-in, and refuses (409) a check-in in that device's name with any other secret, so nobody can make a quiet phone look healthy. A device whose secret is refused, such as one that lost its stored secret but kept its id, takes a new id and secret and checks in again. Two copies of one browser profile restored from one backup share both, and report as one device: the service cannot tell them apart. A device row stored before secrets were required can be claimed only by staff of that device's facility or a district role, and a district office's row only by a district role. A new devices panel on the Medical Officer's facility resources screen and on the DHO's command centre lists each device, quiet devices still holding records first. A device that has not checked in for `NALAMMESH_DEVICE_QUIET_HOURS` (default 24) while holding records is shown in red. A device that cannot encrypt, and an encrypted one with no recovery copy at the relay, are shown too. Code: `lib/sync/heartbeat.ts`, `components/shared/DevicesPanel.tsx`, `backend/app/district.py`.
- **The person holding the phone is told.** When the oldest unsent record is older than `NEXT_PUBLIC_UNSENT_WARN_HOURS` (default 12; 0 turns it off), every screen shows how many records exist on this phone only and asks the worker to find signal. It shows counts only, never which patients. The same bar says when stored records could not be opened (damaged, or sealed with a key the device no longer holds): such a record is now kept as it is and left out of the lists, where before one bad record emptied the whole list. A queued upload that will not open is marked so beside its ciphertext: it is not counted as waiting, here or in the "waiting to upload" figure, does not stop the device being started over, and its record's upload status reads "unknown", never "uploaded". A restore skips a patient whose stored copy will not open instead of stopping or writing over it. Code: `lib/sync/unsentWarning.ts`, `components/shared/UnsentWarning.tsx`, `lib/db.ts`.
- **A phone whose clock runs fast no longer wins every edit.** The district service keeps the newer copy of a record by the change time the phone sent. A time more than five minutes ahead of the service's own clock is now filed as the time it arrived, so a phone set to next year cannot fix its copy in place. A phone whose clock runs slow still loses to copies with later times; setting phones' clocks from the network is the fix for that. Code: `backend/app/main.py`.
- **Not built:** sending records from one phone to another nearby with no network. The plan kept it for a pilot that finds long offline stretches. A phone lost before it ever reached the relay or the district service still loses what it held; the check-ins and the warning make that visible and rarer, not impossible.

**District totals**

- **The DHO's figures now come from the district service.** A new `GET /api/v1/district/overview` (needs `analytics:view`, access-logged) computes every figure on the command centre from all the records devices have uploaded: patients, triage mix, high-risk, open and in-transit referrals, completion, danger signs, queue, medicine stock and maternal follow-up, plus per-facility totals and device check-ins. Only counts leave the service, never a name or a record. Before, `/district/summary` and `/scorecard` read tables the app never fed, and the phone counted what it held. Code: `backend/app/district.py`, `lib/hooks/useDistrictOverview.ts`, `app/dashboard/page.tsx`.
- **The screen says where each figure came from.** The panels read "District service" with the time of the newest record the service holds, which says when it last heard from the district, not that nothing is missing. If the service cannot be reached, the screen shows its last answer, marked with its time. While the service is first being asked, or if it has never answered, the screen counts the device's own records and says that a DHO's device usually holds only the patients the district acts on, so those counts may be low and lean towards urgent cases. A new panel lists each facility's totals at the service, with the records its devices still hold.
- **The service and the phone count the same way.** The rules are written twice, in Python for the service and in TypeScript for the fallback (`lib/analytics/districtFigures.ts`). A new suite, `verify:district-overview`, runs both on the same records (the seed data, edge cases, an empty district and a rounding case) and fails if any figure differs.
- **Default: a DHO's phone keeps only the patients that need district action.** Before, every DHO device held every identified patient in the district. Now the relay sends a DHO, and other district-wide roles, only a patient who has ever been RED, ever been flagged high-risk, or ever been referred. Once sent, a patient stays in scope even after treatment, so the DHO's record does not vanish mid-follow-up. The totals no longer need the rest on the phone. `NALAMMESH_DISTRICT_DEVICE_RECORDS=all` on the relay restores the old behaviour. A DHO device that already holds every patient keeps them until its app data is cleared once; nothing is deleted from a phone automatically. Code: `server/relay/app.ts`.

**On-device encryption**

- **Default: browsers on shared clinic PCs are in scope, so records are encrypted on every device.** Patients, referrals, queue tokens, appointments, diagnostics, notifications and the upload outbox are stored as AES-GCM ciphertext in IndexedDB, each bound to its store and id. The key exists in memory only while someone is signed in: signing out, closing the tab or reloading forgets it, and the PIN opens the records again. Existing plain records are encrypted the first time the records are opened. A reading stored as "not a number" or infinity comes back as itself; plain JSON would have turned it into null, which a check such as SpO₂ below 90 reads as 0. `NEXT_PUBLIC_DEVICE_ENCRYPTION=off` stops new devices from being encrypted; a device that already is keeps working. Code: `lib/security/vault.ts`, `lib/db.ts`.
- **Who can open them.** A copy of the key, locked with a key derived from the staff member's PIN (PBKDF2-SHA256, 310,000 rounds), is kept only for the person who set the device up and for staff posted at the device's facility, the same rule the relay already uses for PIN hashes. Anyone else, such as a DHO or a visitor from another facility, opens the records online. A colleague who has a copy can open them for someone who has none; after five wrong colleague PINs the device waits five minutes, and reloading the page does not reset the count. If every PIN on a device is forgotten, the device asks the relay, which holds the only key to a recovery copy sealed on the device (P-256 ECDH with HKDF and AES-GCM). The relay opens it only for signed-in staff of that facility or a district role, logs each use and limits how often it can be tried (`POST /api/vault/recover`).
- **The relay's recovery key.** It is derived from `NALAMMESH_VAULT_ESCROW_SECRET`. A production relay now refuses to start without it, or with the sign-in secret in its place, because the district service holds the sign-in secret and must not be able to make the recovery key. Outside production it falls back to the sign-in secret. To rotate it, the old value goes in `NALAMMESH_VAULT_ESCROW_SECRET_PREVIOUS` (comma-separated, so no secret may contain a comma): the relay still opens copies sealed to the old key, and each device re-seals its copy to the new one the next time its records are open with signal. Until it does, the devices panel still counts it as having a recovery copy, which opens only while the old value stays listed. A production relay never used the sign-in secret's key, and the district service can make it, so it opens a copy sealed to that key only if the sign-in secret is listed there on purpose. The relay prints its public key at start. A device seals its recovery copy only to a key it fetched over HTTPS or from the same machine, or to the one pinned in the build with `NEXT_PUBLIC_VAULT_ESCROW_KEY`, and works out the key's id itself instead of taking the relay's word. A production Android or iOS build whose relay is on plain HTTP elsewhere, such as a clinic LAN, now refuses to build without the pinned key, because its devices would otherwise make no recovery copy at all. Code: `server/relay/app.ts`, `server/relay/mode.ts`, `scripts/vault-escrow-pin.mts`.
- **Default: an evaluation build shares the key with every demo role.** The evaluation build's data is fictional and every demo account signs in with the public PIN. A copy of the key bound to one person protects nothing there, and it would lock every other role tried on the same browser out of the records. So an evaluation build also keeps the key under a fixed, public demonstration secret: any demo role opens the records on any browser, and they are still encrypted at rest. A production build never makes that copy, and opens nothing an evaluation build made. If the same address served an evaluation build before, the device's key also has copies for the demo accounts, made under the public PIN, so the production build opens it for nobody: not with the shared copy, a demo account's copy, a colleague or the relay. It removes the accounts the evaluation build left (its demo roster and any made on the evaluation relay) the first time it opens, and its lock screen offers only to start the device over, once the relay has checked the user's PIN; that clears the demonstration records, stock, bed reports and maintenance tickets. An evaluation build served afterwards never adds its public copy to a production build's key. A production relay signs in only an app that says it is a production build (403 otherwise), so an evaluation build, including one from before this change, cannot be used with real staff accounts even by mistake. Code: `lib/security/vault.ts`, `lib/db.ts`, `lib/auth/signIn.ts`, `server/relay/app.ts`.
- **A device nobody can open can be started over.** A device set up by a DHO and handed to a facility, moved to another facility, or one whose every PIN is lost would otherwise stay locked for good. The lock screen now says who can open it, and offers the other ways in (below) only after the user has typed their own PIN, never over an idle lock; none of them unlocks a locked session. Starting over clears the device and sets it up for the signed-in user. It is offered to the device's own facility's staff and to district roles, never to a visitor from another facility (a device a district office set up has no facility yet, so the first facility's staff to start it over claim it), and only while no active colleague posted at that facility can open the records instead, nothing on the device is waiting to reach the district service (and, in a production build, no lab order is kept only on it), and no other tab of the app on the same browser has the records open. The waiting count is checked again inside the same database transaction that clears it. In a production build the device also drops the PIN hashes the relay would not have sent the new user, as it does when it signs in. The device's catch-up points are reset, so the relay sends its recent records again and Restore records brings back the rest. Code: `lib/db.ts` (`startDeviceOver`), `lib/security/vault.ts`, `components/auth/SessionLock.tsx`.
- **After a PIN change.** A copy made with the old PIN does not open with the new one. The lock screen now offers "Your previous PIN": the old PIN opens the old copy once, and the new PIN gets a copy of its own. Five wrong tries sign the user out. The old PIN cannot reopen a locked session: where the device knows the account's current PIN, any other PIN is refused before the copy is tried; where it does not, the relay checks the PIN first. With no signal, the device's own copy may then open the records after a reload, as it is the only proof there is, but it never unlocks a session that locked while idle.
- **Nothing that arrives while the records are locked is lost or silent.** A referral that reaches a locked device cannot be stored, so the device does not move its catch-up point past it, and asks the relay again as soon as the records are opened. Its alert is held in memory meanwhile, as type, priority and time only, with no message, and the lock screen counts it. An emergency still sounds: at once if the page has been touched since it loaded, and otherwise at the first touch, because browsers allow no sound before one. Once the records open, the alert is shown without sounding a second time. A load or a save that finishes after the records have locked no longer puts what it read back into memory. Until the stored referrals are loaded, nothing is pushed to the relay and a copy from the mesh is judged against the stored one, so a change made offline is neither skipped nor overwritten. Code: `lib/referrals/transport.ts`, `stores/referralStore.ts`, `components/referrals/ReferralRuntime.tsx`, `components/notifications/NotificationToaster.tsx`.
- **A deactivated account cannot open the records.** Its copy of the key is removed, unless it is the last copy on the device. Two deactivations that arrive together are handled one after the other, so neither counts the other's copy and both are not removed. A recovery copy at the relay does not count for this, because the relay's key may have changed or the relay may be out of reach for days, and unsent records may exist nowhere else. The lock screen refuses that account's PIN either way; a colleague or the relay must open the records instead.
- **The lock screen keeps emergency calls one tap away**, with buttons for 108 (ambulance) and 102 (maternal and child transport), in English, Hindi and Marathi, so a locked phone never stands between a worker and an ambulance.
- **Honest limits.** A PIN is 4 to 6 digits, so someone who copies a device's storage can still try every PIN offline, as they already could against the PIN hash kept for offline sign-in. What changes is that opening the storage no longer shows the records. A hardware-backed key (the Android Keystore) would close the offline guess and is **not built here**. The page that is open and unlocked can read everything, as it must to show it. A browser without Web Crypto, such as one opening the app over plain HTTP on a LAN, cannot encrypt: the device says so in its check-in, and the devices panel shows it. A relay reached over plain HTTP sends a recovered key back unencrypted, as sign-in already sends its token, so use HTTPS wherever the network is not trusted. An emergency that reaches a page nobody has touched since it loaded sounds only at the first touch; a system notification would sound sooner, and the app does not send one. A browser without Web Locks cannot tell for certain that another tab has the records open; the device then marks a start-over in local storage, and other tabs stop using their key until it is done, or for two minutes if the tab doing it closes half-way. Serve the production build at its own address, never where an evaluation build has run: the production build opens none of what the evaluation build left and removes its accounts, but the evaluation build's audit entries and any facility-list edits stay until the browser's data for the site is cleared. The district overview reads every uploaded record on each request, which suits a taluka pilot but will need summary tables at district or state scale.

**The safety review.** A second agent, working on its own, reviewed the finished change for safety and reproduced each problem with a script. It found four serious problems: changes made offline could be skipped or overwritten after a reload with the records locked; an emergency alert reaching a locked device was silent and uncounted; a device could be left locked for good (set up by a district officer and handed to a facility, or its only PIN reset with no recovery copy); and a deactivated account's last copy of the key could be removed while the relay's copy could no longer be opened after a secret change. It also found that each edit reset a record's unsent age, one unreadable record emptied whole lists, a restore could overwrite an edit made while it ran, a fast phone clock won every edit, and anyone could check in as another device, plus smaller points: the colleague-PIN limit reset on reload, "not a number" readings came back as null, the dashboard's labels overstated what they showed, and the documents claimed more than the code did. All are fixed as described above. The reviewer's reproductions now show the fixed behaviour, and the tests below check each fix.

**The second safety review.** The same kind of review, run again on the fixed change, found ten more problems. The help panel on the lock screen could unlock a session that had locked when idle, without its PIN. Two deactivations arriving together could each count the other's copy of the key, leaving none. A device could be started over while another tab still had the records open, so that tab kept writing with the old key. A check-in without a secret was still accepted, and a device whose secret was lost could never check in again. A production build removed an evaluation copy left in the browser only in some cases, and an evaluation build, which keeps the key under the public secret, could sign in to a production relay and so come to hold real records. Staff of another facility could start a device over, even while a colleague posted there could open it, and the device kept PIN hashes the relay would not have sent them. A queued upload that would not open blocked starting over and stopped a restore, and its record read as uploaded. Where the device held no PIN hash, a mistyped PIN was tried against its own copy before the relay. And an emergency that reached a page nobody had touched was silent, then sounded twice once the records opened. Smaller points: a load that finished after a lock refilled memory, a production relay opened copies sealed to the sign-in secret's key on its own, and the documents did not say that previous secrets cannot contain commas or that a recovery copy may be sealed to a key that has been rotated. All are fixed as described above, each with a test, except two that run only in a browser: the lock-screen panel, which has no automated test yet, and the sound, which was checked with a script against a simulated browser.

**A third check.** A fresh agent then checked the second round of fixes, with a script for each finding. It found nothing serious, one medium problem and six small ones. The medium one: a production build served where an evaluation build had run removed the shared copy of the key but kept the demo accounts' copies, made under the public PIN, so that PIN still opened the records, including real ones written afterwards. The small ones: an old district-office phone's row could be claimed by any facility's check-in; the relay trusted an app that did not say which build it was; with no signal and no PIN hash, a changed PIN could still unlock an idle-locked session through the device's own copy; unreadable uploads were still counted in the "waiting to upload" figure; a start-over mark left by a closed tab shut other tabs out for two minutes even with Web Locks; and the documents overstated three things (how a refused check-in secret comes about, who may claim a district office's device, and the relay's build check). All are fixed as described above, each with a test. CI, whose newer Node has Web Locks of its own as browsers do, also caught that a tab still holding the key could not start the device over, because it asked for the lock before the browser had let go of its own hold; that is fixed too, and the vault suite now runs every section with Web Locks (a stand-in where Node has none).

**Tests.** `npm run verify` has four new suites, 46 in all: `verify:vault` (120 checks: sealing, PIN and colleague copies, recovery and a rotated relay key, a deactivated account and two at once, a pinned relay key, starting over and who may, another tab open, the evaluation build and a production build after it, unreadable uploads, alerts held while locked, a load after a lock), `verify:facility-sync` (59 checks: queueing, sending, races, newer-wins, restore, roles, check-ins and a refused secret, the warning), `verify:district-overview` (the parity test above) and the backend's `verify:facility-records` (including check-ins with no secret, a wrong one, device rows from before secrets, and future-dated changes). `verify:relay` now checks the DHO's action-only scope in both modes, that a production relay refuses to start without a recovery secret of its own, and that it signs in only a production build, `verify:production-mode` that a production build removes the accounts an evaluation build left, and `verify:access-api` checks that each new endpoint refuses a request with no sign-in. `check:a11y` and `check:offline` now lock every signed-in screen and open the records with the PIN, and run axe-core on the lock screen for each role. `check:production` now checks that a record is encrypted at rest, that the DHO's totals come from the district service and its devices panel lists the devices, that a revoked session is refused by the service, that a deactivated user's PIN no longer opens the records, and that the replacement phone's restored records are encrypted.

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
  - Records still waiting in a lost phone's upload queue are lost with it. (Narrowed on 21 December: phones now report what they hold, and staff are warned early. See the update at the top.)
  - Queue, stock and appointment entries are not restored to a replacement phone. (Fixed on 21 December.)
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
