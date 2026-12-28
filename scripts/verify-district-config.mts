/**
 * Checks config/district.json — the one file a deployment edits to serve another
 * district — before it is built into the app. A wrong parent id or a swapped
 * latitude/longitude would otherwise surface as a referral that goes nowhere.
 * The rules are lib/config/districtConfigProblems.ts, which the relay applies
 * to each facility the Super Admin publishes.
 *
 *   npm run verify:district-config            (the file in the repository, plus
 *                                              a self-test that each check fires)
 *   npx tsx scripts/verify-district-config.mts path/to/other.json
 *                                              (that file only; `npm run build`
 *                                              runs this on config/district.json
 *                                              as its prebuild step, so a broken
 *                                              file stops the build — local file
 *                                              reads only, no network)
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { districtConfigProblems } from '../lib/config/districtConfigProblems';
import { scopeProblems } from '../lib/config/districtConfigProblems';
import { demoSeedProblem } from '../lib/data/facilities';

// The rules live in lib/config, where the relay and the Super Admin's form use
// them too; re-exported for anything that imported them from here.
export { districtConfigProblems };

const isMain = process.argv[1]?.endsWith('verify-district-config.mts');
if (isMain) {
    const path = resolve(process.argv[2] ?? 'config/district.json');
    const config = JSON.parse(readFileSync(path, 'utf8'));
    const problems = districtConfigProblems(config);
    // The build this runs before may set its own (lib/config/scope.ts).
    if (process.env.NEXT_PUBLIC_APP_SCOPE) problems.push(...scopeProblems(process.env.NEXT_PUBLIC_APP_SCOPE, 'NEXT_PUBLIC_APP_SCOPE'));
    let failed = problems.length;
    const check = (name: string, ok: boolean) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed += 1; };
    check(`${path} has no problems${problems.length ? `:\n  ${problems.join('\n  ')}` : ''}`, problems.length === 0);
    // Not a problem: another district's list need not carry the demonstration
    // district's facilities. Said so the deployer knows what an evaluation build shows.
    const listed = Array.isArray(config.facilities) ? config.facilities.filter((f: unknown) => f && typeof f === 'object') : [];
    const demo = demoSeedProblem(listed);
    if (demo) console.log(`NOTE an evaluation build of this file seeds no demonstration records: ${demo}. Production builds seed none anyway.`);

    // The checker itself must catch what it claims to (only for the repository's file).
    if (!process.argv[2]) {
        const clone = () => JSON.parse(JSON.stringify(config));
        const expect = (name: string, mutate: (c: ReturnType<typeof clone>) => void, pattern: RegExp) => {
            const c = clone(); mutate(c);
            check(`catches ${name}`, districtConfigProblems(c).some(p => pattern.test(p)));
        };
        const child = config.facilities.findIndex((f: { parentFacilityId?: string }) => f.parentFacilityId);
        expect('a misspelt scope', c => { c.scope = 'full'; }, /scope: must be one of REFERRALS, FULL/);
        expect('a duplicate id', c => { c.facilities[1].id = c.facilities[0].id; }, /used twice/);
        expect('a parent that does not exist', c => { c.facilities[child].parentFacilityId = 'nope-01'; }, /not a facility in this file/);
        expect('swapped latitude and longitude', c => { const l = c.facilities[0].location; [l.lat, l.lng] = [l.lng, l.lat]; }, /not a latitude in India/);
        expect('an unknown tier', c => { c.facilities[0].type = 'CLINIC'; }, /type must be one of/);
        expect('no district hospital', c => { for (const f of c.facilities) if (f.type === 'DH') f.type = 'SDH'; }, /no district hospital/);
        expect('a referral loop', c => { const dh = c.facilities.find((f: { type: string }) => f.type === 'DH'); dh.type = 'SC'; dh.parentFacilityId = c.facilities[child].id; }, /does not end at a district hospital|not a higher tier/);
        expect('more beds occupied than exist', c => { c.facilities[0].beds.occupied = c.facilities[0].beds.total + 1; }, /occupied ≤ total/);
        expect('a missing Marathi programme name', c => { delete c.deployment.programme.mr; }, /deployment\.programme\.mr/);
        expect('an empty facility list', c => { c.facilities = []; }, /non-empty/);
        expect('a missing Hindi state name', c => { delete c.deployment.state.hi; }, /deployment\.state: needs en, hi and mr/);
        expect('a district named in one language only', c => { c.deployment.district.mr = ''; }, /deployment\.district: filled in some languages/);
        expect('a department address blank in one language', c => { c.deployment.authorityAddress.hi = ''; }, /deployment\.authorityAddress: filled in some languages/);
        expect('an unknown statistics state', c => { c.deployment.statisticsState = 'Atlantis'; }, /statisticsState: "Atlantis" is not a state/);
        expect('an id with capitals or spaces', c => { c.facilities[0].id = 'DH District'; }, /id must be lower-case/);
        expect('a facility with no contact number', c => { delete c.facilities[0].contact; }, /contact missing/);
        expect('a facility with no address', c => { c.facilities[0].location.address = ''; }, /location\.address missing/);
        expect('a non-hospital with no parent', c => { delete c.facilities[child].parentFacilityId; }, /only a district hospital may have no parentFacilityId/);
        expect('a longitude outside India', c => { c.facilities[0].location.lng = 120; }, /not a longitude in India/);
        expect('a latitude written as text', c => { c.facilities[0].location.lat = String(c.facilities[0].location.lat); }, /not a latitude in India/);
        expect('a null bed count', c => { c.facilities[0].beds.total = null; c.facilities[0].beds.occupied = null; }, /occupied ≤ total/);
        expect('a null ambulance count', c => { c.facilities[0].ambulanceAvailable = null; }, /ambulanceAvailable must be a number/);
        expect('a district of spaces only', c => { c.deployment.district = { en: ' ', hi: ' ', mr: ' ' }; }, /deployment\.district: blank must be ""/);
        // Rules the relay applies to each facility the Super Admin publishes, too.
        const parentOf = (c: ReturnType<typeof clone>) => c.facilities.find((f: { id: string }) => f.id === c.facilities[child].parentFacilityId);
        expect('a facility referring up to a retired one', c => { parentOf(c).retired = true; }, /which is retired/);
        expect('every district hospital retired', c => { for (const f of c.facilities) if (f.type === 'DH') f.retired = true; }, /no district hospital \(type DH\) that is not retired/);
        expect('a staff count written as text', c => { c.facilities[0].staff.doctors = '3'; }, /staff counts/);
        expect('an online flag that is not true or false', c => { c.facilities[0].isOnline = 'yes'; }, /isOnline must be true or false/);
        expect('a blank service name', c => { c.facilities[0].services = ['OPD', ' ']; }, /lists of names/);
        {
            const c = clone();
            // A retired facility at the bottom of the chain refers no one: nothing to fix.
            const leaf = c.facilities.find((f: { id: string }) => !c.facilities.some((x: { parentFacilityId?: string }) => x.parentFacilityId === f.id));
            leaf.retired = true;
            const leafProblems = districtConfigProblems(c);
            check(`accepts a retired facility nothing refers to${leafProblems.length ? `: ${leafProblems.join('; ')}` : ''}`, leafProblems.length === 0);
        }
        // And it does not cry wolf at the national deployment the docs describe.
        const national = clone();
        for (const field of ['state', 'district', 'subDivision', 'nodalOfficer', 'authorityAddress']) national.deployment[field] = { en: '', hi: '', mr: '' };
        national.deployment.statisticsState = '';
        const nationalProblems = districtConfigProblems(national);
        check(`accepts a national deployment with every place field blank${nationalProblems.length ? `: ${nationalProblems.join('; ')}` : ''}`, nationalProblems.length === 0);
    }
    console.log(failed ? `\n${failed} problem(s)` : '\ndistrict config: all checks passed');
    process.exit(failed ? 1 : 0);
}
