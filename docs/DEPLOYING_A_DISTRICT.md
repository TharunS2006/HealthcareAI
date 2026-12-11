# Deploying NalamMesh to another district

The district a build serves is read from one file,
[`config/district.json`](../config/district.json):

- the department's name, the government and the state;
- the district and sub-division;
- the programme name, its short tag and the station code;
- the nodal officer and the department's address;
- which state's official statistics to show;
- the facility list.

`lib/config/deployment.ts` and `lib/data/facilities.ts` read it, and the page
headers, footers, page metadata and policy pages take these names from
there. The file in the repository describes the evaluation district
(Sangamner sub-division, Ahilyanagar, Maharashtra).

## Steps

1. Copy `config/district.json` and edit it.
   - `deployment`:
     - `authority`, `government`, `programme`: text in English, Hindi and
       Marathi (`en`, `hi`, `mr`). All three are required and may not be blank.
     - `state`, `district`, `subDivision`, `nodalOfficer`, `authorityAddress`:
       `en`, `hi` and `mr` must all be present. They may be blank (a national
       deployment), but then blank in **all three** languages, and blank means
       `""`, not spaces.
     - `programmeShort` and `stationCode`: required text.
     - `statisticsState`: the state whose Rural Health Statistics the Command
       Center shows, spelt exactly as in `lib/data/official/rhs.json` (every
       state and union territory is there), or `""` for all-India figures.
   - `facilities`: one entry per facility:
     - `id`: lower-case letters, digits and hyphens, 2–40 characters, unique;
     - `name`, `nameMarathi` (optional), `type` (`SC`, `PHC`, `CHC`, `SDH` or `DH`),
       `district`, `tehsil`, `contact`, `operatingHours`;
     - `location` (`lat`, `lng` as JSON numbers, and `address`);
     - `staff`, `beds` (`total`, `occupied` as numbers), `services` and
       `equipment` (lists), `ambulanceAvailable` (a number);
     - `parentFacilityId`: the facility it refers up to. Required for every
       facility except a District Hospital, and it must be a higher tier.

   Ids are what records are filed under on devices, on the relay and on the
   district service: **never change or reuse an id once the district is live**,
   or records stop matching their facility. The evaluation file shows why:
   its ids (`sdh-aheri`, `chc-etapalli`, …) are left over from an earlier demo
   district and were kept when the names changed, so stored records still
   match.
2. Check it: `npm run verify:district-config` (the repository's file, plus
   self-tests that each check fires), or
   `npx tsx scripts/verify-district-config.mts path/to/your.json` for another
   file. If your ids are not the evaluation district's, it prints a NOTE: an
   evaluation build of your file then seeds no demonstration patients,
   referrals, stock or bed reports (it keeps the facility list and the demo
   accounts). A production build seeds none either way.
3. Build (`npm run build`) and deploy as in
   [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md) section 5.
   A later build that adds a facility adds it to an installed device once that
   device is running the new build. A facility a device already holds keeps
   the device's copy, so a changed name or contact in the file does not
   replace it there.
4. Create staff accounts at `/admin`, each posted to a facility id from the file.

**The build runs the check.** `npm run build` has a `prebuild` step,
`tsx scripts/verify-district-config.mts config/district.json`, so a broken file
stops the build. It reads local files only and needs no network. It covers
`npm run build`, `npm run cap:sync` (which calls it) and CI. It does **not**
cover `npm run apk`: `scripts/build-apk.sh` calls `npx next build` directly, so
run step 2 yourself before an APK build.

## What the check refuses

**Deployment section**
- `deployment` missing.
- `authority`, `government` or `programme` without non-empty `en`, `hi` and `mr`.
- `state`, `district`, `subDivision`, `nodalOfficer` or `authorityAddress`:
  a language missing, filled in some languages and blank in others, or blank
  written as spaces instead of `""`.
- `programmeShort` or `stationCode` missing or blank.
- `statisticsState` not text, or not a state in `lib/data/official/rhs.json`
  (a misspelling would otherwise quietly show all-India figures).

**Each facility**
- No id; an id not in the format above; an id used twice.
- `name`, `district`, `tehsil`, `contact`, `operatingHours` or
  `location.address` missing.
- Latitude outside 6–38 or longitude outside 68–98 (a box around India; it
  catches swapped coordinates), or either not a JSON number.
- `beds.total` or `beds.occupied` not a number of 0 or more, or more beds
  occupied than exist.
- `services` or `equipment` not a list; `staff` missing; `ambulanceAvailable`
  not a number of 0 or more. `null`, text such as `"19.09"` and `true` are not
  numbers.
- A `type` other than SC, PHC, CHC, SDH or DH.

**Referral structure**
- A facility other than a DH with no `parentFacilityId`.
- A parent id that is not in the file, or a parent that is not a higher tier.
- A chain of parents that does not end at a District Hospital (this catches
  loops).
- No District Hospital at all.

**Not checked:** `nameMarathi` (optional), `medicalOfficerInCharge`, `isOnline`,
the format of `stationCode`, whether a facility's `district` matches the
deployment's, more than one District Hospital (the teleconsult screen refers to
the first one listed), and language keys other than `en`, `hi` and `mr`. An id
written as a number is reported as "id missing".

## What is still Maharashtra-specific

A search of `app`, `components`, `lib`, `stores`, `types`, `public` and
`server` for Maharashtra, Ahilyanagar, Sangamner and Pemgiri (in Latin and
Devanagari) on 12 November 2026 found the following. Fix the first group
before a launch elsewhere.

**Seen by users of a production build**
- `public/manifest.json`: the installed app's `name` and `description` say
  "Govt of Maharashtra". This is the name shown when the app is installed.
- `stores/patientStore.ts`: the toast after a data reset says "Reset to
  Maharashtra Rural Benchmark Data".

**Behaviour tuned to the evaluation district**
- `lib/analytics/facilityMetrics.ts`: the road speeds and travel figures behind
  "travel burden avoided" were tuned to Sangamner's roads. Review them for
  another district's terrain.

**Demonstration data only (not loaded by a production build)**
- `lib/data/facilities.ts`: seed patients and the seed teleconsult.
- `lib/demoMode.ts`: generated demo patients and their village.
- `app/diagnostics/page.tsx`: the "nearest lab" column of the demo test
  catalogue.
- `app/teleconsult/page.tsx`, `app/opd/page.tsx`, `app/demo/simulation/page.tsx`:
  demo dialogue and the one-click demo patient.

**Migration data, comments and official data (leave as they are)**
- `lib/data/placeNames.ts` and `lib/db.ts`: they map place names already stored
  on devices to today's names, and are checked by `verify:place-names` and
  `verify:db-upgrade`.
- `lib/data/official/rhs.json`: official statistics rows for every state.
- `components/gov/MahaSeal.tsx`: a drawing of the state seal, imported nowhere.
- Comments and examples in `lib/config/deployment.ts`, `stores/facilityStore.ts`,
  `types/facility.ts` and `public/sw.js`.

Re-run the search before a launch:

    grep -rn "Maharashtra\|Ahilyanagar\|Sangamner\|Pemgiri\|महाराष्ट्र\|अहिल्यानगर" app components lib stores types public server

**Languages.** The interface is in English, Hindi and Marathi, and
`district.json`'s text fields carry exactly those three. Another state's
language needs adding to `lib/i18n.ts`, `lib/i18n.staff.ts`, the language
store and `district.json`, with clinical terms reviewed by a clinician. The
Hindi and Marathi staff-screen text is itself still an unreviewed draft
(`npm run verify:i18n-keys` reports the count).
