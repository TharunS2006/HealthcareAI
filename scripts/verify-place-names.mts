/**
 * Place-name restoration check — `npm run verify:place-names`
 *
 * A device seeded by the generic build holds "Primary Health Centre — Block A"
 * where this build says "Primary Health Centre, Dhandarphal". lib/data/placeNames
 * puts the real names back. scripts/fixtures/generic-build-seed.json is that
 * build's own seed, generated with the clock frozen; this regenerates today's
 * seed at the same instant and checks:
 *
 *   1. RESTORED     every seeded record, run through restorePlaceNames, is
 *                   today's seed record, in every field of every store but
 *                   its times. The demo's sentences have been reworded since;
 *                   of those, it is the places they name that must match
 *   2. UNCHANGED    today's seed passes through untouched (same object), so
 *                   an up-to-date device writes nothing
 *   3. DEVICE-MADE  a referral made on the device gets its facility labels
 *                   mapped and nothing else; typed text keeps "Block A"
 *   4. EDITED       a facility the Super Admin renamed keeps the new name
 *   5. NO LEFTOVERS no generic place name is left anywhere in the result
 *   6. POSITIONS    a device seeded with the first, rough positions in Sangamner
 *                   gets today's, for its facilities and its seeded patients
 */

import './full-scope.mts';
import { readFileSync } from 'node:fs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/generic-build-seed.json', import.meta.url), 'utf8'));
Date.now = () => fixture.generatedAt;

const { restorePlaceNames, PLACE_NAME_STORES } = await import('../lib/data/placeNames');
const F = await import('../lib/data/facilities');
const R = await import('../lib/data/referralSeed');
const S = await import('../lib/data/resources');

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

const today: Record<string, any[]> = {
    facilities: F.FACILITY_NETWORK, patients: F.seedPatients(), queue: F.SEED_QUEUE, medicineStock: F.SEED_MEDICINES,
    diagnostics: F.SEED_DIAGNOSTICS, appointments: F.SEED_APPOINTMENTS, referrals: R.seedReferrals(), notifications: R.seedNotifications(),
    facilityResources: S.SEED_RESOURCES, maintenanceLog: S.SEED_MAINTENANCE,
};
const keyOf = (store: string, r: any) => (store === 'facilityResources' ? r.facilityId : r.id);
// Fields this build no longer writes, which records already on devices still carry
// and the app ignores. The generic build's seed has them; today's does not.
const RETIRED: Record<string, string[]> = {
    // A fixed "estimated wait" by triage colour that nothing measured (types/facility.ts).
    // Who waits: two of the five were on their way to another hospital at the same
    // time, and a third name opened someone else's record. Others wait now.
    queue: ['estimatedWaitMinutes', 'patientId', 'patientName', 'patientAge', 'patientGender'],
    // Fixed dates then; counted from the day the app is first opened now. The malaria
    // tablets stood under "Emergency".
    medicineStock: ['expiryDate', 'lastRestocked', 'category'],
};
// Times, counted back from now. Some patients had been registered after they were
// referred, and old visits fell at whatever hour the app was opened; both are put right.
const TIMES = new Set(['timestamp', 'identifiedDate', 'date', 'orderedAt', 'completedAt']);
// Sentences, whose wording may change from one build to the next. No other field may differ.
const SENTENCES = new Set([
    'reason', 'clinicalSummary', 'note', 'notes', 'text', 'message', 'injuryType', 'description',
    'chiefComplaint', 'testName', 'resultSummary', 'normalRange', 'diagnosis', 'detail', 'handoverInstructions',
]);
// Sample values corrected on 22 December 2026, old to new: ABHA numbers of 12 digits
// (they have 14), area codes of another district, batch codes made to one pattern, a
// strength of insulin the national list does not have, and names. A device seeded
// before keeps the old ones, which harm nothing; every other value must still match.
const CORRECTED: readonly (readonly [string, string])[] = [
    ['+91-7132-222108', '+91-241-0232108'], ['+91-7133-272022', '+91-2425-022722'], ['+91-7133-264100', '+91-2425-064100'],
    ['+91-7134-220033', '+91-2425-020335'], ['+91-7133-289122', '+91-2425-089122'], ['+91-9423-889911', '+91-2425-088991'],
    ['+91-9423-889922', '+91-2425-088992'],
    ['ABHA-9128-4421-8890', '91-4417-2093-6628'], ['ABHA-7741-2309-1123', '91-2085-7714-3906'],
    ['ABHA-3319-8802-9914', '91-6630-1842-5579'], ['ABHA-5520-1194-6632', '91-3958-0261-7743'],
    ['Sunita M. Devi', 'Savita Phatangare'],
    ['Paracetamol Tablets 500mg', 'Tab. Paracetamol 500 mg'], ['Amoxicillin Capsules 250mg', 'Cap. Amoxicillin 250 mg'],
    ['Iron & Folic Acid (IFA Large)', 'Tab. Iron and Folic Acid (IFA red)'], ['Oral Rehydration Salts (ORS) WHO Formula', 'Oral Rehydration Salts (ORS), WHO formula'],
    ['Metformin Tablets 500mg', 'Tab. Metformin 500 mg'], ['Human Insulin Regular (100 IU/ml Vial)', 'Inj. Insulin (soluble) 40 IU/ml'],
    ['Oxytocin Injection 5 IU/ml Ampoules', 'Inj. Oxytocin 5 IU/ml'], ['Artemether-Lumefantrine (ACT Kit)', 'Tab. Artemether and Lumefantrine (ACT)'],
    ['PCM-2024-88', 'PT24K118'], ['AMX-2024-12', 'AX4092'], ['IFA-2024-04', 'IFL-2317'], ['ORS-2025-01', 'OR25A06'],
    ['MET-2024-91', 'MTF41022'], ['INS-2024-03', 'B4387'], ['OXY-2024-77', 'OX2406B'], ['ACT-2024-55', 'ALU24077'],
];
const corrected = (v: unknown) => (typeof v === 'string' ? CORRECTED.reduce((text, [old, now]) => text.replaceAll(old, now), v) : v);
const PLACES = [...new Set(F.FACILITY_NETWORK.map(f => f.name.split(',').pop()!.trim()))];
const placesIn = (text: unknown) => PLACES.filter(place => String(text ?? '').includes(place));
const withoutRetired = (store: string, r: any) => {
    const retired = RETIRED[store] ?? [];
    return retired.length ? Object.fromEntries(Object.entries(r).filter(([k]) => !retired.includes(k))) : r;
};
// Clock times in notification text follow the machine's time zone; the fixture's
// were written in one zone and this may run in another.
const comparable = (v: unknown) => String(JSON.stringify(v)).replace(/\d{1,2}:\d{2} [ap]m/gi, 'hh:mm');

/** Leaf paths where two values differ, for a readable failure. */
function differences(a: any, b: any, path = ''): string[] {
    const field = path.split('.').pop() ?? '';
    if (TIMES.has(field)) return [];
    if (SENTENCES.has(field)) {
        const missing = placesIn(b).filter(place => !placesIn(a).includes(place));
        return missing.length === 0 ? [] : [`${path}: ${JSON.stringify(a)} does not name ${missing.join(', ')}`];
    }
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null)
        return comparable(corrected(a)) === comparable(b) ? [] : [`${path}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`];
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap(k => differences(a[k], b[k], `${path}.${k}`));
}

console.log('\n1. RESTORED');
check('the fixture covers every store the restoration handles',
    PLACE_NAME_STORES.every(s => Array.isArray(fixture.stores[s]) && fixture.stores[s].length > 0),
    PLACE_NAME_STORES.filter(s => !fixture.stores[s]?.length).join(', '));
for (const store of PLACE_NAME_STORES) {
    const diffs: string[] = [];
    for (const old of fixture.stores[store]) {
        const now = today[store].find(r => keyOf(store, r) === keyOf(store, old));
        if (!now) { diffs.push(`${keyOf(store, old)} is not in today's seed`); continue; }
        diffs.push(...differences(withoutRetired(store, restorePlaceNames(store, old)), withoutRetired(store, now), keyOf(store, old)));
    }
    check(`${store}: ${fixture.stores[store].length} generic records restore to today's seed`, diffs.length === 0, diffs.slice(0, 4).join(' | '));
}

console.log('\n2. UNCHANGED');
for (const store of PLACE_NAME_STORES) {
    const touched = today[store].filter(r => restorePlaceNames(store, r) !== r).map(r => keyOf(store, r));
    check(`${store}: today's seed passes through untouched`, touched.length === 0, touched.join(', '));
}

console.log('\n3. DEVICE-MADE');
const mine = {
    id: 'ref-device-1', fromFacilityId: 'sc-govindpur', fromFacilityName: 'Sub-Centre — Village 2',
    toFacilityId: 'dh-district', toFacilityName: 'District Hospital',
    reason: 'Snake bite near Block A market; family says the District Hospital is too far',
    timeline: [{ note: 'EMERGENCY referral to District Hospital', actor: { facilityName: 'Sub-Centre — Village 2' } }],
};
const mineOut: any = restorePlaceNames('referrals', mine);
check('facility labels are mapped', mineOut.fromFacilityName === 'Sub-Centre, Sawargaon Ghule' && mineOut.toFacilityName === 'District Hospital, Ahilyanagar'
    && mineOut.timeline[0].actor.facilityName === 'Sub-Centre, Sawargaon Ghule', JSON.stringify(mineOut));
check('what a worker typed is left as written', mineOut.reason === mine.reason && mineOut.timeline[0].note === mine.timeline[0].note, mineOut.reason);
check('the stored original is not mutated', mine.fromFacilityName === 'Sub-Centre — Village 2');
const patientOut: any = restorePlaceNames('patients', { id: 'p-device-9', village: 'Block A', tehsil: 'Block', district: 'District' });
check('a patient registered on the device keeps what was entered', patientOut.village === 'Block A' && patientOut.tehsil === 'Block', JSON.stringify(patientOut));

console.log('\n4. EDITED');
const generic = fixture.stores.facilities.find((f: any) => f.id === 'phc-bhamragad');
const edited: any = restorePlaceNames('facilities', { ...generic, name: 'PHC Dhandarphal (upgraded 24x7)' });
check('a renamed facility keeps its new name', edited.name === 'PHC Dhandarphal (upgraded 24x7)', edited.name);
check('…and its other generic fields are still restored', edited.tehsil === 'Sangamner' && edited.district === 'Ahilyanagar', `${edited.tehsil}, ${edited.district}`);

console.log('\n5. NO LEFTOVERS');
const GENERIC = /Block [AB]\b|Village [12]\b|ब्लॉक [अब]|गाव [१२]|Sub-Division|उपविभाग|AMB-[TEG]-|NK-PHC-01|"tehsil":"Block"|"district":"District"/;
const leftovers = PLACE_NAME_STORES.flatMap(store => fixture.stores[store]
    .map((r: any) => JSON.stringify(restorePlaceNames(store, r)).match(GENERIC)?.[0])
    .filter(Boolean).map((m: string) => `${store}: ${m}`));
check('no generic place name survives restoration', leftovers.length === 0, [...new Set(leftovers)].join(', '));
const inToday = PLACE_NAME_STORES.flatMap(store => today[store].map(r => JSON.stringify(r).match(GENERIC)?.[0]).filter(Boolean));
check("today's seed carries none either", inToday.length === 0, [...new Set(inToday)].join(', '));

console.log('\n6. POSITIONS');
const ROUGH: Record<string, [number, number]> = {
    'chc-etapalli': [19.333, 74.295], 'phc-bhamragad': [19.56, 74.15], 'phc-perimili': [19.43, 74.18],
    'sc-kothi': [19.51, 74.27], 'sc-govindpur': [19.48, 74.23],
};
const stillOut = Object.entries(ROUGH).filter(([id, [lat, lng]]) => {
    const now = F.FACILITY_NETWORK.find(f => f.id === id)!;
    const facility = restorePlaceNames('facilities', { ...now, location: { ...now.location, lat, lng } });
    const patient = F.seedPatients().find(p => p.registeredAtFacilityId === id);
    const home = patient && restorePlaceNames('patients', { ...patient, gps: { lat, lng } });
    return JSON.stringify(facility) !== JSON.stringify(now) || JSON.stringify(home) !== JSON.stringify(patient);
});
check('the five villages that moved are put right', stillOut.length === 0, stillOut.map(([id]) => id).join(', '));

console.log(failures === 0 ? '\nAll place-name checks passed.\n' : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);
