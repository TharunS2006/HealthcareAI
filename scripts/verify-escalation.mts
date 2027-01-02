/**
 * An Emergency nobody answers reaches the District Health Officer whether or
 * not an app is open — `npm run verify:escalation`
 *
 * The 10-minute clock used to run only inside open apps, and the alert was
 * only a line in the app. With every app closed nothing escalated and nobody
 * was told. The relay now runs the clock itself (server/relay/clock.ts), and
 * texts the District Health Officer where a message service is set up
 * (server/relay/alerts.ts).
 *
 *   1. CLOCK      the relay escalates by itself, in the step every device would make
 *   2. GAPS       a "sent" that never reached the relay, and a phone whose clock is
 *                 ahead, do not stop it
 *   3. LIMITS     it does not go on for ever
 *   4. TEXT       the officer is texted once per alert, without the patient's name,
 *                 again if it failed, and not after the hospital has answered
 *   5. SERVICES   what is sent to Twilio or to a department's own gateway
 *   6. HOSTED     with no long-running process: on the devices' own requests, and on
 *                 a schedule when no device is open
 *   7. FACILITY   the relay on a facility's server runs it from the start
 *   8. DEVICE     a device shares only the clock steps of its own facility's referrals
 *   9. BAD RECORD one referral that cannot be read does not stop the alarms of the others
 */

import 'fake-indexeddb/auto';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReferralRecord } from '../types/patient';
import type { NotificationRecord } from '../types/referral';

const print = console.log.bind(console);
let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) print(` PASS ${label}`);
    else {
        failures += 1;
        print(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
for (const level of ['info', 'warn', 'error', 'log'] as const) console[level] = () => {};
process.env.NEXT_PUBLIC_MESH_TRANSPORT = 'http';
process.env.NEXT_PUBLIC_MESH_URL = 'http://relay.test';
Object.defineProperty(globalThis, 'BroadcastChannel', { value: undefined, configurable: true });

const wf = await import('../lib/referrals/workflow');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');
const { FACILITY_NETWORK } = await import('../lib/data/facilities');
const { SEED_REFERRAL_IDS, seedReferrals } = await import('../lib/data/referralSeed');
const { createRelay } = await import('../server/relay/app');
const { MemoryStore } = await import('../server/relay/store');
const { alertsFromEnv, createAlerts, dhoAlertText } = await import('../server/relay/alerts');

const MIN = 60_000;
const NOW = Date.now();
const SECRET = `verify-escalation-${'s'.repeat(32)}`;
const ANM = 'u-anm-kothi', MO = 'u-mo-bhamragad', DHO = 'u-dho';
const user = (id: string) => SEED_USERS.find(u => u.id === id)!;
const fac = (id: string) => { const f = FACILITY_NETWORK.find(x => x.id === id)!; return { id: f.id, name: f.name, type: f.type }; };
const actor = (id: string) => wf.actorFromUser(user(id), user(id).facilityId ? fac(user(id).facilityId!).name : undefined);
const must = <T extends { ok: boolean }>(r: T, label: string) => {
    if (!r.ok) throw new Error(`${label}: ${JSON.stringify(r)}`);
    return r as Extract<T, { ok: true }>;
};
const iso = (ms: number) => new Date(ms).toISOString();

/** Raised `ago` minutes before NOW, not yet sent. */
const raise = (id: string, ago: number, priority: ReferralRecord['priority'] = 'EMERGENCY') => must(wf.createReferral({
    id, eventId: `${id}:create`, at: iso(NOW - ago * MIN),
    patient: { id: 'PAT-0123456789ABCDEF', name: 'Savita Phatangare', age: 26, gender: 'F' },
    from: fac('sc-kothi'), to: fac('phc-bhamragad'),
    reason: 'Heavy bleeding after delivery', priority, transportMode: 'AMBULANCE_102', clinicalSummary: '',
}, actor(ANM)), 'create').referral;
const sent = (ref: ReferralRecord, ago: number) => must(wf.applyAction(ref, { action: 'SEND', actor: actor(ANM), at: iso(NOW - ago * MIN), eventId: `${ref.id}:send:${ref.id}:create`, sentVia: 'RELAY' }), 'send').referral;
const emergency = (id: string, ago: number) => sent(raise(id, ago), ago);
const answered = (ref: ReferralRecord, ago: number) => {
    const opened = must(wf.applyAction(ref, { action: 'OPEN', actor: actor(MO), at: iso(NOW - ago * MIN), eventId: `${ref.id}:open` }), 'open').referral;
    return must(wf.applyAction(opened, { action: 'ACKNOWLEDGE', actor: actor(MO), at: iso(NOW - ago * MIN), eventId: `${ref.id}:ack` }), 'ack').referral;
};
const escalations = (ref?: ReferralRecord) => (ref?.timeline ?? []).filter(e => e.action === 'EMERGENCY_ESCALATION');

type Options = Partial<Parameters<typeof createRelay>[0]>;
async function start(options: Options = {}) {
    const store = (options.store as InstanceType<typeof MemoryStore>) ?? new MemoryStore();
    const relay = createRelay({ secret: SECRET, ...options, store });
    const server = relay.app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (path: string, token?: string, body?: unknown) => {
        const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        return { status: res.status, body: await res.json() as Record<string, unknown> };
    };
    const login = async (id: string) => String((await call('/api/auth/login', undefined, { userId: id, pin: DEMO_PIN })).body.token);
    const since = async (token: string) => ((await call('/api/referrals/since/0', token)).body.referrals ?? []) as { referral: ReferralRecord; notifications: NotificationRecord[] }[];
    /** As if a device had published it `ago` minutes before NOW. */
    const hold = (referral: ReferralRecord, ago: number) => store.putReferral({ referral, notifications: [], ts: NOW - ago * MIN });
    const held = async (id: string) => (await store.getReferral(id))?.referral;
    return { relay, store, base, call, login, since, hold, held, stop: () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }) };
}

print('\n1. CLOCK');
{
    const s = await start();
    await s.hold(emergency('REF-1', 9), 9);
    await s.hold(emergency('REF-2', 10.5), 10.5);
    await s.hold(answered(emergency('REF-3', 30), 25), 25);
    await s.hold(sent(raise('REF-4', 30, 'URGENT'), 30), 30);
    await s.relay.runClock(NOW);
    check('an Emergency unanswered for 9 minutes is left alone', escalations(await s.held('REF-1')).length === 0);
    const two = await s.held('REF-2');
    check('after 10 minutes the relay escalates it, with no app open anywhere', escalations(two).length === 1 && two?.escalation?.level === 1, JSON.stringify(two?.escalation));
    check('one the hospital has answered is not escalated', escalations(await s.held('REF-3')).length === 0);
    check('nor one that is not an Emergency', escalations(await s.held('REF-4')).length === 0);
    const mine = wf.sweepReferrals([emergency('REF-2', 10.5)], NOW, SEED_USERS)[0];
    check('it is the same step an open app makes, so the two count once', escalations(two)[0]?.id === mine.event.id && escalations(wf.mergeReferral(mine.referral, two!)).length === 1, escalations(two)[0]?.id);

    const dho = (await s.since(await s.login(DHO))).find(e => e.referral.id === 'REF-2');
    check('the officer\'s app gets it, with the alert, on its next request', dho?.notifications.some(n => n.type === 'EMERGENCY_ESCALATION' && n.recipient_user_id === DHO) === true, JSON.stringify(dho?.notifications.map(n => n.type)));
    const mo = (await s.since(await s.login(MO))).find(e => e.referral.id === 'REF-2');
    check('the hospital\'s app gets the reminder', mo?.notifications.some(n => n.type === 'EMERGENCY_REMINDER' && n.recipient_user_id === MO) === true, JSON.stringify(mo?.notifications.map(n => n.type)));

    await s.relay.runClock(NOW + MIN);
    check('a minute later nothing is added', escalations(await s.held('REF-2')).length === 1);
    await s.relay.runClock(NOW + 10 * MIN);
    check('ten minutes later it reminds them again', escalations(await s.held('REF-2')).length === 2);
    await Promise.all([s.relay.runClock(NOW + 20 * MIN), s.relay.runClock(NOW + 20 * MIN)]);
    check('two runs at once make one step', escalations(await s.held('REF-2')).length === 3, String(escalations(await s.held('REF-2')).length));

    const bed = must(wf.applyAction(answered(emergency('REF-5', 300), 290), { action: 'ACCEPT', actor: actor(MO), at: iso(NOW - 280 * MIN), eventId: 'REF-5:accept', reservation: { ward: 'GENERAL', label: 'General ward bed 4', handoverInstructions: 'Labour room' } } as never), 'accept').referral;
    await s.hold(bed, 280);
    await s.relay.runClock(NOW);
    check('a bed held for a patient who never came is released', (await s.held('REF-5'))?.timeline.at(-1)?.action === 'RESERVATION_EXPIRED', JSON.stringify((await s.held('REF-5'))?.timeline.at(-1)));
    await s.stop();
}

print('\n2. GAPS');
{
    const s = await start();
    // The relay has the referral, but the phone lost signal before recording "sent".
    const token = await s.login(ANM);
    const early = await s.call('/api/referrals/publish', token, { referral: raise('REF-10', 0), notifications: [] });
    check('a referral reaches the relay as raised, before its "sent" is recorded', early.status < 300 && (await s.held('REF-10'))?.status === 'CREATED', JSON.stringify(early));
    await s.relay.runClock(Date.now() + 11 * MIN);
    const ten = await s.held('REF-10');
    check('it reached the relay, so it counts as sent and is escalated after 10 minutes', ten?.status === 'SENT' && escalations(ten).length === 1, `${ten?.status} ${escalations(ten).length}`);
    check('…with "sent" in the name of the user who raised it, as their own phone records it', ten?.timeline.find(e => e.action === 'SEND')?.actor.userId === ANM && ten.timeline.find(e => e.action === 'SEND')?.id === 'REF-10:send:REF-10:create', JSON.stringify(ten?.timeline.map(e => e.id)));
    const later = await s.call('/api/referrals/publish', token, { referral: must(wf.applyAction(raise('REF-10', 0), { action: 'SEND', actor: actor(ANM), at: iso(Date.now()), eventId: 'REF-10:send:REF-10:create', sentVia: 'RELAY' }), 'send').referral, notifications: [] });
    check('the phone\'s own "sent", when it comes, changes nothing', later.status < 300 && escalations(await s.held('REF-10')).length === 1 && (await s.held('REF-10'))?.timeline.filter(e => e.action === 'SEND').length === 1, JSON.stringify(later));

    // A phone whose clock is 3 hours ahead.
    await s.hold(emergency('REF-11', -180), 11);
    await s.relay.runClock(NOW);
    check('a phone with its clock 3 hours ahead: the 10 minutes count from when the relay got the referral', escalations(await s.held('REF-11')).length === 1, JSON.stringify((await s.held('REF-11'))?.timeline.map(e => [e.action, e.at])));

    // Only the hospital knows of a slip's copy, and it is reading it now.
    await s.hold({ ...raise('REF-12', 40), fromSlip: true }, 30);
    await s.relay.runClock(NOW);
    check('a copy read from a slip is not marked sent by the relay', (await s.held('REF-12'))?.status === 'CREATED');
    await s.stop();
}

print('\n3. LIMITS');
{
    const s = await start();
    await s.hold(emergency('REF-20', 25 * 60), 25 * 60);
    await s.relay.runClock(NOW);
    check('one left for more than a day is not brought up again by the relay', escalations(await s.held('REF-20')).length === 0);
    await s.hold(emergency('REF-21', 0), 0);
    for (let m = 0; m <= 25 * 60; m += 5) await s.relay.runClock(NOW + m * MIN);
    const n = escalations(await s.held('REF-21')).length;
    check('every 10 minutes at first, then hourly, for a day', n >= 20 && n <= 30, String(n));
    await s.stop();
}

print('\n4. TEXT');
{
    const texts: { to: string; text: string }[] = [];
    let down = false;
    const alerts = createAlerts({ phones: ['+919800000001', '+919800000002'], send: async (to, text) => { if (down) throw new Error('gateway down'); texts.push({ to, text }); } });
    const logged: string[] = [];
    const store = new MemoryStore();
    const s = await start({ alerts, store, log: (message, data) => logged.push(`${message} ${JSON.stringify(data ?? {})}`) });
    await s.hold(emergency('REF-30', 9), 9);
    await s.relay.runClock(NOW);
    check('no text before 10 minutes', texts.length === 0);
    await s.relay.runClock(NOW + 1.1 * MIN);
    check('at 10 minutes every number set for the officer gets one', texts.map(t => t.to).join() === '+919800000001,+919800000002', JSON.stringify(texts));
    const text = texts[0]?.text ?? '';
    check('one message of plain letters (160 at most)', text.length > 40 && text.length <= 160 && /^[\x20-\x7e]+$/.test(text), `${text.length}: ${text}`);
    check('it says what, how long, where from, where to and which referral', /emergency/i.test(text) && /10 min/.test(text) && text.includes('Pemgiri') && text.includes('Dhandarphal') && text.includes('REF-30'), text);
    check('it does not name the patient or the complaint', !/savita|phatangare|PAT-|bleeding/i.test(text), text);
    await s.relay.runClock(NOW + 2 * MIN);
    check('not again a minute later', texts.length === 2, String(texts.length));
    await s.relay.runClock(NOW + 11.2 * MIN);
    check('again after another 10 minutes unanswered', texts.length === 4, String(texts.length));
    for (let m = 12; m < 200; m += 1) await s.relay.runClock(NOW + m * MIN);
    check('three in all, not one every 10 minutes for a day', texts.length === 6, String(texts.length));

    texts.length = 0;
    await s.hold(answered(emergency('REF-31', 30), 5), 5);
    await s.relay.runClock(NOW);
    check('none once the hospital has answered', texts.length === 0);

    down = true;
    await s.hold(emergency('REF-32', 11), 11);
    await s.relay.runClock(NOW);
    check('a text that could not be sent is logged, and the escalation stands', logged.some(l => /not sent/i.test(l) && l.includes('gateway down')) && escalations(await s.held('REF-32')).length === 1, logged.slice(-2).join(' | '));
    check('…the log names no telephone number', !logged.some(l => l.includes('9800000001')), logged.slice(-2).join(' | '));
    down = false;
    await s.relay.runClock(NOW + 1.5 * MIN);
    check('…and it is tried again', texts.length === 2, String(texts.length));

    texts.length = 0;
    // A device was open and made the step first; its app told nobody's phone.
    const byDevice = wf.sweepReferrals([emergency('REF-33', 12)], NOW - MIN, SEED_USERS)[0].referral;
    await s.hold(byDevice, 1);
    await s.relay.runClock(NOW);
    check('a step an open app already made is still texted', texts.length === 2, String(texts.length));
    const change = await s.call('/api/referrals/publish', await s.login(ANM), { referral: { ...byDevice, comments: [{ id: 'c1', at: iso(Date.now()), text: 'On the way', actor: actor(ANM) }] }, notifications: [] });
    await s.relay.runClock(NOW + MIN);
    check('…once: a later change to the referral does not start it over', change.status < 300 && texts.length === 2, `${change.status} ${texts.length}`);

    texts.length = 0;
    const demo = seedReferrals().find(r => r.priority === 'EMERGENCY' && r.status === 'SENT')!;
    await s.hold(demo, 1);
    await s.relay.runClock(NOW + 30 * MIN);
    check('the demonstration referrals never text anyone', SEED_REFERRAL_IDS.includes(demo.id) && escalations(await s.held(demo.id)).length > 0 && texts.length > 0 && !texts.some(t => t.text.includes(demo.id)), JSON.stringify(texts));
    check('/health says alerts are set up, and no number', (await s.call('/health')).body.dhoAlerts === 'configured' && !JSON.stringify((await s.call('/health')).body).includes('98000'));

    // Two servers on one store, as the hosted relay runs.
    texts.length = 0;
    const other = createRelay({ secret: SECRET, store, alerts });
    await s.hold(emergency('REF-34', 11), 11);
    await Promise.all([s.relay.runClock(NOW), other.runClock(NOW)]);
    check('two servers at once send one text to each number', texts.length === 2, String(texts.length));
    await s.stop();

    const none = await start();
    check('with nothing set up, /health says so', (await none.call('/health')).body.dhoAlerts === 'not configured');
    await none.stop();
    const far = dhoAlertText({ ...emergency('REF-261223-0A1B2C3D4E', 11), fromFacilityName: `Sub Centre ${'Long name '.repeat(20)}`, toFacilityName: `Primary Health Centre ${'गाव Longer '.repeat(20)}` }, 11);
    check('long names are cut to fit one message, never the referral number', far.length <= 160 && far.includes('REF-261223-0A1B2C3D4E') && /^[\x20-\x7e]+$/.test(far), `${far.length}: ${far}`);
}

print('\n5. SERVICES');
{
    const calls: { url: string; init: RequestInit }[] = [];
    let status = 201;
    const fakeFetch = (async (url: unknown, init: RequestInit) => { calls.push({ url: String(url), init }); return new Response(JSON.stringify({ message: 'no credit for +919800000001' }), { status }); }) as typeof fetch;
    const phones = { NALAMMESH_DHO_ALERT_PHONES: '+91 98000 00001, +919800000002' };
    const twilioEnv = { ...phones, TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'token', TWILIO_FROM: '+15550001111' };
    check('nothing set: off, and no complaint', alertsFromEnv({}).alerts === null && alertsFromEnv({}).problem === null);
    const problem = (env: Record<string, string>) => { const r = alertsFromEnv(env); return r.alerts === null ? r.problem : null; };
    check('numbers but no service: says what is missing', /TWILIO_ACCOUNT_SID|NALAMMESH_ALERT_WEBHOOK_URL/.test(problem(phones) ?? ''), problem(phones) ?? '');
    check('a service but no numbers: says so', /NALAMMESH_DHO_ALERT_PHONES/.test(problem({ ...twilioEnv, NALAMMESH_DHO_ALERT_PHONES: '' }) ?? ''));
    check('a number without its country code is refused, not guessed', /country code/i.test(problem({ ...twilioEnv, NALAMMESH_DHO_ALERT_PHONES: '9800000001' }) ?? ''), problem({ ...twilioEnv, NALAMMESH_DHO_ALERT_PHONES: '9800000001' }) ?? '');
    check('a gateway reached without encryption is refused', /https/.test(problem({ ...phones, NALAMMESH_ALERT_WEBHOOK_URL: 'http://sms.example.gov.in/send' }) ?? ''));

    const twilio = alertsFromEnv(twilioEnv, fakeFetch).alerts!;
    await twilio.send('+919800000001', 'Hello & more');
    const form = new URLSearchParams(String(calls[0]?.init.body));
    check('Twilio: its Messages address, signed in, with number, sender and text', calls[0]?.url === 'https://api.twilio.com/2010-04-01/Accounts/AC1/Messages.json' && calls[0].init.method === 'POST'
        && new Headers(calls[0].init.headers).get('authorization') === `Basic ${Buffer.from('AC1:token').toString('base64')}`
        && form.get('To') === '+919800000001' && form.get('From') === '+15550001111' && form.get('Body') === 'Hello & more', JSON.stringify(calls[0]));
    check('…to the numbers without their spaces', twilio.phones.join() === '+919800000001,+919800000002');
    calls.length = 0;
    await alertsFromEnv({ ...twilioEnv, TWILIO_FROM: '', TWILIO_MESSAGING_SERVICE_SID: 'MG1' }, fakeFetch).alerts!.send('+919800000001', 'x');
    check('…or from a Messaging Service', new URLSearchParams(String(calls[0]?.init.body)).get('MessagingServiceSid') === 'MG1' && !new URLSearchParams(String(calls[0]?.init.body)).has('From'));
    calls.length = 0;
    await alertsFromEnv({ ...phones, NALAMMESH_ALERT_WEBHOOK_URL: 'https://sms.example.gov.in/send', NALAMMESH_ALERT_WEBHOOK_TOKEN: 'secret' }, fakeFetch).alerts!.send('+919800000001', 'x');
    check('a department\'s own gateway: { to, text } with its token', calls[0]?.url === 'https://sms.example.gov.in/send' && calls[0].init.body === JSON.stringify({ to: '+919800000001', text: 'x' }) && new Headers(calls[0].init.headers).get('authorization') === 'Bearer secret', JSON.stringify(calls[0]));
    status = 402;
    const error = await twilio.send('+919800000001', 'x').then(() => '', (e: Error) => e.message);
    check('a refusal is an error with its reason, without the number or the key', /402/.test(error) && /no credit/.test(error) && !/98000|token/.test(error), error);
}

print('\n6. HOSTED');
{
    const s = await start({ clockOnRequests: true });
    const mo = await s.login(MO);
    await s.hold(emergency('REF-40', 11), 11);
    const got = (await s.since(mo)).find(e => e.referral.id === 'REF-40');
    check('any signed-in device asking for news runs the clock, and gets the result in the same answer', escalations(got?.referral).length === 1 && got?.notifications.some(n => n.type === 'EMERGENCY_REMINDER') === true, JSON.stringify(got?.referral.timeline.map(e => e.action)));
    let writes = 0;
    const put = s.store.putReferral.bind(s.store);
    s.store.putReferral = async entry => { writes += 1; await put(entry); };
    await s.since(mo);
    check('…and with nothing due, writes nothing', writes === 0, String(writes));
    await s.stop();

    const { createHostedRelay } = await import('../server/relay/hosted');
    check('a hosted relay that is not configured has no clock to run, and says so', await createHostedRelay({} as unknown as NodeJS.ProcessEnv, () => {}).runClock().then(() => false, (e: Error) => /not configured/i.test(e.message)));

    const out = mkdtempSync(join(tmpdir(), 'nm-relay-'));
    const built = await new Promise<number | null>(resolve => spawn('bash', ['scripts/build-relay-deploy.sh', out], { stdio: 'ignore' }).once('exit', resolve));
    const config = built === 0 ? JSON.parse(readFileSync(join(out, 'vercel.json'), 'utf8')) : {};
    const [schedule] = Object.values((config.schedules ?? {}) as Record<string, { schedule: string; function: string }>);
    check('the hosted deployment runs it on a schedule for when no device is open', built === 0 && schedule?.function === 'api/clock' && /^\*\/15 /.test(schedule.schedule), JSON.stringify(config.schedules));
    check('…in a function only Vercel can call, in Mumbai', JSON.stringify(config.functions?.['api/clock.js']?.experimentalTriggers) === '[{"type":"schedule/v1beta"}]' && config.functions['api/clock.js'].regions?.join() === 'bom1', JSON.stringify(config.functions));
    check('…which calls the relay\'s clock', built === 0 && /handleSchedule/.test(readFileSync(join(out, 'api/clock.js'), 'utf8')) && /runClock/.test(readFileSync(join(out, 'api/clock.js'), 'utf8')) && Boolean(JSON.parse(readFileSync(join(out, 'package.json'), 'utf8')).dependencies?.['@vercel/schedules']));
    rmSync(out, { recursive: true, force: true });
}

print('\n7. FACILITY');
{
    const dir = mkdtempSync(join(tmpdir(), 'nm-clock-'));
    const file = join(dir, 'relay.json');
    writeFileSync(file, JSON.stringify({ version: 1, savedAt: iso(NOW), referrals: [{ referral: emergency('REF-50', 12), notifications: [], ts: NOW - 12 * MIN }], patients: [], resources: [], tickets: [], users: [] }));
    const probe = createServer().listen(0, '127.0.0.1');
    await new Promise(resolve => probe.once('listening', resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise(resolve => probe.close(resolve));
    const child = spawn(process.execPath, ['--import', 'tsx', 'server/mesh-server.ts'], { env: { ...process.env, PORT: String(port), NALAMMESH_AUTH_SECRET: SECRET, NALAMMESH_RELAY_STORE_FILE: file }, stdio: 'ignore' });
    let steps = 0;
    for (let i = 0; i < 100 && steps === 0; i += 1) {
        await new Promise(resolve => setTimeout(resolve, 200));
        steps = escalations((JSON.parse(readFileSync(file, 'utf8')) as { referrals: { referral: ReferralRecord }[] }).referrals[0].referral).length;
    }
    child.kill();
    check('started after a power cut, it escalates what was missed, with no device connected', steps === 1, String(steps));
    rmSync(dir, { recursive: true, force: true });
}

print('\n8. DEVICE');
{
    const { useReferralStore } = await import('../stores/referralStore');
    const { useAuthStore } = await import('../stores/authStore');
    // What the device sends to the relay, by referral.
    const offered: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
        if (String(url).includes('/api/referrals/publish')) offered.push((JSON.parse(String(init?.body)) as { referral: ReferralRecord }).referral.id);
        return new Response('{"ok":true}', { status: 200 });
    }) as typeof fetch;
    const session = (id: string) => ({ userId: id, staffId: user(id).staffId, name: user(id).name, role: user(id).role, facilityId: user(id).facilityId, facilityName: '', token: 'token', tokenExpiresAt: Date.now() + 3_600_000 }) as never;
    const other = { ...emergency('REF-61', 12), fromFacilityId: 'sc-other', toFacilityId: 'phc-other' };
    const load = () => useReferralStore.setState({ referrals: [emergency('REF-60', 12), other], notifications: [], loaded: true });

    useAuthStore.setState({ session: session(ANM) });
    load();
    const changed = await useReferralStore.getState().sweep(NOW);
    await new Promise(resolve => setTimeout(resolve, 300));
    check('the device keeps its own clock on everything it holds', changed === 2 && useReferralStore.getState().referrals.every(r => escalations(r).length === 1), String(changed));
    check('it shares the step of its own facility\'s referral', offered.includes('REF-60'), offered.join());
    check('it does not offer one between two other facilities, which the relay refuses with an error on screen', !offered.includes('REF-61'), offered.join());
    globalThis.fetch = realFetch;
}

print('\n9. BAD RECORD');
{
    const logged: string[] = [];
    const s = await start({ clockOnRequests: true, log: (message, data) => logged.push(`${message} ${JSON.stringify(data ?? {})}`) });
    const anm = await s.login(ANM);
    const offer = (ref: object) => s.call('/api/referrals/publish', anm, { referral: ref, notifications: [] });
    const numbered = await offer({ ...emergency('REF-70', 1), fromFacilityName: 7 });
    check('a referral whose facility name is not text is refused, and the reason says which field', numbered.status === 400 && /fromFacilityName/.test(String(numbered.body.error)), JSON.stringify(numbered));
    const undated = await offer({ ...emergency('REF-71', 1), referredAt: 'soon' });
    check('…so is one whose date is not a date (it used to read as "no network")', undated.status === 400 && /referredAt/.test(String(undated.body.error)), JSON.stringify(undated));
    check('a sound one is taken', (await offer(emergency('REF-72', 1))).status < 300);

    // Two that an earlier relay took, and one real emergency behind them.
    await s.hold({ ...emergency('REF-73', 12), fromFacilityName: 7 as never }, 12);
    await s.hold({ ...emergency('REF-74', 12), referredAt: 'soon' }, 12);
    await s.hold(emergency('REF-75', 12), 12);
    await s.relay.runClock(NOW).catch(() => undefined);
    check('with two bad referrals in the store, a real emergency is still escalated', escalations(await s.held('REF-75')).length === 1);
    check('…and so is the one with only a bad name', escalations(await s.held('REF-73')).length === 1);
    check('the one that cannot be read is named in the log', logged.some(l => l.includes('REF-74')), logged.slice(-3).join(' | '));
    const news = await s.call('/api/referrals/since/0', await s.login(MO));
    check('a hosted relay still answers the hospital\'s device', news.status === 200 && ((news.body.referrals ?? []) as { referral: ReferralRecord }[]).some(e => e.referral.id === 'REF-75'), `${news.status} ${String(news.body.error ?? '')}`);
    await s.stop();

    const { useReferralStore } = await import('../stores/referralStore');
    useReferralStore.setState({ referrals: [{ ...emergency('REF-76', 12), timeline: undefined as never }, emergency('REF-77', 12)], notifications: [], loaded: true });
    await useReferralStore.getState().sweep(NOW).catch(() => 0);
    check('an open app also goes on to the next referral', escalations(useReferralStore.getState().referrals.find(r => r.id === 'REF-77')).length === 1);
}

print(failures ? `\n${failures} FAILED` : '\nAll escalation checks passed.');
process.exit(failures ? 1 : 0);
