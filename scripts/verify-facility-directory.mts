/**
 * One facility list on every screen — `npx tsx scripts/verify-facility-directory.mts`
 *
 * OPD's automatic RED referral and /emergency used to route against the list
 * bundled in the build while the referral form routed against the device's
 * stored list, so two referral paths on one device could send the same patient
 * to different places. And a rebuild that added a facility never reached a
 * device that already had a list. This checks:
 *
 *   1. TOP-UP       on open, a bundled facility missing from the device is added;
 *                   a stored facility the Super Admin edited is kept, even after
 *                   the demo patients are cleared; a stored one the build no
 *                   longer lists stays; a save before the list loads keeps the
 *                   whole list in the store
 *   2. ONE LIST     the directory gives the stored list once loaded, the bundled
 *                   list before; referralChoices, which OPD, /emergency and the
 *                   referral form all call (section 3), routes on that list
 *   3. SOURCE       nothing under app/ or components/ reads FACILITY_NETWORK (or
 *                   its old aliases) or the raw stored list; the three referral
 *                   paths call referralChoices with useFacilities(), not
 *                   referralTargets directly; no screen or store defaults to a
 *                   demonstration facility id
 *   4. DEMO TABLE   every facility id the demonstration seed names is in
 *                   DEMO_FACILITY_TYPES with its tier, so the check that skips the
 *                   demo where it does not fit cannot drift from the seed
 */

import './full-scope.mts';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const print = console.log.bind(console);
for (const level of ['info', 'warn', 'error'] as const) console[level] = () => {};
let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) print(` PASS ${label}`);
    else {
        failures += 1;
        print(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DB = await import('../lib/db');
const F = await import('../lib/data/facilities');
const { useFacilityStore } = await import('../stores/facilityStore');
const { facilityById, facilityName, getFacilities, referralChoices } = await import('../lib/facilities/directory');
const { availabilityFor, defaultReferralTarget, referralTargets } = await import('../lib/capacity/availability');
const { requirementsFor } = await import('../lib/capacity/requirements');
const { FACILITY_NETWORK } = F;

async function fresh(): Promise<void> {
    await DB.closeDB();
    globalThis.indexedDB = new IDBFactory();
}

print('\n1. TOP-UP');
{
    await fresh();
    const db = await DB.getDB();
    check('a new device gets the whole bundled list', (await db.count('facilities')) === FACILITY_NETWORK.length);
    // A device installed before the build added this facility (simulated by removing it),
    // one facility the Super Admin renamed, and one this build no longer lists.
    const added = FACILITY_NETWORK.find(f => f.type === 'PHC')!;
    const edited = FACILITY_NETWORK.find(f => f.type === 'SC')!;
    await db.delete('facilities', added.id);
    await db.put('facilities', { ...edited, name: 'Sub-Centre renamed by the Super Admin', contact: '+91-11111-11111' });
    await db.put('facilities', { ...edited, id: 'sc-closed-2025', name: 'A Sub-Centre this build no longer lists' });
    check('(the device has its patients, so no first-open seeding runs)', (await db.count('patients')) > 0);
    await DB.closeDB();

    const reopened = await DB.getDB();
    const back = await reopened.get('facilities', added.id);
    check('a bundled facility the device did not have is added on open', JSON.stringify(back) === JSON.stringify(added));
    const kept = await reopened.get('facilities', edited.id);
    check('a stored facility the Super Admin edited is kept, not overwritten by the bundled one', kept?.name === 'Sub-Centre renamed by the Super Admin' && kept?.contact === '+91-11111-11111', kept?.name);
    check('a stored facility the build no longer lists is not deleted', Boolean(await reopened.get('facilities', 'sc-closed-2025')));
    check('nothing else changed in the list', (await reopened.count('facilities')) === FACILITY_NETWORK.length + 1);

    // Clearing the patients re-runs the first-open demo seed, which used to write
    // the bundled list over the stored one.
    await DB.clearAllPatients();
    await DB.closeDB();
    const again = await DB.getDB();
    check('after the demo patients are cleared and re-seeded, the edit is still kept', (await again.count('patients')) > 0 && (await again.get('facilities', edited.id))?.name === 'Sub-Centre renamed by the Super Admin');
    check('…and the list is the same size', (await again.count('facilities')) === FACILITY_NETWORK.length + 1);

    // The admin screen saving before the store has loaded used to leave the store
    // holding that one facility, and every screen would have routed against it.
    useFacilityStore.setState({ facilities: [] });
    await useFacilityStore.getState().saveFacility({ ...edited, name: 'Saved before the list loaded' });
    check('a facility saved before the list has loaded leaves the whole list on screen, not that one facility',
        getFacilities().length === FACILITY_NETWORK.length + 1 && facilityName(edited.id) === 'Saved before the list loaded', String(getFacilities().length));
    useFacilityStore.setState({ facilities: [] });
    await fresh();
}

print('\n2. ONE LIST');
{
    useFacilityStore.setState({ facilities: [] });
    check('before the stored list loads, screens get the bundled list, not an empty one', getFacilities() === FACILITY_NETWORK);
    // The device's list differs from the bundle: the Sub-Centre now refers up to the
    // other PHC (an edit), and the district added a CHC.
    const sc = FACILITY_NETWORK.find(f => f.type === 'SC')!;
    const otherPhc = FACILITY_NETWORK.find(f => f.type === 'PHC' && f.id !== sc.parentFacilityId)!;
    const stored = [
        ...FACILITY_NETWORK.map(f => (f.id === sc.id ? { ...f, parentFacilityId: otherPhc.id } : f)),
        { ...FACILITY_NETWORK.find(f => f.type === 'CHC')!, id: 'chc-added-later', name: 'CHC added after install' },
    ];
    useFacilityStore.setState({ facilities: stored });
    check('once loaded, screens get the stored list', getFacilities() === stored);
    check('facilityById reads the stored entry', facilityById(sc.id)?.parentFacilityId === otherPhc.id && facilityName('chc-added-later') === 'CHC added after install');
    check('…and falls back to the bundled entry for an id the stored list lacks', facilityById(FACILITY_NETWORK[0].id, [])?.id === FACILITY_NETWORK[0].id && facilityName('no-such-facility', []) === 'no-such-facility');

    const unreported = (id: string) => availabilityFor(id, undefined, [], [], Date.now());
    const emergency = requirementsFor({ reason: 'Obstetric emergency — eclampsia', priority: 'EMERGENCY', vitals: { spo2: 94, heartRate: 118, isPregnant: true, injuryType: 'eclampsia' } });
    const origin = facilityById(sc.id, getFacilities());
    // OPD, /emergency and the referral form all call referralChoices with the
    // useFacilities() list (section 3 checks their source). Here: the helper
    // routes on the device's list, by default and when handed it.
    const byDefault = referralChoices(emergency, origin, unreported).suggested?.facility.id;
    const handed = referralChoices(emergency, origin, unreported, getFacilities()).suggested?.facility.id;
    check('referralChoices sends the patient to the facility above on the device\'s list', byDefault === otherPhc.id && handed === otherPhc.id, `${byDefault} / ${handed}`);
    const bundled = defaultReferralTarget(referralTargets(emergency, FACILITY_NETWORK.find(f => f.id === sc.id)!, FACILITY_NETWORK, unreported), FACILITY_NETWORK.find(f => f.id === sc.id)!)?.facility.id;
    check('(the bundled list would have sent the patient elsewhere — the split OPD and /emergency had)', bundled === sc.parentFacilityId && bundled !== byDefault, bundled);
    check('a facility added to the device\'s list is a destination the referral paths can offer',
        referralChoices(emergency, facilityById(otherPhc.id), unreported).options.some(o => o.facility.id === 'chc-added-later'));
    check('no origin, no destinations', referralChoices(emergency, undefined, unreported).options.length === 0 && referralChoices(emergency, undefined, unreported).suggested === undefined);
    useFacilityStore.setState({ facilities: [] });
}

print('\n3. SOURCE');
{
    const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
    const screens = [...files(join(ROOT, 'app')), ...files(join(ROOT, 'components'))];
    const offenders = (pattern: RegExp) => screens.filter(p => pattern.test(readFileSync(p, 'utf8'))).map(p => relative(ROOT, p));
    const bundled = offenders(/\bFACILITY_NETWORK\b|\bHOSPITALS\b|getRecommendedHospital|lib\/data\/hospitals/);
    check('nothing under app/ or components/ reads the bundled list directly', bundled.length === 0, bundled.join(', '));
    const raw = offenders(/useFacilityStore\(\s*\w+\s*=>\s*\w+\.facilities\s*\)|\{[^}]*\bfacilities\b[^}]*\}\s*=\s*useFacilityStore\(\)/);
    check('no screen reads the raw stored list (empty until it loads)', raw.length === 0, raw.join(', '));
    for (const path of ['app/opd/page.tsx', 'app/emergency/page.tsx', 'components/referrals/NewReferralForm.tsx']) {
        const src = readFileSync(join(ROOT, path), 'utf8');
        check(`${path} routes with referralChoices over useFacilities(), not referralTargets`,
            /useFacilities\(\)/.test(src) && /referralChoices\(/.test(src) && !/\breferralTargets\b|\bdefaultReferralTarget\b/.test(src));
    }
    const demoIds = Object.keys(F.DEMO_FACILITY_TYPES).map(id => id.replace(/-/g, '\\-')).join('|');
    const defaults = [...screens, ...files(join(ROOT, 'stores'))]
        .filter(p => new RegExp(`(useState(<[^>]*>)?\\(|selectedFacilityId:\\s*)[^)\\n]*'(${demoIds})'`).test(readFileSync(p, 'utf8')))
        .map(p => relative(ROOT, p));
    check('no screen or store defaults to a demonstration facility id', defaults.length === 0, defaults.join(', '));
}

print('\n4. DEMO TABLE');
{
    const { seedReferrals } = await import('../lib/data/referralSeed');
    const { SEED_USERS } = await import('../lib/auth/users');
    const { SEED_RESOURCES, SEED_MAINTENANCE } = await import('../lib/data/resources');
    const named = new Set<string>([
        ...F.seedPatients().map(p => p.registeredAtFacilityId ?? ''),
        ...seedReferrals().flatMap(r => [r.fromFacilityId, r.toFacilityId]),
        ...SEED_USERS.map(u => u.facilityId ?? ''),
        ...F.SEED_QUEUE.map(q => q.facilityId),
        ...F.SEED_MEDICINES.map(m => m.facilityId),
        ...F.SEED_DIAGNOSTICS.map(d => d.facilityId),
        ...SEED_RESOURCES.map(r => r.facilityId),
        ...SEED_MAINTENANCE.map(m => m.facilityId),
        F.SEED_TELECONSULT.initiatingFacilityId,
    ].filter(Boolean));
    const missing = [...named].filter(id => !(id in F.DEMO_FACILITY_TYPES));
    check('every facility the demo seed names is in DEMO_FACILITY_TYPES', missing.length === 0, missing.join(', '));
    const wrongTier = Object.entries(F.DEMO_FACILITY_TYPES).filter(([id, type]) => FACILITY_NETWORK.find(f => f.id === id)?.type !== type).map(([id]) => id);
    check('…each with the tier this build lists it at', wrongTier.length === 0, wrongTier.join(', '));
    check('this build carries the demo', F.demoSeedProblem() === null, String(F.demoSeedProblem()));
    check('a list that moves a demo facility to another tier does not', /sc-kothi \(SC\)/.test(F.demoSeedProblem(FACILITY_NETWORK.map(f => (f.id === 'sc-kothi' ? { ...f, type: 'PHC' as const } : f))) ?? ''));
}

print(failures === 0 ? '\nverify:facility-directory — one facility list on every screen\n' : `\n${failures} facility-directory check(s) failed\n`);
process.exit(failures === 0 ? 0 : 1);
