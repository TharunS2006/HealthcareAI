/**
 * Another district builds and starts — `npx tsx scripts/verify-other-district.mts`
 *
 * docs/DEPLOYING_A_DISTRICT.md says: copy config/district.json, put in your own
 * facilities, rebuild. The evaluation demo's patients and referrals are written
 * for the demonstration district's facility ids, and they used to be built at
 * import and throw on any id they did not find — so a district with its own ids
 * could not load a single page, the device database or the relay.
 *
 * This runs the app's own modules against scripts/fixtures/other-district.json,
 * a valid DH → SDH → CHC → PHC → SC chain that shares no id with the demo. The
 * swap is real: each check runs in a child tsx process whose tsconfig maps
 * `@/config/district.json` (the import lib/data/facilities.ts and
 * lib/config/deployment.ts make) to the fixture, so every module that reads the
 * district reads the fixture. Once as an evaluation build, once as production:
 *
 *   1. SWAP         the facility list and the deployment names are the fixture's;
 *                   no demo id is in the list; the fixture passes the config check
 *   2. IMPORT       every module that read the demo seed at import loads; the seed
 *                   builders still refuse when called directly (so the guards matter)
 *   3. DEVICE       the database opens (twice) with the fixture's facilities and no
 *                   demo patient, referral, queue, stock, lab order, notification or
 *                   bed report; evaluation keeps the demo accounts and logs one
 *                   warning; production seeds nothing else and warns about nothing
 *   4. RESET        evaluation resets to the facility list and accounts; production
 *                   refuses
 *   5. RELAY        createRelay starts; an evaluation relay logs once that it has no
 *                   demo referrals, a production relay says nothing about them
 */

import './full-scope.mts';
// Used only by the child probe; harmless in the parent.
import 'fake-indexeddb/auto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const FIXTURE = join(ROOT, 'scripts', 'fixtures', 'other-district.json');
const SENTINEL = 'other-district probe finished';

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

const probeMode = process.env.NALAMMESH_OTHER_DISTRICT_PROBE;
if (probeMode === 'evaluation' || probeMode === 'production') await probe(probeMode);
else runBoth();

/** Parent: one child per build mode, each with the fixture swapped in for config/district.json. */
function runBoth(): void {
    const dir = mkdtempSync(join(tmpdir(), 'nalammesh-other-district-'));
    const tsconfig = join(dir, 'tsconfig.json');
    // An exact path beats the "@/*" wildcard, as in TypeScript's own resolution.
    writeFileSync(tsconfig, JSON.stringify({
        extends: join(ROOT, 'tsconfig.json'),
        compilerOptions: { baseUrl: ROOT, paths: { '@/config/district.json': [FIXTURE], '@/*': ['./*'] } },
    }));
    try {
        for (const mode of ['evaluation', 'production'] as const) {
            console.log(`\n=== ${mode.toUpperCase()} BUILD, fixture district ===`);
            const run = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), '--tsconfig', tsconfig, SELF], {
                cwd: ROOT,
                encoding: 'utf8',
                env: { ...process.env, NALAMMESH_OTHER_DISTRICT_PROBE: mode, NEXT_PUBLIC_DEPLOYMENT_MODE: mode },
                timeout: 120_000,
            });
            process.stdout.write(run.stdout ?? '');
            if (run.stderr?.trim()) process.stdout.write(`  (stderr)\n${run.stderr}`);
            // A child that crashed before its last check must not pass by printing nothing.
            check(`${mode}: the probe ran to the end with every check passing`, run.status === 0 && (run.stdout ?? '').includes(`${SENTINEL} (${mode}): 0 failed`),
                `exit ${run.status}${run.error ? `, ${run.error.message}` : ''}`);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    console.log(failures === 0 ? '\nverify:other-district — another district builds and starts\n' : `\n${failures} other-district check(s) failed\n`);
    process.exit(failures === 0 ? 0 : 1);
}

/** Child: the app's modules, loaded with the fixture as config/district.json. */
async function probe(mode: 'evaluation' | 'production'): Promise<void> {
    const print = console.log.bind(console);
    // What the code under test logs is evidence here, not noise.
    const warnings: string[] = [];
    console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };
    console.info = () => {};
    console.error = (...args: unknown[]) => { warnings.push(`error: ${args.map(String).join(' ')}`); };
    const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };

    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { deployment: { district: { en: string } }; facilities: { id: string }[] };
    const fixtureIds = fixture.facilities.map(f => f.id);

    print('\n1. SWAP');
    const F = await import('../lib/data/facilities');
    const { DEPLOYMENT } = await import('../lib/config/deployment');
    const { PRODUCTION } = await import('../lib/config/mode');
    const { districtConfigProblems } = await import('../lib/config/districtConfigProblems');
    check(`the build is ${mode}`, PRODUCTION === (mode === 'production'));
    check('the facility list is the fixture\'s', JSON.stringify(F.FACILITY_NETWORK.map(f => f.id)) === JSON.stringify(fixtureIds), F.FACILITY_NETWORK.map(f => f.id).join(','));
    check('the deployment names are the fixture\'s', DEPLOYMENT.district.en === fixture.deployment.district.en, DEPLOYMENT.district.en);
    check('no demonstration facility id is in the list', Object.keys(F.DEMO_FACILITY_TYPES).every(id => !fixtureIds.includes(id)));
    const configProblems = districtConfigProblems(fixture);
    check('the fixture passes the district config check', configProblems.length === 0, configProblems.join('; '));
    check('the demo check names what is missing', /sc-kothi \(SC\)/.test(F.demoSeedProblem() ?? ''), String(F.demoSeedProblem()));

    print('\n2. IMPORT');
    const R = await import('../lib/data/referralSeed');
    const loaded: string[] = [];
    for (const [name, load] of [
        ['lib/data/placeNames', () => import('../lib/data/placeNames')],
        ['lib/facilities/directory', () => import('../lib/facilities/directory')],
        ['lib/chat/knowledgeBase', () => import('../lib/chat/knowledgeBase')],
        ['lib/demoMode', () => import('../lib/demoMode')],
    ] as const) {
        try { await load(); loaded.push(name); } catch (error) { check(`${name} loads`, false, String(error)); }
    }
    check('lib/data/facilities, lib/data/referralSeed and every module reading them load', loaded.length === 4, loaded.join(', '));
    check('the seed builders still refuse an unknown facility when called directly', throws(F.seedPatients) && throws(R.seedReferrals) && throws(R.seedNotifications));
    check('no seeded patient record page is prerendered', F.demoPatientRouteIds().length === 0);
    const { getFacilities, referralChoices } = await import('../lib/facilities/directory');
    const { availabilityFor } = await import('../lib/capacity/availability');
    const { requirementsFor } = await import('../lib/capacity/requirements');
    const sc = getFacilities().find(f => f.type === 'SC');
    const choice = referralChoices(requirementsFor({ reason: 'Severe pre-eclampsia', priority: 'EMERGENCY' }), sc, id => availabilityFor(id, undefined, [], [], Date.now()));
    check('a referral from the fixture Sub-Centre goes to its own PHC', choice.suggested?.facility.id === sc?.parentFacilityId, choice.suggested?.facility.id);

    print('\n3. DEVICE');
    const DB = await import('../lib/db');
    const { SEED_USERS } = await import('../lib/auth/users');
    const demoStores = ['patients', 'referrals', 'queue', 'medicineStock', 'diagnostics', 'notifications', 'facilityResources', 'maintenanceLog'];
    for (const pass of ['first open', 'reopened']) {
        let opened = false;
        try {
            const db = await DB.getDB();
            opened = true;
            const count = (store: string) => db.count(store as never);
            const facilities = await db.getAll('facilities');
            check(`${pass}: the device holds the fixture's facilities`, JSON.stringify(facilities.map(f => f.id).sort()) === JSON.stringify([...fixtureIds].sort()), facilities.map(f => f.id).join(','));
            const demo = [];
            for (const store of demoStores) if ((await count(store)) > 0) demo.push(`${store}: ${await count(store)}`);
            check(`${pass}: no demonstration record of any kind`, demo.length === 0, demo.join(', '));
            const users = await count('users');
            if (mode === 'evaluation') check(`${pass}: the demo accounts are kept, so someone can sign in to try the build`, users === SEED_USERS.length, String(users));
            else check(`${pass}: no demo account`, users === 0, String(users));
        } catch (error) {
            check(`${pass}: the database opens`, opened, error instanceof Error ? `${error.name}: ${error.message}` : String(error));
        }
        await DB.closeDB();
    }
    const skipped = warnings.filter(w => w.includes('demonstration records not seeded'));
    if (mode === 'evaluation') {
        check('one warning says why no demonstration records were seeded, not one per open', skipped.length === 1, String(skipped.length));
        check('…naming the missing facilities', skipped.some(w => w.includes('sc-kothi')));
    } else {
        check('production warns about no demonstration records: it never looks for them', skipped.length === 0, skipped.join(' | '));
    }

    print('\n4. RESET');
    let resetError: unknown = null;
    try { await DB.resetToDefaultSeed(); } catch (error) { resetError = error; }
    const db = await DB.getDB();
    if (mode === 'evaluation') {
        check('the demo reset completes', resetError === null, String(resetError));
        check('…to the fixture facilities and the demo accounts, with no demo records', (await db.count('facilities')) === fixtureIds.length && (await db.count('patients')) === 0 && (await db.count('referrals')) === 0 && (await db.count('users')) === SEED_USERS.length);
    } else {
        check('the demo reset refuses in production', resetError !== null);
        check('…and wrote nothing', (await db.count('patients')) === 0 && (await db.count('users')) === 0);
    }
    await DB.closeDB();

    print('\n5. RELAY');
    const { createRelay } = await import('../server/relay/app');
    const { MemoryStore } = await import('../server/relay/store');
    const logs: string[] = [];
    let relayError: unknown = null;
    try {
        createRelay({ store: new MemoryStore(), secret: null, demoAccounts: mode === 'evaluation', log: message => { logs.push(message); } });
    } catch (error) { relayError = error; }
    check('the relay starts', relayError === null, String(relayError));
    const noDemo = logs.filter(l => l.includes('no demonstration referrals'));
    if (mode === 'evaluation') check('an evaluation relay says once that it has no demonstration referrals', noDemo.length === 1, String(noDemo.length));
    else check('a production relay says nothing about demonstration referrals', noDemo.length === 0);

    const unexpected = warnings.filter(w => !w.includes('demonstration records not seeded'));
    check('nothing else was logged as a warning or an error', unexpected.length === 0, unexpected.join(' | ').slice(0, 400));
    print(`\n${SENTINEL} (${mode}): ${failures} failed`);
    process.exit(failures === 0 ? 0 : 1);
}
