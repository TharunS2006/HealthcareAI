/**
 * The small app, which is what a district gets unless it asks for more:
 * referrals, what became of the patient, the registers and the district's view
 * (lib/config/scope.ts) — `npm run verify:scope`
 *
 *   1. SCREENS  the others are closed to everybody, by address too, and no menu,
 *               tab, home page or link leads to one
 *   2. ROLES    everybody still has a page to start on, and their registers
 *   3. ACCEPT   nobody keeps a bed list, so accepting asks no reason for one
 *               and reserves nothing
 *
 * The other suites cover the full app (scripts/full-scope.mts).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

delete process.env.NEXT_PUBLIC_APP_SCOPE;

const { FULL_ONLY, inScope, REFERRALS_ONLY } = await import('../lib/config/scope');
const { can, canAccessRoute, isDistrictWide, ROLE_HOME, STAFF_ROLES } = await import('../lib/auth/permissions');
const { navFor, PUBLIC_NAV, STAFF_SERVICES, tabsFor } = await import('../lib/nav');
const { SEED_USERS } = await import('../lib/auth/users');
const { FACILITY_NETWORK } = await import('../lib/data/facilities');
const { availabilityFor, capacityCheck } = await import('../lib/capacity/availability');
const { requirementsFor } = await import('../lib/capacity/requirements');
const wf = await import('../lib/referrals/workflow');
const { referralChoices } = await import('../lib/facilities/directory');
const { seedReferrals } = await import('../lib/data/referralSeed');

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
    if (!ok) failures += 1;
    console.log(` ${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : `: ${detail}`}`);
}
const ROOT = path.resolve(import.meta.dirname, '..');

console.log('\n1. SCREENS');
check('this repository is set to the small app', REFERRALS_ONLY);
check('every closed screen is a screen that exists', FULL_ONLY.every(p => existsSync(path.join(ROOT, 'app', p, 'page.tsx'))), FULL_ONLY.filter(p => !existsSync(path.join(ROOT, 'app', p, 'page.tsx'))).join());
const visitors = [null, ...STAFF_ROLES];
check('nobody opens one, nor a page beneath it', FULL_ONLY.every(p => !inScope(p) && visitors.every(r => !canAccessRoute(r, p) && !canAccessRoute(r, `${p}/x`) && !canAccessRoute(r, `${p}/`))));
check('a page whose address only starts alike stays open', inScope('/opdx') && inScope('/') && inScope('/registers') && inScope('/reply') && inScope('/staff/login'));
const menus = [...PUBLIC_NAV, ...STAFF_SERVICES, ...STAFF_ROLES.flatMap(r => [...navFor(r).flatMap(g => g.items), ...tabsFor(r)])].map(i => i.href);
check('no menu or tab lists one', menus.every(inScope), menus.filter(h => !inScope(h)).join());

// A link written into a screen has to ask first, unless that screen is closed itself.
const files = (dir: string): string[] => readdirSync(path.join(ROOT, dir)).flatMap(name => {
    const file = path.join(dir, name);
    return statSync(path.join(ROOT, file)).isDirectory() ? files(file) : /\.tsx?$/.test(name) ? [file] : [];
});
const link = new RegExp(`(?:href=|href: |push\\(|replace\\()\\{?['"\`](${FULL_ONLY.join('|')})(?=['"\`/?#])`);
const ASKS = /canAccessRoute\(|inScope\(|REFERRALS_ONLY/;
const closed = (file: string) => FULL_ONLY.some(p => file.startsWith(`app${p}/`));
const unasked = [...files('app'), ...files('components')].filter(f => !closed(f)).flatMap(file => {
    const text = readFileSync(path.join(ROOT, file), 'utf8');
    return ASKS.test(text) ? [] : text.split('\n').flatMap((line, i) => (link.test(line) ? [`${file}:${i + 1}`] : []));
});
// Mounted only where its own screens are.
check('no screen links to one without asking whether it is in use', unasked.filter(f => !f.startsWith('components/opd/')).length === 0, unasked.join(', '));

console.log('\n2. ROLES');
check('everybody has a page to start on', STAFF_ROLES.every(r => inScope(ROLE_HOME[r]) && canAccessRoute(r, ROLE_HOME[r])), STAFF_ROLES.map(r => ROLE_HOME[r]).join());
check('whoever sees referrals has the registers', STAFF_ROLES.every(r => canAccessRoute(r, '/registers') === can(r, 'referral:view')));
check('a visitor has not', !canAccessRoute(null, '/registers'));
check('the command centre is the district\'s alone', STAFF_ROLES.every(r => !canAccessRoute(r, '/dashboard') || isDistrictWide(r)));
check('the public keeps the hospital\'s reply page', canAccessRoute(null, '/reply'));

console.log('\n3. ACCEPT');
{
    const user = (id: string) => {
        const u = SEED_USERS.find(x => x.id === id)!;
        return { userId: u.id, name: u.name, role: u.role, facilityId: u.facilityId, facilityName: FACILITY_NETWORK.find(f => f.id === u.facilityId)?.name ?? '' };
    };
    const place = (id: string) => FACILITY_NETWORK.find(f => f.id === id)!;
    const at = new Date().toISOString();
    const made = wf.createReferral({
        id: 'REF-261228-0000000001', eventId: 'e1', at, patient: { id: 'PAT-1', name: 'Asha Pawar', age: 25, gender: 'F' },
        from: place('sc-kothi'), to: place('phc-bhamragad'), reason: 'Heavy bleeding after delivery', priority: 'EMERGENCY', transportMode: 'AMBULANCE_108',
        vitals: { spo2: 88, heartRate: 128, bloodPressure: { systolic: 82, diastolic: 50 }, injuryType: 'Bleeding' },
    }, user('u-anm-kothi'));
    if (!made.ok) throw new Error(JSON.stringify(made));
    let ref = made.referral;
    const needs = requirementsFor(wf.requirementInputOf(ref));
    const fit = capacityCheck(needs, availabilityFor(ref.toFacilityId, undefined, [], [ref], Date.now()));
    check('an emergency at a facility with no bed list is no shortage', fit.overall === 'OK', fit.overall);
    const choice = referralChoices(needs, place('sc-kothi'), id => availabilityFor(id, undefined, [], [], Date.now()));
    check('the app offers the facilities, nearest first, and picks none', choice.options.length > 1 && choice.suggested === undefined && choice.options.every((o, i, all) => i === 0 || all[i - 1].distanceKm <= o.distanceKm));
    check('the sample referrals hold no bed', seedReferrals().every(r => !r.reservation));
    const accept = { action: 'ACCEPT' as const, actor: user('u-mo-bhamragad'), at, eventId: 'e4' };
    for (const [i, action] of (['SEND', 'OPEN'] as const).entries()) {
        const done = wf.applyAction(ref, { action, actor: user(action === 'SEND' ? 'u-anm-kothi' : 'u-mo-bhamragad'), at, eventId: `e${i + 2}`, ...(action === 'SEND' ? { sentVia: 'RELAY' as const } : {}) });
        if (!done.ok) throw new Error(JSON.stringify(done));
        ref = done.referral;
    }
    const taken = wf.applyAction(ref, accept);
    check('accepting asks no reason', taken.ok, JSON.stringify(taken).slice(0, 200));
    check('and says nothing about a bed', taken.ok && !taken.referral.reservation && !/bed/i.test(JSON.stringify(taken.referral.timeline.at(-1))), taken.ok ? JSON.stringify(taken.referral.timeline.at(-1)) : '');
}

{
    const seen = seedReferrals().find(r => r.status === 'ADMITTED' || r.status === 'DISCHARGED')!;
    check('an admission names no ward', !seen.admittedWard && !/ward/i.test(JSON.stringify(seen.timeline.filter(e => e.action === 'ADMIT'))), JSON.stringify(seen.timeline.filter(e => e.action === 'ADMIT')));
    const told = wf.notificationsFor(seen, seen.timeline.find(e => e.action === 'ADMIT')!, SEED_USERS);
    check('nor does the message to the sender', told.length > 0 && told.every(n => !/ward/i.test(n.message)), JSON.stringify(told[0]));
}

console.log(failures ? `\nscope: ${failures} failed` : '\nscope: all checks passed');
process.exit(failures ? 1 : 0);
