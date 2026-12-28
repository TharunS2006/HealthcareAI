# Deploying NalamMesh to another district

The district a build serves is read from one file,
[`config/district.json`](../config/district.json):

- the department's name, the government and the state;
- the district and sub-division;
- the programme name;
- the nodal officer and the department's address;
- which state's official statistics to show;
- how much of the app the district uses;
- the facility list.

`lib/config/deployment.ts` and `lib/data/facilities.ts` read it, and the page
headers, footers, page metadata, policy pages and grievance page take these
names from there. The file in the repository describes the evaluation district
(Sangamner sub-division, Ahilyanagar, Maharashtra).

## Steps

1. Copy `config/district.json` and edit it.
   - `scope`: `REFERRALS` for referrals, their outcomes and the registers, or
     `FULL` for OPD, queue, appointments, follow-up, teleconsultation, beds,
     stock and laboratory as well. Start with `REFERRALS`. With `FULL`, staff
     who already enter patients in a government app enter them twice.
   - `deployment`:
     - `authority`, `government`, `programme`: text in English, Hindi and
       Marathi (`en`, `hi`, `mr`). All three are required and may not be blank.
     - `state`, `district`, `subDivision`, `nodalOfficer`, `authorityAddress`:
       `en`, `hi` and `mr` must all be present. They may be blank (a national
       deployment), but then blank in **all three** languages, and blank means
       `""`, not spaces.
     - `statisticsState`: the state whose Rural Health Statistics the command
       centre shows, spelt exactly as in `lib/data/official/rhs.json` (every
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
3. Read "What is still Maharashtra-specific" below, and change what a reader of
   your build would see.
4. Build (`npm run build`) and deploy as in
   [`PRODUCTION_READINESS.md`](./PRODUCTION_READINESS.md) section 5. The app and
   the relay both read the file, so publish both from the same copy of it.
5. Create staff accounts at `/admin`, each posted to a facility id from the file.

**Once the district is live**, the relay's facility list is the one devices use:
the list in its own build, with every change a Super Admin has made at
`/admin` on top. Add, correct or retire a facility there, and every device has
it at its next sync, with no new build. To change it in the file instead,
publish the relay again as well: a new app build by itself adds a facility that
a device lacks, but does not replace one the device holds. A facility changed at
`/admin` keeps that change, whatever a later file says.

**The build runs the check.** `npm run build` has a `prebuild` step,
`tsx scripts/verify-district-config.mts config/district.json`, so a broken file
stops the build. It reads local files only and needs no network. It covers
`npm run build`, `npm run cap:sync` (which calls it) and CI; the scripts that
build the Android and iOS apps (`npm run apk`, `npm run ios:simulator`,
`npm run ios:archive`) check the file themselves.

## What the check refuses

**Scope**
- `scope` that is not `REFERRALS` or `FULL`. Left out, it is `REFERRALS`.

**Deployment section**
- `deployment` missing.
- `authority`, `government` or `programme` without non-empty `en`, `hi` and `mr`.
- `state`, `district`, `subDivision`, `nodalOfficer` or `authorityAddress`:
  a language missing, filled in some languages and blank in others, or blank
  written as spaces instead of `""`.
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

**Not checked:** `nameMarathi` (optional), `medicalOfficerInCharge`, whether a
facility's `district` matches the deployment's, more than one District Hospital
(the teleconsultation screen refers to the first one listed), and language keys
other than `en`, `hi` and `mr`. An id written as a number is reported as "id
missing".

## What is still Maharashtra-specific

A search of `app`, `components`, `lib`, `stores`, `types`, `public` and
`server` for Maharashtra, Ahilyanagar, Sangamner and Pemgiri (in Latin and
Devanagari), and for links to the State's own sites, found the following on
23 December 2026. Change the first group before a launch elsewhere.

**Seen by users of a production build**
- `lib/data/notices.ts`: the notices on the home page. Two of the five are about
  Maharashtra. They are announcements of 2026 and need keeping up to date anyway.
- `lib/data/documents.ts`: the official documents on the home page. One is the
  Maharashtra Right to Public Services Act, 2015.
- `components/public/Grievances.tsx`: the last step of the grievance page is
  Aaple Sarkar, Maharashtra's own portal. Name your state's.
- `lib/data/talukaMap.ts` and the place names in
  `components/public/FacilityMap.tsx`: the map of Sangamner taluka and
  Ahilyanagar district. A district none of whose facilities lies on it shows no
  map, and the lists stay as they are. To have a map, set your district and
  taluka in `scripts/generate-map.py`, which draws them from published village
  boundaries, run it, and change the names in the component.

**Behaviour tuned to the evaluation district**
- `lib/analytics/facilityMetrics.ts`: the road speed and the detour factor behind
  the travel time on the emergency page and the travel spared at the command
  centre were set for Sangamner's roads. Review them for another district's
  terrain.

**Demonstration data only (not loaded by a production build)**
- `lib/data/facilities.ts`, `lib/data/referralSeed.ts`: sample patients, referrals,
  stock and the sample teleconsultation.
- `lib/demoMode.ts`: generated sample patients and their village.
- `app/opd/page.tsx`, `app/demo/simulation/page.tsx`: the one-click sample
  patient and the two-user demonstration.

**Migration data, comments and official data (leave as they are)**
- `lib/data/placeNames.ts` and `lib/db.ts`: they map place names already stored
  on devices to today's names, and are checked by `verify:place-names` and
  `verify:db-upgrade`.
- `lib/data/official/rhs.json`: official statistics rows for every state.
- Comments and examples in `lib/config/deployment.ts`, `lib/audit/words.ts`,
  `lib/data/levels.ts`, `lib/pilot/metrics.ts`, `lib/utils/sentences.ts`,
  `components/brand/Mark.tsx`, `stores/facilityStore.ts`, `types/facility.ts` and
  `public/sw.js`.

Re-run the search before a launch:

    grep -rn "Maharashtra\|Ahilyanagar\|Sangamner\|Pemgiri\|महाराष्ट्र\|अहिल्यानगर\|संगमनेर" app components lib stores types public server

The words "taluka" and "tehsil" for a sub-division are written into the facilities
page and the map. A state that says "block" or "mandal" needs them changed there.

**Languages.** The interface is in English, Hindi and Marathi, and
`district.json`'s text fields carry exactly those three. In the code each
sentence is written once with its three languages side by side:
`say(english, hindi, marathi)`, from `lib/hooks/useSay.ts`. Another state's
language needs adding there, to `stores/languageStore.ts` and to
`district.json`, and then in every sentence; the clinical terms have to be
reviewed by a clinician. The Hindi and Marathi are themselves still unreviewed
drafts, and staff who use them are told so on the screen until
`lib/translationReview.ts` records a review. `npm run verify:translations` checks
that no sentence lacks a language.
