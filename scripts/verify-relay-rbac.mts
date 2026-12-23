/**
 * Relay sign-in and role enforcement — `npm run verify:relay`
 *
 * Starts the real local relay (server/mesh-server.ts) on a spare port with a
 * test signing secret, and checks over HTTP and websockets that:
 *
 *   1. SIGN-IN     the PIN is verified; wrong PINs count down and lock the
 *                  account; an account with no PIN cannot sign in
 *   2. IDENTITY    only a token this relay signed is identity — not claimed
 *                  headers, not an edited, expired or foreign token
 *   3. EVENTS      the role rules still hold, and an event must be the
 *                  signed-in user's own (409 retry while another user's
 *                  change is on its way; never accepted under the wrong token);
 *                  no token injects an "automatic" referral, and a rebuilt
 *                  pre-lifecycle one only from the facility that raised it, up
 *                  to "sent", on an evaluation relay; a held referral takes
 *                  steps only from a party to it, never a rewrite of what was
 *                  fixed at raising, a receiver changed without re-routing, a
 *                  status no step reached, or a clock step dated ahead
 *   4. DIRECTORY   a deactivated user's token stops working at once
 *   5. SCOPE       a user is only sent referrals their facility is party to
 *   6. RESOURCES   only a facility's bed manager may change its beds
 *   7. SOCKETS     a socket's identity is its token; changes are pushed only
 *                  to users who may see them; reset is the Super Admin's;
 *                  PIN hashes reach only devices of the same facility
 *   8. CONTRACT    the statuses the app reads as refused / retry / unavailable
 *   9. HOSTED      the serverless configuration against an Upstash-protocol
 *                  store: state shared between instances, lockout persisted
 *  10. PRODUCTION  no demo account signs in; the first Super Admin comes from
 *                  the relay's bootstrap PIN; staff sign in by Staff ID; an
 *                  evaluation build of the app is refused; no rebuilt
 *                  pre-lifecycle record; escalations by its own clock
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';

const wf = await import('../lib/referrals/workflow');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');
const { FACILITY_NETWORK } = await import('../lib/data/facilities');
const { SEED_RESOURCES } = await import('../lib/data/resources');
const SEED_REFERRALS = (await import('../lib/data/referralSeed')).seedReferrals();
const { signToken, resolveAuthSecret } = await import('../server/relay/auth');

const PORT = 4100 + Math.floor(Math.random() * 800);
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'verify-relay-secret-' + 'k'.repeat(24);

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

const relay = spawn('node_modules/.bin/tsx', ['server/mesh-server.ts'], {
    env: { ...process.env, PORT: String(PORT), NALAMMESH_AUTH_SECRET: SECRET, UPSTASH_REDIS_REST_URL: '', KV_REST_API_URL: '' },
    stdio: 'ignore',
});
const sockets: Socket[] = [];
const stop = () => {
    sockets.forEach(s => s.close());
    try { relay.kill(); } catch { /* already gone */ }
};
process.on('exit', stop);

async function waitFor(base: string): Promise<boolean> {
    for (let i = 0; i < 80; i++) {
        try {
            if ((await fetch(`${base}/health`)).ok) return true;
        } catch { /* not up yet */ }
        await new Promise(res => setTimeout(res, 250));
    }
    return false;
}

const user = (id: string) => SEED_USERS.find(u => u.id === id)!;
const actor = (id: string) => wf.actorFromUser(user(id), user(id).facilityId ?? undefined);
const fac = (id: string) => {
    const f = FACILITY_NETWORK.find(x => x.id === id)!;
    return { id: f.id, name: f.name, type: f.type };
};
const login = (base: string, userId: string, pin: string, build?: string) =>
    fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, pin, ...(build ? { build } : {}) }) });
const tokens = new Map<string, string>();
async function tokenFor(id: string, base = BASE): Promise<string> {
    const key = `${base}|${id}`;
    if (!tokens.has(key)) {
        const r = await login(base, id, DEMO_PIN);
        const body = (await r.json()) as { token?: string; error?: string };
        if (!body.token) throw new Error(`sign-in as ${id} failed: ${r.status} ${body.error}`);
        tokens.set(key, body.token);
    }
    return tokens.get(key)!;
}
const auth = async (id: string, base = BASE) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${await tokenFor(id, base)}` });
const post = async (path: string, body: unknown, as?: string, base = BASE) =>
    fetch(`${base}${path}`, { method: 'POST', headers: as ? await auth(as, base) : { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const since = async (as: string, base = BASE) => {
    const r = await fetch(`${base}/api/referrals/since/0`, { headers: await auth(as, base) });
    return (await r.json()) as { referrals: Array<{ referral: { id: string; status: string } }> };
};
const at = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const must = <T extends { ok: boolean }>(r: T) => {
    if (!r.ok) throw new Error((r as unknown as { message: string }).message);
    return r as Extract<T, { ok: true }>;
};

if (!(await waitFor(BASE))) {
    console.log(' FAIL the relay did not start');
    process.exit(1);
}

// ---------------------------------------------------------------------------
console.log('\n1. SIGN-IN');
// ---------------------------------------------------------------------------
const good = await login(BASE, 'u-anm-kothi', DEMO_PIN);
const goodBody = (await good.json()) as { token?: string; expiresAt?: number; user?: Record<string, unknown> };
check('the right PIN signs in and returns a token', good.status === 200 && typeof goodBody.token === 'string' && (goodBody.expiresAt ?? 0) > Date.now());
check('the returned user carries no PIN hash', goodBody.user !== undefined && !('pinHash' in goodBody.user));
const evaluationOnDemo = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: 'u-anm-kothi', pin: DEMO_PIN, build: 'evaluation' }) });
check('an evaluation build of the app signs in to a demonstration relay', evaluationOnDemo.status === 200, String(evaluationOnDemo.status));
const wrong = await login(BASE, 'u-anm-govindpur', '1111');
check('a wrong PIN is refused (401) and says how many tries are left', wrong.status === 401 && /Tries left: 4/.test(((await wrong.json()) as { error: string }).error));
for (let i = 0; i < 3; i++) await login(BASE, 'u-anm-govindpur', '1111');
const fifth = await login(BASE, 'u-anm-govindpur', '1111');
check('the fifth wrong PIN locks the account (423)', fifth.status === 423, String(fifth.status));
check('…and a locked account refuses even the right PIN (423)', (await login(BASE, 'u-anm-govindpur', DEMO_PIN)).status === 423);
check('an unknown user is refused like a wrong PIN (401)', (await login(BASE, 'u-nobody', DEMO_PIN)).status === 401);
check('a malformed request is 400', (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status === 400);
const noPin = { id: 'u-new-anm', name: 'New ANM', role: 'ANM', facilityId: 'sc-kothi', staffId: 'ANM-NEW-1', active: true };
await post('/api/users/publish', { user: noPin }, 'u-sa');
check('an account with no PIN set cannot sign in (403)', (await login(BASE, 'u-new-anm', DEMO_PIN)).status === 403);

// ---------------------------------------------------------------------------
console.log('\n2. IDENTITY');
// ---------------------------------------------------------------------------
const read = (h: Record<string, string>) => fetch(`${BASE}/api/referrals/since/0`, { headers: h });
check('no token → 401', (await read({})).status === 401);
check('claimed x-nalammesh headers are not identity → 401',
    (await read({ 'x-nalammesh-user': 'u-dho', 'x-nalammesh-role': 'DHO' })).status === 401);
const anmToken = await tokenFor('u-anm-kothi');
const [h, p, s] = anmToken.split('.');
const promoted = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), role: 'DHO', fac: null })).toString('base64url');
check('a token edited to another role → 401', (await read({ Authorization: `Bearer ${h}.${promoted}.${s}` })).status === 401);
const expired = signToken({ sub: 'u-dho', role: 'DHO', fac: null, name: 'x' }, SECRET, Date.now() - 13 * 3600_000).token;
check('an expired token → 401', (await read({ Authorization: `Bearer ${expired}` })).status === 401);
const foreignSecret = signToken({ sub: 'u-dho', role: 'DHO', fac: null, name: 'x' }, 'another-secret-' + 'q'.repeat(30)).token;
check('a token signed with another secret → 401', (await read({ Authorization: `Bearer ${foreignSecret}` })).status === 401);
check('a valid token → 200', (await read({ Authorization: `Bearer ${anmToken}` })).status === 200);
const me = (await (await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${anmToken}` } })).json()) as { userId?: string; role?: string };
check('/api/auth/me names the token\'s user', me.userId === 'u-anm-kothi' && me.role === 'ANM');

// ---------------------------------------------------------------------------
console.log('\n3. EVENTS');
// ---------------------------------------------------------------------------
let ref = must(wf.createReferral({
    id: `ref-relay-${PORT}`, eventId: 'c1', at: at(0),
    patient: { id: 'p-relay', name: 'Relay Test', age: 40, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Acute gastroenteritis with severe dehydration', priority: 'URGENT', transportMode: 'SELF',
}, actor('u-anm-kothi'))).referral;
ref = must(wf.applyAction(ref, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: 's1' })).referral;
check('publishing without a token → 401', (await post('/api/referrals/publish', { referral: ref, notifications: [] })).status === 401);
check('the ANM publishing her own new referral → 202', (await post('/api/referrals/publish', { referral: ref, notifications: [] }, 'u-anm-kothi')).status === 202);

const opened = must(wf.applyAction(ref, { action: 'OPEN', actor: actor('u-mo-bhamragad'), at: at(1), eventId: 'o1' })).referral;
const carried = await post('/api/referrals/publish', { referral: opened, notifications: [] }, 'u-anm-kothi');
const carriedBody = (await carried.json()) as { retry?: boolean };
check('the ANM carrying the MO\'s unsynced opening → 409 retry, not accepted', carried.status === 409 && carriedBody.retry === true, String(carried.status));
check('the MO publishing his own opening → 202', (await post('/api/referrals/publish', { referral: opened, notifications: [] }, 'u-mo-bhamragad')).status === 202);
check('…after which the ANM\'s copy goes through (nothing new of anyone else\'s)', (await post('/api/referrals/publish', { referral: opened, notifications: [] }, 'u-anm-kothi')).status === 202);

const forged = {
    ...opened,
    status: 'ACCEPTED',
    timeline: [...opened.timeline, { id: 'forged-1', action: 'ACCEPT', fromStatus: 'DELIVERED', toStatus: 'ACCEPTED', at: at(2), actor: actor('u-anm-kothi') }],
};
check('an ANM "accepting" her own referral → 403 (role rule)', (await post('/api/referrals/publish', { referral: forged, notifications: [] }, 'u-anm-kothi')).status === 403);
const accepted = must(wf.applyAction(opened, {
    action: 'ACCEPT', actor: actor('u-mo-bhamragad'), at: at(3), eventId: 'a1',
    reservation: { ward: 'GENERAL', label: 'General ward bed', handoverInstructions: 'PHC ward' },
})).referral;
const inTheirName = await post('/api/referrals/publish', { referral: accepted, notifications: [] }, 'u-anm-kothi');
check('an ANM publishing an acceptance in the MO\'s name is never accepted', inTheirName.status === 409, String(inTheirName.status));
check('…the relay still shows it unanswered', (await since('u-dho')).referrals.find(r => r.referral.id === ref.id)?.referral.status === 'DELIVERED');
const wrongPhc = { ...accepted, timeline: [...opened.timeline, { ...accepted.timeline.at(-1)!, id: 'forged-2', actor: actor('u-mo-perimili') }] };
check('an MO at another PHC answering it → 403', (await post('/api/referrals/publish', { referral: wrongPhc, notifications: [] }, 'u-mo-perimili')).status === 403);
check('the right MO accepting it → 202', (await post('/api/referrals/publish', { referral: accepted, notifications: [] }, 'u-mo-bhamragad')).status === 202);

// Delivery: a referral still CREATED is marked sent by whichever side learns
// it arrived — the creator's device on the relay's acknowledgement, or the
// receiving facility's when it reaches them.
const fresh = must(wf.createReferral({
    id: `ref-delivery-${PORT}`, eventId: 'dc1', at: at(0),
    patient: { id: 'p-delivery', name: 'Delivery Test', age: 22, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Bleeding in early pregnancy with dizziness', priority: 'EMERGENCY', transportMode: 'AMBULANCE_108',
}, actor('u-anm-kothi'))).referral;
check('the ANM publishes a referral not yet sent (202)', (await post('/api/referrals/publish', { referral: fresh, notifications: [] }, 'u-anm-kothi')).status === 202);
const delivered = must(wf.applyAction(fresh, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: `${fresh.id}:send:dc1`, sentVia: 'LOCAL_PEER' })).referral;
check('an MO at another PHC cannot mark it sent', (await post('/api/referrals/publish', { referral: delivered, notifications: [] }, 'u-mo-perimili')).status !== 202);
check('the receiving PHC\'s MO may record that it arrived (202)', (await post('/api/referrals/publish', { referral: delivered, notifications: [] }, 'u-mo-bhamragad')).status === 202);

// The demo referrals ship on every device, authored by seeded users: any
// signed-in device may push them unchanged, but a "seed" event that differs
// from the shipped one is not waved through.
const seed = SEED_REFERRALS.find(r => r.id === 'ref-seed-02')!;
check('an unchanged demo referral is accepted from any signed-in device (202)',
    (await post('/api/referrals/publish', { referral: seed, notifications: [] }, 'u-dho')).status === 202);
const seedLast = seed.timeline.at(-1)!;
const doctoredSeed = { ...SEED_REFERRALS.find(r => r.id === 'ref-seed-03')!, id: 'ref-seed-03' };
doctoredSeed.timeline = doctoredSeed.timeline.map((e, i, all) => (i === all.length - 1 ? { ...e, action: 'DISCHARGE' as const, toStatus: 'DISCHARGED' as const } : e));
const doctored = await post('/api/referrals/publish', { referral: doctoredSeed, notifications: [] }, 'u-dho');
check('a demo event id reused with a different action is not accepted', doctored.status !== 202, `${doctored.status} (last seed step was ${seedLast.action})`);

// Nothing raises a referral automatically: there is no 108 / 102 link. A
// referral "raised by NalamMesh" between two facilities the publisher has no
// part in is a forgery, whoever's token carries it.
const automatic = { ...wf.SYSTEM_ACTOR };
const legacyActor = { userId: 'legacy', name: 'Old record', role: 'SYSTEM' as const, facilityId: 'sc-kothi', facilityName: fac('sc-kothi').name };
const injected = (id: string, events: Array<{ id: string; action: string; fromStatus: string | null; toStatus: string; actor: unknown }>) => ({
    id, patientId: `p-${id}`, patientName: 'Injected Patient', patientAge: 30, patientGender: 'F',
    fromFacilityId: 'sc-kothi', fromFacilityName: fac('sc-kothi').name, fromFacilityType: 'SC',
    toFacilityId: 'phc-bhamragad', toFacilityName: fac('phc-bhamragad').name, toFacilityType: 'PHC',
    reason: 'Forged emergency', priority: 'EMERGENCY', status: events.at(-1)!.toStatus,
    referredBy: 'NalamMesh (automatic)', referredByUserId: 'system', referredAt: at(0), updatedAt: at(0), lastUpdatedAt: at(0),
    transportMode: 'AMBULANCE_108', comments: [],
    timeline: events.map(e => ({ ...e, at: at(0) })),
});
const systemCreateSend = (id: string) => injected(id, [
    { id: `${id}:c`, action: 'CREATE', fromStatus: null, toStatus: 'CREATED', actor: automatic },
    { id: `${id}:s`, action: 'SEND', fromStatus: 'CREATED', toStatus: 'SENT', actor: automatic },
]);
const heldIds = async () => new Set((await since('u-dho')).referrals.map(r => r.referral.id));
for (const [who, role] of [['u-dho', 'DHO'], ['u-sp-chc', 'SPECIALIST'], ['u-ha-dh', 'HOSPITAL_ADMIN']] as const) {
    const forgedAuto = await post('/api/referrals/publish', { referral: systemCreateSend(`ref-auto-${role}-${PORT}`), notifications: [] }, who);
    check(`a ${role} token publishing an "automatic" CREATE + SEND between two other facilities → 403`, forgedAuto.status === 403, String(forgedAuto.status));
}
const escalatedOnly = injected(`ref-auto-esc-${PORT}`, [
    { id: 'ae-c', action: 'CREATE', fromStatus: null, toStatus: 'CREATED', actor: automatic },
    { id: 'ae-e', action: 'EMERGENCY_ESCALATION', fromStatus: 'SENT', toStatus: 'SENT', actor: automatic },
]);
const hidden = await post('/api/referrals/publish', { referral: escalatedOnly, notifications: [] }, 'u-dho');
check('…nor by hiding the forged CREATE behind a legitimate automatic last step (every event of a new referral is judged) → 403', hidden.status === 403, String(hidden.status));
const legacyId = `ref-legacy-forged-${PORT}`;
const legacyForged = injected(legacyId, [
    { id: `${legacyId}:legacy:create`, action: 'CREATE', fromStatus: null, toStatus: 'CREATED', actor: legacyActor },
    { id: `${legacyId}:legacy:send`, action: 'SEND', fromStatus: 'CREATED', toStatus: 'SENT', actor: legacyActor },
]);
const legacyForgery = await post('/api/referrals/publish', { referral: legacyForged, notifications: [] }, 'u-dho');
check('…nor dressed as a rebuilt pre-lifecycle record by someone at neither facility → 403', legacyForgery.status === 403, String(legacyForgery.status));
const oldShape = (id: string) => ({ id, status: 'INITIATED', fromFacilityId: 'sc-kothi', fromFacilityName: fac('sc-kothi').name, toFacilityId: 'phc-bhamragad', toFacilityName: fac('phc-bhamragad').name, referredBy: 'Anyone', referredAt: at(0), patientName: 'Old Shape', reason: 'Old record', priority: 'EMERGENCY', timeline: [], comments: [] });
const oldShapeForged = await post('/api/referrals/publish', { referral: oldShape(`ref-oldshape-forged-${PORT}`), notifications: [] }, 'u-sp-chc');
check('…nor sent in the old shape for the relay to rebuild, by someone at neither facility → 403', oldShapeForged.status === 403, String(oldShapeForged.status));
const held = await heldIds();
check('…and the relay holds none of them', ![...held].some(id => id.includes(`-${PORT}`) && (id.startsWith('ref-auto-') || id.startsWith('ref-legacy-forged-') || id.startsWith('ref-oldshape-forged-'))));
const oldShapeOwn = await post('/api/referrals/publish', { referral: oldShape(`ref-oldshape-own-${PORT}`), notifications: [] }, 'u-anm-kothi');
check('an old-shape record from the facility that raised it is still rebuilt and accepted (202)', oldShapeOwn.status === 202, String(oldShapeOwn.status));

// A referral new to the relay starts with its CREATE. A clock step alone, from
// any token, is no referral at all — and must not reach the receiving PHC.
const clockOnlyEsc = injected(`ref-clockonly-esc-${PORT}`, [
    { id: `ref-clockonly-esc-${PORT}:escalate:x:1`, action: 'EMERGENCY_ESCALATION', fromStatus: 'SENT', toStatus: 'SENT', actor: automatic },
]);
const clockOnlyExp = injected(`ref-clockonly-exp-${PORT}`, [
    { id: `ref-clockonly-exp-${PORT}:reservation-expired:${at(0)}`, action: 'RESERVATION_EXPIRED', fromStatus: 'ACCEPTED', toStatus: 'ACCEPTED', actor: automatic },
]);
for (const [forgery, what] of [[clockOnlyEsc, 'an escalation'], [clockOnlyExp, 'a bed-hold expiry']] as const) {
    const r = await post('/api/referrals/publish', { referral: forgery, notifications: [] }, 'u-dho');
    check(`a DHO token publishing a referral that is only ${what} (no CREATE) → 403`, r.status === 403, String(r.status));
}
// The sender's own CREATE + SEND, with a clock step claiming a status nobody reached.
let pastSent = must(wf.createReferral({
    id: `ref-pastsent-${PORT}`, eventId: `ref-pastsent-${PORT}:c`, at: at(0),
    patient: { id: 'p-pastsent', name: 'Past Sent', age: 27, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Bleeding in late pregnancy', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
}, actor('u-anm-kothi'))).referral;
pastSent = must(wf.applyAction(pastSent, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: `ref-pastsent-${PORT}:s` })).referral;
const claimedAccepted = {
    ...pastSent, status: 'ACCEPTED',
    timeline: [...pastSent.timeline, { id: `ref-pastsent-${PORT}:reservation-expired:${at(0)}`, action: 'RESERVATION_EXPIRED', fromStatus: 'ACCEPTED', toStatus: 'ACCEPTED', at: at(0), actor: automatic }],
};
const claimed = await post('/api/referrals/publish', { referral: claimedAccepted, notifications: [] }, 'u-anm-kothi');
check('the ANM\'s own CREATE + SEND with an automatic step "from ACCEPTED", status ACCEPTED → 403 (nobody accepted it)', claimed.status === 403, String(claimed.status));
// Steps that only look rebuilt are judged like any other: a hand-made
// `:legacy:` CREATE then DISCHARGE is an automatic discharge, which no clock makes.
const handLegacyId = `ref-legacy-hand-${PORT}`;
const handLegacy = injected(handLegacyId, [
    { id: `${handLegacyId}:legacy:create`, action: 'CREATE', fromStatus: null, toStatus: 'CREATED', actor: legacyActor },
    { id: `${handLegacyId}:legacy:zz`, action: 'DISCHARGE', fromStatus: 'CREATED', toStatus: 'DISCHARGED', actor: { ...legacyActor, facilityId: 'phc-bhamragad' } },
]);
const handLegacyR = await post('/api/referrals/publish', { referral: handLegacy, notifications: [] }, 'u-anm-kothi');
check('a hand-made "rebuilt" CREATE → DISCHARGE from the sending facility → 403', handLegacyR.status === 403, String(handLegacyR.status));
const senderAccepted = await post('/api/referrals/publish', { referral: { ...oldShape(`ref-oldshape-accepted-${PORT}`), status: 'ACCEPTED' }, notifications: [] }, 'u-anm-kothi');
check('an old-shape ACCEPTED record from the sender (a rebuilt acceptance the PHC never gave) → 403', senderAccepted.status === 403, String(senderAccepted.status));
const receiverRaised = await post('/api/referrals/publish', { referral: { ...oldShape(`ref-oldshape-receiver-${PORT}`), referredBy: 'ANM Sunita (forged)' }, notifications: [] }, 'u-mo-bhamragad');
check('an old-shape INITIATED record from the receiving PHC (a "sent" nobody at the Sub Centre sent) → 403', receiverRaised.status === 403, String(receiverRaised.status));
const heldNow = await heldIds();
const forgedIds = ['ref-clockonly-esc-', 'ref-clockonly-exp-', 'ref-pastsent-', 'ref-legacy-hand-', 'ref-oldshape-accepted-', 'ref-oldshape-receiver-'].map(p => `${p}${PORT}`);
check('…and the relay holds none of those', forgedIds.every(id => !heldNow.has(id)), forgedIds.filter(id => heldNow.has(id)).join(', '));
check('…nor did any reach the receiving PHC', !(await since('u-mo-bhamragad')).referrals.some(r => forgedIds.includes(r.referral.id)));

// What the relay holds is not rewritten by a copy carrying one acceptable step.
type Held = { id: string; status: string; toFacilityId: string; fromFacilityId: string; priority: string; reason: string; patientName: string; timeline: Array<{ id: string; action: string }> };
const heldCopy = async (id: string, as = 'u-dho') => (await since(as)).referrals.find(r => r.referral.id === id)?.referral as Held | undefined;
let target = must(wf.createReferral({
    id: `ref-target-${PORT}`, eventId: `ref-target-${PORT}:c`, at: at(0),
    patient: { id: 'p-target', name: 'Target Patient', age: 31, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Fits in pregnancy', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
}, actor('u-anm-kothi'))).referral;
target = must(wf.applyAction(target, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: `ref-target-${PORT}:s` })).referral;
check('the ANM publishes a real EMERGENCY referral (202)', (await post('/api/referrals/publish', { referral: target, notifications: [] }, 'u-anm-kothi')).status === 202);
const sendId = target.timeline.at(-1)!.id;
const tomorrowEscalation = { id: `${target.id}:escalate:${sendId}:1`, action: 'EMERGENCY_ESCALATION', fromStatus: 'SENT', toStatus: 'SENT', at: at(24 * 60), actor: automatic };
const rewritten = {
    ...target, status: 'DISCHARGED', toFacilityId: 'phc-perimili', toFacilityName: fac('phc-perimili').name, priority: 'ROUTINE', reason: 'rewritten',
    timeline: [...target.timeline, tomorrowEscalation],
};
const outsider = await post('/api/referrals/publish', { referral: rewritten, notifications: [] }, 'u-mo-perimili');
check('an MO at an unrelated PHC carrying a forged clock step that rewrites the referral → 403', outsider.status === 403, String(outsider.status));
const outsiderPlain = await post('/api/referrals/publish', { referral: { ...target, timeline: [...target.timeline, { ...tomorrowEscalation, at: at(0) }] }, notifications: [] }, 'u-mo-perimili');
check('…nor may he carry even a well-formed clock step into a referral his facility is not party to → 403', outsiderPlain.status === 403, String(outsiderPlain.status));
const partyFuture = await post('/api/referrals/publish', { referral: { ...target, timeline: [...target.timeline, tomorrowEscalation] }, notifications: [] }, 'u-anm-kothi');
check('the sender carrying a clock step dated tomorrow → not taken (409 retry), so it cannot win every merge until then', partyFuture.status === 409, String(partyFuture.status));
const madeUpId = await post('/api/referrals/publish', { referral: { ...target, timeline: [...target.timeline, { ...tomorrowEscalation, id: `${target.id}:escalate:made-up:1`, at: at(0) }] }, notifications: [] }, 'u-anm-kothi');
check('…and an escalation named for a SEND this referral does not have → 403', madeUpId.status === 403, String(madeUpId.status));
const openedTarget = must(wf.applyAction(target, { action: 'OPEN', actor: actor('u-mo-bhamragad'), at: at(1), eventId: `${target.id}:open:${sendId}` })).referral;
const relabelled = { ...openedTarget, fromFacilityId: 'sc-govindpur', priority: 'ROUTINE', reason: 'Routine check', patientName: 'Someone Else' };
const fieldRewrite = await post('/api/referrals/publish', { referral: relabelled, notifications: [] }, 'u-mo-bhamragad');
check('the receiving MO recording a real opening while changing the sender, priority, reason and patient → 403', fieldRewrite.status === 403, String(fieldRewrite.status));
const senderRenames = await post('/api/referrals/publish', { referral: { ...target, toFacilityId: 'phc-perimili', toFacilityName: fac('phc-perimili').name, comments: [...target.comments, { id: `${target.id}:cm`, text: 'Moving it', at: at(1), actor: actor('u-anm-kothi') }] }, notifications: [] }, 'u-anm-kothi');
check('the sender naming another receiving facility without re-routing → 403', senderRenames.status === 403, String(senderRenames.status));
const afterAttempts = await heldCopy(target.id);
check('…after all of which the relay still holds the referral as raised and sent',
    afterAttempts?.status === 'SENT' && afterAttempts.toFacilityId === 'phc-bhamragad' && afterAttempts.fromFacilityId === 'sc-kothi'
    && afterAttempts.priority === 'EMERGENCY' && afterAttempts.reason === 'Fits in pregnancy' && afterAttempts.patientName === 'Target Patient'
    && !afterAttempts.timeline.some(e => e.action === 'EMERGENCY_ESCALATION'),
    JSON.stringify(afterAttempts && { status: afterAttempts.status, to: afterAttempts.toFacilityId, priority: afterAttempts.priority, steps: afterAttempts.timeline.map(e => e.action) }));
check('…the receiving PHC still sees it, and the sending Sub Centre too',
    Boolean(await heldCopy(target.id, 'u-mo-bhamragad')) && Boolean(await heldCopy(target.id, 'u-anm-kothi')));

// What the rules above must not cost: real steps from real devices.
// A receiving phone whose clock is behind still records its opening, and the
// status follows the steps, not the times.
const slowOpen = must(wf.applyAction(target, { action: 'OPEN', actor: actor('u-mo-bhamragad'), at: at(-5), eventId: `${target.id}:open:${sendId}` })).referral;
check('an MO whose phone clock is behind opening it (202)', (await post('/api/referrals/publish', { referral: slowOpen, notifications: [] }, 'u-mo-bhamragad')).status === 202);
check('…and the relay says DELIVERED although the opening is dated before the send', (await heldCopy(target.id))?.status === 'DELIVERED', (await heldCopy(target.id))?.status);
// An ANM offline past the acknowledgement window pushes her referral and the
// escalation her phone's clock made, all in one first publish.
let lateEmergency = must(wf.createReferral({
    id: `ref-late-${PORT}`, eventId: `ref-late-${PORT}:c`, at: at(-15),
    patient: { id: 'p-late', name: 'Late Emergency', age: 23, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Bleeding after delivery', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
}, actor('u-anm-kothi'))).referral;
lateEmergency = must(wf.applyAction(lateEmergency, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(-15), eventId: `ref-late-${PORT}:s`, sentVia: 'LOCAL_PEER' })).referral;
const escalatedOffline = wf.sweepReferrals([lateEmergency], Date.now(), []).find(u => u.referral.id === lateEmergency.id)?.referral;
const lateR = escalatedOffline ? await post('/api/referrals/publish', { referral: escalatedOffline, notifications: [] }, 'u-anm-kothi') : null;
check('an ANM offline past the acknowledgement window: CREATE + SEND + the clock\'s escalation in one first publish → 202', lateR?.status === 202, String(lateR?.status));
check('…and the DHO is shown the escalation', Boolean((await heldCopy(lateEmergency.id))?.timeline.some(e => e.action === 'EMERGENCY_ESCALATION')));
// The sender records the dispatch late, after the PHC marked the patient arrived:
// the merge takes her copy (latest step), but not its older status.
let arrivedFirst = must(wf.applyAction(lateEmergency, { action: 'OPEN', actor: actor('u-mo-bhamragad'), at: at(1), eventId: `ref-late-${PORT}:o` })).referral;
arrivedFirst = must(wf.applyAction(arrivedFirst, { action: 'ACCEPT', actor: actor('u-mo-bhamragad'), at: at(2), eventId: `ref-late-${PORT}:a`, override: { reason: 'PHC labour room bed kept free' } })).referral;
check('the MO accepts (202)', (await post('/api/referrals/publish', { referral: arrivedFirst, notifications: [] }, 'u-mo-bhamragad')).status === 202);
const sendersCopy = arrivedFirst;
arrivedFirst = must(wf.applyAction(arrivedFirst, { action: 'MARK_ARRIVED', actor: actor('u-mo-bhamragad'), at: at(3), eventId: `ref-late-${PORT}:m` })).referral;
check('…and marks her arrived (202)', (await post('/api/referrals/publish', { referral: arrivedFirst, notifications: [] }, 'u-mo-bhamragad')).status === 202);
const lateDispatch = must(wf.applyAction(sendersCopy, { action: 'DISPATCH', actor: actor('u-anm-kothi'), at: at(4), eventId: `ref-late-${PORT}:d`, dispatch: { vehicleNo: 'MH-33-1234' } })).referral;
check('the ANM\'s late dispatch, from a copy that had not heard of the arrival (202)', (await post('/api/referrals/publish', { referral: lateDispatch, notifications: [] }, 'u-anm-kothi')).status === 202);
check('…and the relay still says the patient arrived', (await heldCopy(lateEmergency.id))?.status === 'PATIENT_ARRIVED', (await heldCopy(lateEmergency.id))?.status);
// A re-routing reaches the new hospital even when the relay holds a later step
// the sender's copy lacks — here a stale escalation from the DHO's device.
let declined = must(wf.createReferral({
    id: `ref-declined-${PORT}`, eventId: `ref-declined-${PORT}:c`, at: at(0),
    patient: { id: 'p-declined', name: 'Declined Then Rerouted', age: 34, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Severe anaemia in pregnancy', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
}, actor('u-anm-kothi'))).referral;
declined = must(wf.applyAction(declined, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: `ref-declined-${PORT}:s` })).referral;
const declinedOpen = must(wf.applyAction(declined, { action: 'OPEN', actor: actor('u-mo-bhamragad'), at: at(1), eventId: `ref-declined-${PORT}:o` })).referral;
const declinedReject = must(wf.applyAction(declinedOpen, { action: 'REJECT', actor: actor('u-mo-bhamragad'), at: at(2), eventId: `ref-declined-${PORT}:r`, reject: { code: 'NO_BED' } })).referral;
await post('/api/referrals/publish', { referral: declined, notifications: [] }, 'u-anm-kothi');
await post('/api/referrals/publish', { referral: declinedOpen, notifications: [] }, 'u-mo-bhamragad');
check('the PHC declines it (202)', (await post('/api/referrals/publish', { referral: declinedReject, notifications: [] }, 'u-mo-bhamragad')).status === 202);
const staleEscalation = must(wf.applyAction(declinedOpen, {
    action: 'EMERGENCY_ESCALATION', actor: automatic, at: at(4), eventId: `ref-declined-${PORT}:escalate:ref-declined-${PORT}:s:1`, escalationLevel: 1,
})).referral;
check('the DHO\'s device, which had not heard of the decline, escalates it (202)', (await post('/api/referrals/publish', { referral: staleEscalation, notifications: [] }, 'u-dho')).status === 202);
const rerouted = must(wf.applyAction(declinedReject, { action: 'REROUTE', actor: actor('u-anm-kothi'), at: at(3), eventId: `ref-declined-${PORT}:rr`, reroute: fac('chc-etapalli') })).referral;
check('the ANM re-routes it to the CHC from her copy, which lacks that escalation (202)', (await post('/api/referrals/publish', { referral: rerouted, notifications: [] }, 'u-anm-kothi')).status === 202);
type Routed = Held & { routeHistory?: Array<{ facilityId: string }>; rejection?: unknown };
const routed = await heldCopy(rerouted.id, 'u-anm-kothi') as Routed | undefined; // CREATED: not yet the DHO's to see
check('…the relay holds it addressed to the CHC, with the PHC in its history and the decline cleared',
    routed?.toFacilityId === 'chc-etapalli' && routed.status === 'CREATED' && routed.routeHistory?.[0]?.facilityId === 'phc-bhamragad' && !routed.rejection,
    JSON.stringify(routed && { to: routed.toFacilityId, status: routed.status, history: routed.routeHistory, rejection: routed.rejection }));
check('…and the CHC is sent it', Boolean(await heldCopy(rerouted.id, 'u-ha-chc')));
const resent = must(wf.applyAction(rerouted, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(3), eventId: `ref-declined-${PORT}:send:ref-declined-${PORT}:rr` })).referral;
check('…and her device records the new send (202): SENT, to the CHC', (await post('/api/referrals/publish', { referral: resent, notifications: [] }, 'u-anm-kothi')).status === 202
    && (await heldCopy(rerouted.id))?.status === 'SENT' && (await heldCopy(rerouted.id))?.toFacilityId === 'chc-etapalli');
let stillWorks = must(wf.createReferral({
    id: `ref-after-forgery-${PORT}`, eventId: 'af1', at: at(0),
    patient: { id: 'p-after', name: 'After Forgery', age: 24, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Bleeding in late pregnancy', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
}, actor('u-anm-kothi'))).referral;
stillWorks = must(wf.applyAction(stillWorks, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: 'as1' })).referral;
check('the ANM\'s own referral is still accepted after all that (202)', (await post('/api/referrals/publish', { referral: stillWorks, notifications: [] }, 'u-anm-kothi')).status === 202);

// ---------------------------------------------------------------------------
console.log('\n4. DIRECTORY');
// ---------------------------------------------------------------------------
const periToken = await tokenFor('u-mo-perimili');
check('a user\'s token works while they are active', (await read({ Authorization: `Bearer ${periToken}` })).status === 200);
await post('/api/users/publish', { user: { ...user('u-mo-perimili'), active: false } }, 'u-sa');
check('deactivating them stops the token at once (401)', (await read({ Authorization: `Bearer ${periToken}` })).status === 401);
check('…and they cannot sign in again', (await login(BASE, 'u-mo-perimili', DEMO_PIN)).status === 401);
await post('/api/users/publish', { user: user('u-mo-perimili') }, 'u-sa');
check('a directory edit without a new PIN keeps the old one', (await login(BASE, 'u-mo-perimili', DEMO_PIN)).status === 200);

// ---------------------------------------------------------------------------
console.log('\n5. SCOPE');
// ---------------------------------------------------------------------------
const seenBy = async (id: string) => (await since(id)).referrals.some(r => r.referral.id === ref.id);
check('the sending Sub Centre sees it', await seenBy('u-anm-kothi'));
check('the receiving PHC sees it', await seenBy('u-mo-bhamragad'));
check('another PHC does not', !(await seenBy('u-mo-perimili')));
check('a hospital not on the referral does not', !(await seenBy('u-ha-dh')));
check('the DHO does', await seenBy('u-dho'));

// ---------------------------------------------------------------------------
console.log('\n6. RESOURCES');
// ---------------------------------------------------------------------------
const chc = SEED_RESOURCES.find(r => r.facilityId === 'chc-etapalli')!;
const phc = SEED_RESOURCES.find(r => r.facilityId === 'phc-bhamragad')!;
check('the CHC bed manager may change CHC beds (202)', (await post('/api/resources/publish', { resources: chc, reason: 'MANAGE' }, 'u-ha-chc')).status === 202);
check('…but not DH beds (403)', (await post('/api/resources/publish', { resources: { ...chc, facilityId: 'dh-district' }, reason: 'MANAGE' }, 'u-ha-chc')).status === 403);
check('an ANM may not change beds (403)', (await post('/api/resources/publish', { resources: chc, reason: 'MANAGE' }, 'u-anm-kothi')).status === 403);
check('an MO may move occupancy at their own PHC through an admission (202)', (await post('/api/resources/publish', { resources: phc, reason: 'OCCUPANCY' }, 'u-mo-bhamragad')).status === 202);
check('only the Super Admin may change users',
    (await post('/api/users/publish', { user: user('u-anm-kothi') }, 'u-dho')).status === 403 &&
    (await post('/api/users/publish', { user: user('u-anm-kothi') }, 'u-sa')).status === 202);
check('maintenance tickets need the facility bed manager',
    (await post('/api/tickets/publish', { ticket: { id: 't', facilityId: 'chc-etapalli' } }, 'u-mo-bhamragad')).status === 403 &&
    (await post('/api/tickets/publish', { ticket: { id: 't', facilityId: 'chc-etapalli' } }, 'u-ha-chc')).status === 202);

// ---------------------------------------------------------------------------
console.log('\n7. SOCKETS');
// ---------------------------------------------------------------------------
const open = (token: string | null) => new Promise<Socket>((resolve, reject) => {
    const sock = connect(BASE, { transports: ['websocket'], auth: { token }, reconnection: false, timeout: 4000 });
    sockets.push(sock);
    sock.on('connect', () => resolve(sock));
    sock.on('connect_error', reject);
});
const moSock = await open(await tokenFor('u-mo-bhamragad'));
const anonSock = await open(null);
const got = { mo: 0, anon: 0 };
moSock.on('referral:update', () => { got.mo += 1; });
anonSock.on('referral:update', () => { got.anon += 1; });
await new Promise(r => setTimeout(r, 300)); // identity is settled asynchronously after connect
const arrived = must(wf.applyAction(accepted, { action: 'DISPATCH', actor: actor('u-anm-kothi'), at: at(4), eventId: 'd1' })).referral;
check('the ANM dispatching over HTTP → 202', (await post('/api/referrals/publish', { referral: arrived, notifications: [] }, 'u-anm-kothi')).status === 202);
await new Promise(r => setTimeout(r, 400));
check('the MO\'s socket is pushed the change', got.mo === 1, String(got.mo));
check('a socket with no token is pushed nothing', got.anon === 0, String(got.anon));
const ack = await new Promise<{ ok: boolean; retry?: boolean }>(resolve =>
    anonSock.emit('referral:publish', { referral: arrived, notifications: [] }, resolve));
check('a socket with no token cannot publish', ack.ok === false);
const anmSock = await open(await tokenFor('u-anm-kothi'));
await new Promise(r => setTimeout(r, 200));
let wiped = false;
moSock.on('data:reset', () => { wiped = true; });
anmSock.emit('data:reset');
await new Promise(r => setTimeout(r, 300));
check('an ANM cannot wipe the network (data:reset ignored)', !wiped && (await seenBy('u-dho')));

// Directory changes: PIN hashes reach only devices whose staff could sign in with them.
type UserUpdate = { user: { id: string; pinHash?: string; pinHashWithheld?: boolean } };
const userUpdates = { mo: [] as UserUpdate[], anm: [] as UserUpdate[], anon: [] as UserUpdate[] };
moSock.on('user:update', (m: UserUpdate) => userUpdates.mo.push(m));
anmSock.on('user:update', (m: UserUpdate) => userUpdates.anm.push(m));
anonSock.on('user:update', (m: UserUpdate) => userUpdates.anon.push(m));
await post('/api/users/publish', { user: user('u-anm-kothi') }, 'u-sa');
await post('/api/users/publish', { user: user('u-mo-bhamragad') }, 'u-sa');
await new Promise(r => setTimeout(r, 400));
const upd = (who: UserUpdate[], id: string) => who.find(m => m.user.id === id)?.user;
check('a signed-out socket is sent no directory change at all', userUpdates.anon.length === 0, String(userUpdates.anon.length));
check('the ANM\'s own change reaches her device with her PIN hash', Boolean(upd(userUpdates.anm, 'u-anm-kothi')?.pinHash));
check('…but reaches the PHC Medical Officer\'s device without it, marked withheld',
    upd(userUpdates.mo, 'u-anm-kothi') !== undefined && !upd(userUpdates.mo, 'u-anm-kothi')?.pinHash && upd(userUpdates.mo, 'u-anm-kothi')?.pinHashWithheld === true,
    JSON.stringify(upd(userUpdates.mo, 'u-anm-kothi')));
check('the Medical Officer gets his own hash', Boolean(upd(userUpdates.mo, 'u-mo-bhamragad')?.pinHash));
const anonCatchUp = await new Promise<{ referrals: unknown[]; serverTime?: number }>(resolve => anonSock.emit('referral:catchup', { since: 0 }, resolve));
check('a signed-out socket\'s catch-up returns nothing — and no server time a device could take as its cursor',
    anonCatchUp.referrals.length === 0 && anonCatchUp.serverTime === undefined, JSON.stringify(anonCatchUp).slice(0, 160));
const moFull = await new Promise<{ referrals: unknown[] }>(resolve => moSock.emit('referral:catchup', { since: 0 }, resolve));
const lateSock = await open(null);
lateSock.emit('session:identify', { token: await tokenFor('u-mo-bhamragad') });
const lateCatchUp = await new Promise<{ referrals: unknown[]; serverTime?: number }>(resolve => lateSock.emit('referral:catchup', { since: 0 }, resolve));
check('a catch-up sent right behind a sign-in on an open socket is answered for the user who signed in',
    moFull.referrals.length > 0 && lateCatchUp.referrals.length === moFull.referrals.length && typeof lateCatchUp.serverTime === 'number',
    `${lateCatchUp.referrals.length} of ${moFull.referrals.length}`);
// Again against a relay whose store is slow to answer, as a busy one's is: the
// sign-in is still being checked when the catch-up behind it arrives. Before the
// fix the catch-up was answered for the signed-out socket — an MO's first
// sign-in on a phone missed every referral already on its way.
{
    const { createRelay } = await import('../server/relay/app');
    const { MemoryStore } = await import('../server/relay/store');
    const { Server: SocketServer } = await import('socket.io');
    class SlowStore extends MemoryStore {
        override async getUser(id: string) { await new Promise(r => setTimeout(r, 60)); return super.getUser(id); }
    }
    const slowIo = new SocketServer();
    const slowRelay = createRelay({ store: new SlowStore(), secret: SECRET, io: slowIo });
    const slowServer = createServer(slowRelay.app);
    slowIo.attach(slowServer);
    slowRelay.attachSockets(slowIo);
    await new Promise<void>(r => slowServer.listen(0, '127.0.0.1', () => r()));
    const SLOW = `http://127.0.0.1:${(slowServer.address() as { port: number }).port}`;
    let waiting = must(wf.createReferral({
        id: `ref-slow-${PORT}`, eventId: 'sc1', at: at(0),
        patient: { id: 'p-slow', name: 'Slow Store', age: 41, gender: 'F' },
        from: fac('sc-kothi'), to: fac('phc-bhamragad'),
        reason: 'Chest pain since morning', priority: 'EMERGENCY', transportMode: 'AMBULANCE_108',
    }, actor('u-anm-kothi'))).referral;
    waiting = must(wf.applyAction(waiting, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: 'ss1' })).referral;
    await post('/api/referrals/publish', { referral: waiting, notifications: [] }, 'u-anm-kothi', SLOW);
    const fresh = await new Promise<Socket>((resolve, reject) => {
        const sock = connect(SLOW, { transports: ['websocket'], reconnection: false, timeout: 4000 });
        sockets.push(sock);
        sock.on('connect', () => resolve(sock));
        sock.on('connect_error', reject);
    });
    fresh.emit('session:identify', { token: await tokenFor('u-mo-bhamragad', SLOW) });
    const caught = await new Promise<{ referrals: Array<{ referral: { id: string } }> }>(resolve => fresh.emit('referral:catchup', { since: 0 }, resolve));
    check('…even when the relay\'s store is slow to answer', caught.referrals.some(r => r.referral.id === waiting.id),
        `${caught.referrals.length} referral(s)`);
    fresh.close();
    slowIo.close();
    slowServer.close();
}
const moCatchUp = await new Promise<{ users: UserUpdate['user'][] }>(resolve => moSock.emit('referral:catchup', { since: 0 }, resolve));
const leaked = moCatchUp.users.filter(u => u.id !== 'u-mo-bhamragad' && u.pinHash).map(u => u.id);
check('catch-up gives a PHC device no PIN hash of staff posted elsewhere', leaked.length === 0 && moCatchUp.users.length > 0, leaked.join(', '));
const httpCatchUp = await (await fetch(`${BASE}/api/referrals/since/0`, { headers: await auth('u-anm-kothi') })).json() as { users?: UserUpdate['user'][] };
check('…nor does HTTP catch-up give a Sub-Centre device anyone else\'s',
    (httpCatchUp.users ?? []).length > 0 && (httpCatchUp.users ?? []).every(u => u.id === 'u-anm-kothi' || !u.pinHash), JSON.stringify((httpCatchUp.users ?? []).filter(u => u.pinHash).map(u => u.id)));

// ---------------------------------------------------------------------------
console.log('\n7b. PATIENT RECORDS');
// ---------------------------------------------------------------------------
// A patient's record goes to the facility that registered them and the
// facilities their referrals touch — not to every device in the district. A
// district officer's devices get the patients the district acts on (ever RED,
// ever high-risk, ever referred), not everyone: the district service computes
// the totals (NALAMMESH_DISTRICT_DEVICE_RECORDS=all restores the old way).
{
    // Tokens minted with the relay's own signer: some of these accounts are locked
    // by the PIN tests above, and the relay still checks each against its directory.
    const minted = (userId: string) => {
        const u = user(userId);
        return signToken({ sub: u.id, role: u.role, fac: u.facilityId ?? null, name: u.name }, SECRET).token;
    };
    const headersAs = (userId: string) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${minted(userId)}` });
    const postAs = (path: string, body: unknown, userId: string) => fetch(`${BASE}${path}`, { method: 'POST', headers: headersAs(userId), body: JSON.stringify(body) });
    const listeners = { kothi: 'u-anm-kothi', govindpur: 'u-anm-govindpur', bhamragad: 'u-mo-bhamragad', perimili: 'u-mo-perimili', dho: 'u-dho' } as const;
    const heard: Record<keyof typeof listeners, string[]> = { kothi: [], govindpur: [], bhamragad: [], perimili: [], dho: [] };
    const socks = {} as Record<keyof typeof listeners, Socket>;
    for (const [name, userId] of Object.entries(listeners) as [keyof typeof listeners, string][]) {
        socks[name] = await open(minted(userId));
        socks[name].on('patient:sync', (p: { id: string }) => heard[name].push(p.id));
    }
    const settle = () => new Promise(r => setTimeout(r, 400));
    const pid = `p-scope-${PORT}`;
    const registeredAt = Date.now() - 60_000;
    const record = { id: pid, name: 'Scope Test', age: 33, gender: 'F', registeredAtFacilityId: 'sc-kothi', timestamp: new Date(registeredAt).toISOString() };
    socks.kothi.emit('patient:sync', record);
    await settle();
    check('a routine record (not RED, not high-risk, not referred) does not go to the DHO\'s devices', !heard.dho.includes(pid), JSON.stringify(heard));
    check('…nor to any device at another sub-centre or PHC', !heard.govindpur.includes(pid) && !heard.bhamragad.includes(pid) && !heard.perimili.includes(pid), JSON.stringify(heard));
    const sinceFor = async (userId: string, since = 0) => ((await (await fetch(`${BASE}/api/sync/since/${since}`, { headers: headersAs(userId) })).json()) as { records: Array<{ id: string }> }).records.map(r => r.id);
    check('catch-up gives it to Pemgiri only', (await sinceFor('u-anm-kothi')).includes(pid) && !(await sinceFor('u-dho')).includes(pid)
        && !(await sinceFor('u-anm-govindpur')).includes(pid) && !(await sinceFor('u-mo-bhamragad')).includes(pid));
    const redId = `p-red-${PORT}`;
    const red = { ...record, id: redId, name: 'Red Scope Test', triageStatus: 'RED' };
    socks.kothi.emit('patient:sync', red);
    await settle();
    check('a RED patient\'s record goes to the DHO at once', heard.dho.includes(redId), JSON.stringify(heard.dho));
    const treated = { ...red, triageStatus: 'GREEN', updatedAt: new Date(Date.now() + 1000).toISOString() };
    check('…and, once treated (GREEN), the newer copy is accepted', (await postAs('/api/sync/patient', treated, 'u-anm-kothi')).status === 202);
    await settle();
    check('…and stays the DHO\'s: the district acted on that patient', (await sinceFor('u-dho')).includes(redId) && heard.dho.filter(id => id === redId).length === 2, JSON.stringify(heard.dho));
    const flaggedId = `p-flagged-${PORT}`;
    socks.kothi.emit('patient:sync', { ...record, id: flaggedId, highRiskFlags: [{ type: 'MATERNAL', label: 'Severe anaemia' }] });
    await settle();
    check('so does a patient flagged high-risk', heard.dho.includes(flaggedId) && (await sinceFor('u-dho')).includes(flaggedId));
    const hijack = await postAs('/api/sync/patient', { ...record, name: 'Overwritten', registeredAtFacilityId: 'sc-govindpur', timestamp: new Date().toISOString() }, 'u-anm-govindpur');
    check('another facility cannot overwrite it, or claim it by renaming the facility', hijack.status === 403, String(hijack.status));

    const cursor = Date.now();
    await new Promise(r => setTimeout(r, 20));
    let scoped = must(wf.createReferral({
        id: `ref-scope-${PORT}`, eventId: 'pc1', at: at(0),
        patient: { id: pid, name: 'Scope Test', age: 33, gender: 'F' },
        from: fac('sc-kothi'), to: fac('phc-bhamragad'),
        reason: 'Severe anaemia in pregnancy', priority: 'URGENT', transportMode: 'AMBULANCE_102',
    }, actor('u-anm-kothi'))).referral;
    scoped = must(wf.applyAction(scoped, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: 'ps1' })).referral;
    check('the referral to Dhandarphal is accepted', (await postAs('/api/referrals/publish', { referral: scoped, notifications: [] }, 'u-anm-kothi')).status === 202);
    await settle();
    check('the referral hands the record to the receiving PHC\'s devices', heard.bhamragad.includes(pid), JSON.stringify(heard));
    check('…and to the DHO\'s: a referred patient is one the district acts on', heard.dho.includes(pid), JSON.stringify(heard.dho));
    check('…and still to no one else', !heard.govindpur.includes(pid) && !heard.perimili.includes(pid));
    check('a DHO device whose cursor is past the registration gets it on catch-up too', (await sinceFor('u-dho', cursor)).includes(pid));
    const late = await new Promise<{ patients: Array<{ id: string }>; serverTime?: number }>(resolve => {
        socks.bhamragad.once('sync:batch', resolve);
        socks.bhamragad.emit('sync:request', { since: cursor });
    });
    check('a PHC device whose cursor is past the registration still gets the record of a patient referred to it since',
        late.patients.some(p => p.id === pid), JSON.stringify(late.patients.map(p => p.id)));
    const updated = { ...record, timestamp: new Date().toISOString() };
    const update = await postAs('/api/sync/patient', updated, 'u-mo-bhamragad');
    check('…and, being the receiving facility, may update it', update.status === 202, String(update.status));

    // An edit keeps the registration time and moves updatedAt (lib/sync/patientVersion.ts).
    const editCursor = Date.now();
    await new Promise(r => setTimeout(r, 20));
    const edited = { ...updated, updatedAt: new Date(Date.now() + 1000).toISOString(), notes: 'consent recorded' };
    check('an edit that keeps the registration time is accepted', (await postAs('/api/sync/patient', edited, 'u-anm-kothi')).status === 202);
    const afterEdit = await new Promise<{ patients: Array<{ id: string; notes?: string }> }>(resolve => {
        socks.kothi.once('sync:batch', resolve);
        socks.kothi.emit('sync:request', { since: editCursor });
    });
    check('…and reaches a device whose catch-up cursor is past the registration', afterEdit.patients.some(p => p.id === pid && p.notes === 'consent recorded'), JSON.stringify(afterEdit.patients));
    const heardBefore = heard.dho.length;
    const stale = await postAs('/api/sync/patient', { ...updated, notes: 'older copy from an offline phone' }, 'u-anm-kothi');
    await settle();
    const kept = ((await (await fetch(`${BASE}/api/sync/since/0`, { headers: headersAs('u-dho') })).json()) as { records: Array<{ id: string; notes?: string }> }).records.find(r => r.id === pid);
    check('an older copy sent later is accepted but does not replace the newer one', stale.status === 202 && kept?.notes === 'consent recorded', `${stale.status} ${kept?.notes}`);
    check('…and is not passed on to other devices', heard.dho.length === heardBefore, `${heardBefore} → ${heard.dho.length}`);
    const signedOut = await open(null);
    const nothing = await new Promise<{ patients: unknown[]; serverTime?: number }>(resolve => {
        signedOut.once('sync:batch', resolve);
        signedOut.emit('sync:request', { since: 0 });
    });
    check('a signed-out device gets no records and no server time to advance a cursor with', nothing.patients.length === 0 && nothing.serverTime === undefined, JSON.stringify(nothing));
    Object.values(socks).forEach(sock => sock.close());
    signedOut.close();
}
{
    // The old way, for a deployment that wants it: every patient on the officer's devices.
    const { createRelay, districtDeviceRecordsFromEnv } = await import('../server/relay/app');
    const { MemoryStore } = await import('../server/relay/store');
    check('NALAMMESH_DISTRICT_DEVICE_RECORDS: unset or unknown is "action", "all" is "all"',
        districtDeviceRecordsFromEnv(undefined) === 'action' && districtDeviceRecordsFromEnv('everything') === 'action' && districtDeviceRecordsFromEnv(' ALL ') === 'all');
    for (const mode of ['all', 'action'] as const) {
        const local = createRelay({ store: new MemoryStore(), secret: SECRET, districtDeviceRecords: mode });
        const server = createServer(local.app);
        await new Promise<void>(res => server.listen(0, '127.0.0.1', () => res()));
        const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        const as = (userId: string) => {
            const u = user(userId);
            return { 'Content-Type': 'application/json', Authorization: `Bearer ${signToken({ sub: u.id, role: u.role, fac: u.facilityId ?? null, name: u.name }, SECRET).token}` };
        };
        const routine = { id: `p-${mode}-${PORT}`, name: 'Routine', age: 40, gender: 'M', registeredAtFacilityId: 'sc-kothi', timestamp: new Date().toISOString() };
        await fetch(`${base}/api/sync/patient`, { method: 'POST', headers: as('u-anm-kothi'), body: JSON.stringify(routine) });
        const dho = ((await (await fetch(`${base}/api/sync/since/0`, { headers: as('u-dho') })).json()) as { records: Array<{ id: string }> }).records.map(r => r.id);
        check(mode === 'all' ? 'with "all", a routine record goes to the DHO as before' : 'with "action", it does not',
            mode === 'all' ? dho.includes(routine.id) : !dho.includes(routine.id), JSON.stringify(dho));
        server.close();
    }
}

// ---------------------------------------------------------------------------
console.log('\n8. CONTRACT');
// ---------------------------------------------------------------------------
// How lib/referrals/transport.ts reads each answer.
const { RELAY_REFUSAL_STATUSES } = await import('../lib/referrals/transport');
const refused = [
    (await post('/api/referrals/publish', { referral: forged, notifications: [] }, 'u-anm-kothi')).status, // role may not
    (await fetch(`${BASE}/api/referrals/since/x`, { headers: await auth('u-anm-kothi') })).status, // malformed
];
check('a role refusal and a malformed request read as REFUSED', refused.every(code => RELAY_REFUSAL_STATUSES.has(code)), refused.join());
check('401 is not a refusal — the app asks for the PIN and keeps the change', !RELAY_REFUSAL_STATUSES.has(401));
check('409 is not a refusal — the app retries', !RELAY_REFUSAL_STATUSES.has(409));
const foreign404 = (await fetch(`${BASE}/api/not-a-relay-route`, { method: 'POST' })).status;
check('a 404 (another server on the relay\'s port) is unavailable, not refused', foreign404 === 404 && !RELAY_REFUSAL_STATUSES.has(foreign404));

// ---------------------------------------------------------------------------
console.log('\n9. HOSTED');
// ---------------------------------------------------------------------------
// A stand-in for Upstash's REST API: the same wire protocol (@upstash/redis
// sends ["COMMAND", ...args] with a bearer token and asks for base64 results),
// backed by a Map, so the serverless relay is tested with its real client.
const kv = new Map<string, string | Map<string, string>>();
const expiries = new Map<string, number>();
const UPSTASH_TOKEN = 'fake-upstash-token';
const live = (k: string) => {
    const t = expiries.get(k);
    if (t && t <= Date.now()) { kv.delete(k); expiries.delete(k); }
    return kv.get(k);
};
const hash = (k: string) => { let v = live(k); if (!(v instanceof Map)) { v = new Map(); kv.set(k, v); } return v as Map<string, string>; };
function run([cmd, ...args]: string[]): unknown {
    switch (cmd.toLowerCase()) {
        case 'hset': { const m = hash(args[0]); let n = 0; for (let i = 1; i < args.length; i += 2) { if (!m.has(args[i])) n++; m.set(args[i], args[i + 1]); } return n; }
        case 'hget': { const v = live(args[0]); return v instanceof Map ? v.get(args[1]) ?? null : null; }
        case 'hgetall': { const v = live(args[0]); return v instanceof Map ? [...v.entries()].flat() : []; }
        case 'hlen': { const v = live(args[0]); return v instanceof Map ? v.size : 0; }
        case 'hdel': { const v = live(args[0]); let n = 0; if (v instanceof Map) for (const f of args.slice(1)) if (v.delete(f)) n++; return n; }
        case 'expire': expiries.set(args[0], Date.now() + Number(args[1]) * 1000); return 1;
        case 'persist': return expiries.delete(args[0]) ? 1 : 0;
        case 'incr': { const n = Number(live(args[0]) ?? 0) + 1; kv.set(args[0], String(n)); return n; }
        case 'get': { const v = live(args[0]); return typeof v === 'string' ? v : null; }
        case 'del': { let n = 0; for (const k of args) if (kv.delete(k)) n++; return n; }
        case 'set': {
            const nx = args.some(a => a.toLowerCase() === 'nx');
            if (nx && live(args[0]) !== undefined) return null;
            kv.set(args[0], args[1]);
            const px = args.findIndex(a => a.toLowerCase() === 'px');
            if (px > 0) expiries.set(args[0], Date.now() + Number(args[px + 1]));
            return 'OK';
        }
        default: throw new Error(`fake upstash: ${cmd} not implemented`);
    }
}
const encode = (v: unknown): unknown => (typeof v === 'string' && v !== 'OK' ? Buffer.from(v).toString('base64') : Array.isArray(v) ? v.map(encode) : v);
const body = (req: IncomingMessage) => new Promise<string>(res => { let s = ''; req.on('data', c => (s += c)); req.on('end', () => res(s)); });
let commands = 0;
let outage = false;
const upstash = createServer(async (req, res) => {
    if (outage) { req.socket.destroy(); return; }
    if (req.headers.authorization !== `Bearer ${UPSTASH_TOKEN}`) { res.writeHead(401).end('{"error":"unauthorized"}'); return; }
    const wrap = (result: unknown) => ({ result: req.headers['upstash-encoding'] === 'base64' ? encode(result) : result });
    try {
        const parsed = JSON.parse(await body(req)) as unknown[];
        // The client batches concurrent commands to /pipeline: an array of commands in, an array of results out.
        if (req.url?.startsWith('/pipeline') || req.url?.startsWith('/multi-exec')) {
            commands += parsed.length;
            res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify((parsed as unknown[][]).map(c => wrap(run(c.map(String))))));
            return;
        }
        commands++;
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(wrap(run(parsed.map(String)))));
    } catch (e) {
        res.writeHead(400).end(JSON.stringify({ error: String(e) }));
    }
});
await new Promise<void>(r => upstash.listen(0, '127.0.0.1', () => r()));
const upstashUrl = `http://127.0.0.1:${(upstash.address() as { port: number }).port}`;

// Two serverless instances of the hosted relay, sharing that store.
process.env.UPSTASH_REDIS_REST_URL = upstashUrl;
process.env.UPSTASH_REDIS_REST_TOKEN = UPSTASH_TOKEN;
process.env.NALAMMESH_AUTH_SECRET = SECRET;
const { createRelay } = await import('../server/relay/app');
const { storeFromEnv } = await import('../server/relay/store');
const instances = await Promise.all([0, 1].map(async () => {
    const { app } = createRelay({ store: storeFromEnv(), secret: SECRET, log: (m, d) => { if (/failed/i.test(m)) console.log('   relay log:', m, JSON.stringify(d)); } });
    const server = createServer(app);
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    return { server, base: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
}));
const [A, B] = instances.map(i => i.base);
check('both instances report the Upstash store', (await Promise.all([A, B].map(async b => ((await (await fetch(`${b}/health`)).json()) as { store: string }).store))).every(k => k === 'upstash'));

// The Vercel entry itself: configured, it serves; missing a piece, it refuses
// every request and names what is missing, rather than losing referrals.
const { createHostedApp } = await import('../server/relay/hosted');
async function hostedStatus(env: Record<string, string>): Promise<{ health: number; signIn: number; body: string }> {
    // Next augments ProcessEnv with NODE_ENV; these are deliberately partial environments.
    const server = createServer(createHostedApp(env as NodeJS.ProcessEnv, () => {}));
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    try {
        const health = await fetch(`${base}/health`);
        const signIn = await fetch(`${base}/api/auth/sign-in`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        return { health: health.status, signIn: signIn.status, body: await health.text() };
    } finally {
        server.close();
    }
}
const hostedEnv = { KV_REST_API_URL: upstashUrl, KV_REST_API_TOKEN: UPSTASH_TOKEN, NALAMMESH_AUTH_SECRET: SECRET, VERCEL: '1' };
const configured = await hostedStatus(hostedEnv);
check('the Vercel entry, fully configured, is healthy on Upstash', configured.health === 200 && JSON.parse(configured.body).store === 'upstash', configured.body);
const noStore = await hostedStatus({ NALAMMESH_AUTH_SECRET: SECRET, VERCEL: '1' });
check('without Upstash it refuses every request (503), never falling back to memory', noStore.health === 503 && noStore.signIn === 503 && /Upstash/.test(noStore.body), noStore.body);
const weakSecret = await hostedStatus({ ...hostedEnv, NALAMMESH_AUTH_SECRET: 'short' });
check('with a secret under 32 characters it refuses (503) and says why', weakSecret.health === 503 && /NALAMMESH_AUTH_SECRET/.test(weakSecret.body), weakSecret.body);
const noSecret = await hostedStatus({ KV_REST_API_URL: upstashUrl, KV_REST_API_TOKEN: UPSTASH_TOKEN });
check('with no secret it never invents one per instance (503)', noSecret.health === 503 && /NALAMMESH_AUTH_SECRET/.test(noSecret.body), noSecret.body);

let hosted = must(wf.createReferral({
    id: `ref-hosted-${PORT}`, eventId: 'hc1', at: at(0),
    patient: { id: 'p-hosted', name: 'Hosted Test', age: 30, gender: 'M' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Fever with rash for five days', priority: 'EMERGENCY', transportMode: 'AMBULANCE_108',
}, actor('u-anm-kothi'))).referral;
hosted = must(wf.applyAction(hosted, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: 'hs1' })).referral;
check('the ANM publishes through instance A (202)', (await post('/api/referrals/publish', { referral: hosted, notifications: [] }, 'u-anm-kothi', A)).status === 202);
check('the MO polling instance B receives it', (await since('u-mo-bhamragad', B)).referrals.some(r => r.referral.id === hosted.id));
const hostedOpen = must(wf.applyAction(hosted, { action: 'OPEN', actor: actor('u-mo-bhamragad'), at: at(1), eventId: 'ho1' })).referral;
const [r1, r2] = await Promise.all([
    post('/api/referrals/publish', { referral: hostedOpen, notifications: [] }, 'u-mo-bhamragad', B),
    post('/api/referrals/publish', { referral: hostedOpen, notifications: [] }, 'u-mo-bhamragad', A),
]);
check('two instances writing the same referral at once both succeed', r1.status === 202 && r2.status === 202, `${r1.status} ${r2.status}`);
const seen = (await since('u-anm-kothi', A)).referrals.find(r => r.referral.id === hosted.id);
check('…and the ANM sees it delivered, with no event lost', seen?.referral.status === 'DELIVERED');
// Two users change the same referral at the same moment through different
// instances: the MO acknowledges on B while the ANM comments on A. Each starts
// from the same copy; without the store's lock one read-merge-write would
// overwrite the other.
const acked = must(wf.applyAction(hostedOpen, { action: 'ACKNOWLEDGE', actor: actor('u-mo-bhamragad'), at: at(2), eventId: 'hk1' })).referral;
const commented = must(wf.addComment(hostedOpen, actor('u-anm-kothi'), 'Patient\'s mother is travelling with her', at(2), 'hcm1')).referral;
const [ra, rb] = await Promise.all([
    post('/api/referrals/publish', { referral: acked, notifications: [] }, 'u-mo-bhamragad', B),
    post('/api/referrals/publish', { referral: commented, notifications: [] }, 'u-anm-kothi', A),
]);
const both = (await since('u-dho', A)).referrals.find(r => r.referral.id === hosted.id)?.referral as unknown as { status: string; comments: Array<{ id: string }>; timeline: Array<{ id: string }> } | undefined;
check('different changes by two users at once through two instances are both kept',
    ra.status === 202 && rb.status === 202 && both?.timeline.some(e => e.id === 'hk1') === true && both?.comments.some(c => c.id === 'hcm1') === true,
    `${ra.status} ${rb.status} events=${both?.timeline.map(e => e.id)} comments=${both?.comments.map(c => c.id)}`);
for (let i = 0; i < 5; i++) await login(A, 'u-sp-dh', '0000');
check('a lockout counted on instance A holds on instance B', (await login(B, 'u-sp-dh', DEMO_PIN)).status === 423);
check('a token from one instance is accepted by the other', (await fetch(`${B}/api/auth/me`, { headers: { Authorization: `Bearer ${await tokenFor('u-dho', A)}` } })).status === 200);
check('the store was really used', commands > 20, `${commands} commands`);
outage = true;
const duringOutage = await post('/api/referrals/publish', { referral: hostedOpen, notifications: [] }, 'u-mo-bhamragad', A).catch(() => null);
check('with the store unreachable the relay answers 503 (the app keeps the change and retries)', duringOutage?.status === 503, String(duringOutage?.status));
check('…and stays up', (await fetch(`${A}/health`)).ok);
outage = false;

instances.forEach(i => i.server.close());
upstash.close();

// ---------------------------------------------------------------------------
console.log('\n10. PRODUCTION');
// ---------------------------------------------------------------------------
const { relayModeFromEnv, durabilityProblem } = await import('../server/relay/mode');
const { FileStore } = await import('../server/relay/store');
const { hashPin } = await import('../lib/auth/pin');
console.log('\nEVALUATION CLEAN-UP (/api/referrals/prune)');
const seededIds = new Set(SEED_REFERRALS.map(r => r.id));
const beforePrune = (await since('u-dho')).referrals.map(x => x.referral.id);
const handMade = beforePrune.filter(id => !seededIds.has(id));
check('the run so far has hand-made referrals to clean up', handMade.length >= 2, String(handMade.length));
check('an ANM may not delete referrals', (await post('/api/referrals/prune', { keep: 0 }, 'u-anm-kothi')).status === 403);
check('a Medical Officer may not either', (await post('/api/referrals/prune', { keep: 0 }, 'u-mo-bhamragad')).status === 403);
check('nobody signed out may', (await post('/api/referrals/prune', { keep: 0 })).status === 401);
check('keep must be a sensible whole number', (await post('/api/referrals/prune', { keep: -1 }, 'u-dho')).status === 400
    && (await post('/api/referrals/prune', { keep: 'all' }, 'u-dho')).status === 400);
const pruned = (await (await post('/api/referrals/prune', { keep: 1 }, 'u-dho')).json()) as { kept: string[]; removed: string[]; deleted: number };
check('the DHO keeps the newest one and removes the other hand-made referrals',
    pruned.kept.length === 1 && pruned.removed.length === handMade.length - 1 && pruned.deleted === pruned.removed.length, JSON.stringify(pruned));
check('…never a shipped demo referral', [...pruned.kept, ...pruned.removed].every(id => !seededIds.has(id)));
const afterPrune = (await since('u-dho')).referrals.map(x => x.referral.id);
check('…and the removed ones are gone from the relay while the rest remain',
    pruned.removed.every(id => !afterPrune.includes(id)) && pruned.kept.every(id => afterPrune.includes(id))
    && beforePrune.filter(id => seededIds.has(id)).every(id => afterPrune.includes(id)));

const namesPin = (env: Record<string, string>) => relayModeFromEnv(env).problems.some(p => /BOOTSTRAP_ADMIN_PIN/.test(p));
const namesEscrow = (env: Record<string, string>) => relayModeFromEnv(env).problems.some(p => /VAULT_ESCROW_SECRET/.test(p));
const RECOVERY_SECRET = 'recovery-secret-' + 'r'.repeat(24);
check('a production relay without a bootstrap PIN will not serve',
    namesPin({ NALAMMESH_DEPLOYMENT_MODE: 'production' }) && namesPin({ NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '2468' }));
check('…nor one without a recovery secret of its own (32+ characters, not the sign-in secret)',
    namesEscrow({ NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790' })
    && namesEscrow({ NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790', NALAMMESH_VAULT_ESCROW_SECRET: 'short' })
    && namesEscrow({ NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790', NALAMMESH_VAULT_ESCROW_SECRET: SECRET, NALAMMESH_AUTH_SECRET: SECRET })
    && relayModeFromEnv({ NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790', NALAMMESH_VAULT_ESCROW_SECRET: RECOVERY_SECRET, NALAMMESH_AUTH_SECRET: SECRET }).problems.length === 0);
{
    const complete = { NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790', NALAMMESH_VAULT_ESCROW_SECRET: RECOVERY_SECRET };
    const noKey = relayModeFromEnv(complete);
    check('…nor one with no signing key of its own (never the developer secret file)',
        noKey.problems.length === 1 && /NALAMMESH_AUTH_PRIVATE_KEY_FILE/.test(noKey.problems[0]) && noKey.bootstrapAdmin === null
        && relayModeFromEnv({ ...complete, NALAMMESH_AUTH_SECRET: 'short' }).problems.length === 1
        && relayModeFromEnv({ ...complete, NALAMMESH_AUTH_SECRET: SECRET }).problems.length === 0
        && relayModeFromEnv({ ...complete, NALAMMESH_AUTH_PRIVATE_KEY_FILE: '/etc/nalammesh/auth.pem' }).problems.length === 0,
        JSON.stringify(noKey.problems));
    check('…and resolveAuthSecret never reads or creates the developer file in production mode',
        resolveAuthSecret({ NALAMMESH_DEPLOYMENT_MODE: 'production' } as unknown as NodeJS.ProcessEnv, join(tmpdir(), 'nalammesh-no-such-dev-secret')) === null);
}
check('…nor one that would keep its staff directory in memory',
    durabilityProblem({ production: true }, 'memory') !== null
    && durabilityProblem({ production: true }, 'file') === null && durabilityProblem({ production: true }, 'upstash') === null
    && durabilityProblem({ production: false }, 'memory') === null);
const hostedNoPin = await hostedStatus({ ...hostedEnv, NALAMMESH_DEPLOYMENT_MODE: 'production' });
check('…the hosted entry answers 503 and names the setting', hostedNoPin.health === 503 && /BOOTSTRAP_ADMIN_PIN/.test(hostedNoPin.body), hostedNoPin.body);
check('an unset mode is an evaluation relay', relayModeFromEnv({}).demoAccounts === true);

const prodMode = relayModeFromEnv({ NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_AUTH_SECRET: SECRET, NALAMMESH_VAULT_ESCROW_SECRET: RECOVERY_SECRET, NALAMMESH_BOOTSTRAP_ADMIN_PIN: '135790', NALAMMESH_BOOTSTRAP_ADMIN_NAME: 'Dr. First Admin' });
// A production relay on a server keeps its state in a file, and a restart below is a real one:
// a new store reading that file, not the same object kept in memory.
const storeFile = join(mkdtempSync(join(tmpdir(), 'nalammesh-relay-')), 'state', 'relay-store.json');
const prodStore = storeFromEnv({ NALAMMESH_RELAY_STORE_FILE: storeFile } as Record<string, string> as NodeJS.ProcessEnv);
check('NALAMMESH_RELAY_STORE_FILE gives the relay a file store', prodStore.kind === 'file');
const prodServer = createServer(createRelay({ store: prodStore, secret: SECRET, demoAccounts: prodMode.demoAccounts, bootstrapAdmin: prodMode.bootstrapAdmin }).app);
await new Promise<void>(r => prodServer.listen(0, '127.0.0.1', () => r()));
const P = `http://127.0.0.1:${(prodServer.address() as { port: number }).port}`;
const staffLogin = (staffId: string, pin: string) =>
    fetch(`${P}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId, pin, build: 'production' }) });
check('/health says production', ((await (await fetch(`${P}/health`)).json()) as { mode: string }).mode === 'production');
check('the demo Super Admin cannot sign in with the public PIN', (await login(P, 'u-sa', DEMO_PIN, 'production')).status === 401);
check('…nor any demo account', (await Promise.all(['u-anm-kothi', 'u-mo-bhamragad', 'u-dho'].map(id => login(P, id, DEMO_PIN, 'production')))).every(r => r.status === 401));
check('the first Super Admin signs in by Staff ID with the bootstrap PIN', (await staffLogin('ADMIN-01', '135790')).status === 200);
const adminBody = await (await staffLogin('admin-01', '135790')).json() as { token: string; user: { role: string; name: string; pinHash?: string } };
check('…Staff ID is not case-sensitive, and the account is the named Super Admin, its hash not sent',
    adminBody.user?.role === 'SUPER_ADMIN' && adminBody.user?.name === 'Dr. First Admin' && adminBody.user?.pinHash === undefined, JSON.stringify(adminBody.user));
check('a wrong PIN is refused', (await staffLogin('ADMIN-01', '000000')).status === 401);
// An evaluation build keeps every device's records key under a public demonstration
// secret as well, so a relay holding real records must never sign one in.
const loginFromBuild = (build: string) =>
    fetch(`${P}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: 'ADMIN-01', pin: '135790', build }) });
const fromEvaluation = await loginFromBuild('evaluation');
const evaluationError = ((await fromEvaluation.json()) as { error?: string }).error ?? '';
check('an evaluation build of the app is refused, even with the right PIN, and told to install the production build',
    fromEvaluation.status === 403 && /production build/.test(evaluationError), `${fromEvaluation.status} ${evaluationError}`);
const unstated = await fetch(`${P}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId: 'ADMIN-01', pin: '135790' }) });
check('…and so is an app that does not say which build it is, as one from before builds said', unstated.status === 403, String(unstated.status));
check('…and the production build signs in', (await loginFromBuild('production')).status === 200);
const newAnm = { id: 'u-anm-new', name: 'Asha Kumre', role: 'ANM', facilityId: 'sc-kothi', staffId: 'ANM-KOT-2001', active: true, pinHash: await hashPin('482913') };
const created = await fetch(`${P}/api/users/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBody.token}` }, body: JSON.stringify({ user: newAnm }) });
check('the Super Admin creates a real account', created.status === 202, String(created.status));
check('…who signs in by Staff ID on a new device', (await staffLogin('ANM-KOT-2001', '482913')).status === 200);
{
    const anmToken = ((await (await staffLogin('ANM-KOT-2001', '482913')).json()) as { token: string }).token;
    const asAnm = (referral: unknown) => fetch(`${P}/api/referrals/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${anmToken}` }, body: JSON.stringify({ referral, notifications: [] }) });
    const anmActor = { userId: newAnm.id, name: newAnm.name, role: 'ANM' as const, facilityId: 'sc-kothi', facilityName: fac('sc-kothi').name };
    const oldOwn = await asAnm(oldShape('ref-prod-oldshape'));
    check('a production relay takes no rebuilt pre-lifecycle record, even from the facility that raised it (403)', oldOwn.status === 403, String(oldOwn.status));
    // The escalation clock is the relay's on a production relay: an escalation
    // is taken once its SEND is old enough there, not because a phone said so.
    const raise = (id: string, minutesAgo: number) => {
        const made = must(wf.createReferral({
            id, eventId: `${id}:c`, at: at(-minutesAgo),
            patient: { id: `p-${id}`, name: 'Prod Emergency', age: 25, gender: 'F' },
            from: fac('sc-kothi'), to: fac('phc-bhamragad'),
            reason: 'Bleeding in late pregnancy', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
        }, anmActor)).referral;
        return must(wf.applyAction(made, { action: 'SEND', actor: anmActor, at: at(-minutesAgo), eventId: `${id}:s` })).referral;
    };
    const fresh = raise('ref-prod-early', 1);
    const early = wf.sweepReferrals([fresh], Date.now(), [], { EMERGENCY_ACK_MINUTES: 0.5, EMERGENCY_REALERT_MINUTES: 60 })[0]?.referral;
    const earlyR = early ? await asAnm(early) : null;
    check('…nor an escalation made on a shortened clock a minute after sending (409 retry, not taken)', earlyR?.status === 409, String(earlyR?.status));
    const due = wf.sweepReferrals([raise('ref-prod-due', 15)], Date.now(), [])[0]?.referral;
    const dueR = due ? await asAnm(due) : null;
    check('…but takes one whose SEND is past the acknowledgement window (202)', dueR?.status === 202, String(dueR?.status));
}
const demoReferral = SEED_REFERRALS[0];
const seededPublish = await fetch(`${P}/api/referrals/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBody.token}` }, body: JSON.stringify({ referral: demoReferral, notifications: [] }) });
check('a demonstration referral is refused by a production relay', seededPublish.status === 409 || seededPublish.status === 403, String(seededPublish.status));
const prodPrune = await fetch(`${P}/api/referrals/prune`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminBody.token}` }, body: JSON.stringify({ keep: 0 }) });
check('a production relay refuses to delete referrals, even for its Super Admin', prodPrune.status === 403, String(prodPrune.status));
for (let i = 0; i < 5; i++) await staffLogin('NO-SUCH-ID', '111111');
check('guessing Staff IDs is locked out like guessing PINs', (await staffLogin('NO-SUCH-ID', '111111')).status === 423);
prodServer.close();
check('the store file is readable by its owner only (it holds PIN hashes)', (statSync(storeFile).mode & 0o777) === 0o600,
    (statSync(storeFile).mode & 0o777).toString(8));
check('…and holds the accounts as written', JSON.parse(readFileSync(storeFile, 'utf8')).users.some((u: { staffId?: string }) => u.staffId === 'ANM-KOT-2001'));
// The relay restarts — a new process, a new store reading the file — with a different bootstrap PIN.
const reloaded = new FileStore(storeFile);
const restarted = createServer(createRelay({ store: reloaded, secret: SECRET, demoAccounts: false, bootstrapAdmin: { pin: '111111' } }).app);
await new Promise<void>(r => restarted.listen(0, '127.0.0.1', () => r()));
const R = `http://127.0.0.1:${(restarted.address() as { port: number }).port}`;
const loginR = (staffId: string, pin: string) => fetch(`${R}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ staffId, pin, build: 'production' }) });
check('once a Super Admin exists, a new bootstrap PIN neither signs in nor replaces theirs',
    (await loginR('ADMIN-01', '111111')).status === 401 && (await loginR('ADMIN-01', '135790')).status === 200);
check('…and no second admin account was made', (await reloaded.listUsers()).filter(u => u.role === 'SUPER_ADMIN').length === 1);
check('an account created before the restart still signs in after it', (await loginR('ANM-KOT-2001', '482913')).status === 200);
restarted.close();

const concurrent = new FileStore(join(mkdtempSync(join(tmpdir(), 'nalammesh-relay-')), 'busy.json'));
await Promise.all(Array.from({ length: 40 }, (_, i) => concurrent.putUser({ ...newAnm, role: 'ANM' as const, id: `u-busy-${i}`, staffId: `ANM-BUSY-${i}` })));
check('forty changes at once are all on disk once they return', (await new FileStore(concurrent.path).listUsers()).length === 40);
const corrupt = join(mkdtempSync(join(tmpdir(), 'nalammesh-relay-')), 'corrupt.json');
writeFileSync(corrupt, '{"version":1,"users":[{"id"');
let corruptError = '';
try { new FileStore(corrupt); } catch (err) { corruptError = (err as Error).message; }
check('a damaged store file stops the relay instead of starting it empty', /not valid JSON/.test(corruptError), corruptError);
stop();
console.log(failures === 0 ? '\nAll relay sign-in and access checks passed.\n' : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);
