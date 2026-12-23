/**
 * A referral reaches the receiving facility with no network at either end —
 * `npm run verify:referral-slip`
 *
 * The referral used to wait on the sender's phone until the phone found
 * signal, while the patient was already on the road. The slip that travels
 * with the patient now carries the referral itself in a QR code
 * (lib/referrals/slip.ts), and the receiving facility opens it from there.
 *
 *   1. ROUND TRIP  the code is read by an independent reader (jsQR), in Marathi
 *                  too, and rebuilds the same referral
 *   2. REFUSED     a code that is something else, damaged or cut short is not
 *                  turned into a referral
 *   3. SMS         one short English message, with nothing that names the patient
 *   4. MERGE       the sender's own copy completes the slip's, and both sides'
 *                  steps are kept whichever arrives first
 *   5. DEVICE      reading a slip at the receiving facility opens the referral
 *                  there with no network; elsewhere it does not
 *   6. RELAY       the receiving facility may share what its slip says while the
 *                  sender has no signal; the sender's own copy then replaces it
 *   7. CAMERA      the site and both apps may ask for the camera that reads it
 */

import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { ReferralRecord, Vitals } from '../types/patient';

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

const realFetch = globalThis.fetch;
Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;

const { packSlip, readSlipCode, slipCode, slipFields, slipSms } = await import('../lib/referrals/slip');
const { smsNumber } = await import('../lib/sms/fallback');
const wf = await import('../lib/referrals/workflow');
const { qrMatrix } = await import('../lib/qr');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');
const { FACILITY_NETWORK } = await import('../lib/data/facilities');
const { getReferral, getSyncQueue } = await import('../lib/db');
const { useReferralStore } = await import('../stores/referralStore');
const { createRelay } = await import('../server/relay/app');
const { MemoryStore } = await import('../server/relay/store');
const { shortFacilityName } = await import('../lib/utils/shortFacilityName');
const { requirementsFor } = await import('../lib/capacity/requirements');
const jsQR = (await import('jsqr')).default;

const user = (id: string) => SEED_USERS.find(u => u.id === id)!;
const fac = (id: string) => {
    const f = FACILITY_NETWORK.find(x => x.id === id);
    return f && { id: f.id, name: f.name, type: f.type };
};
const actor = (id: string) => wf.actorFromUser(user(id), fac(user(id).facilityId ?? '')?.name);
const T0 = Date.now() - 45 * 60_000;
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const must = <T extends { ok: boolean }>(r: T, label: string) => {
    if (!r.ok) throw new Error(`${label}: ${JSON.stringify(r)}`);
    return r as Extract<T, { ok: true }>;
};
const ANM = 'u-anm-kothi', MO = 'u-mo-bhamragad';
const EVENT = '4b7f0c52-2f0a-4f5e-9d3c-0a1b2c3d4e5f';
const VITALS: Vitals = {
    spo2: 91, heartRate: 128, bloodPressure: { systolic: 82, diastolic: 50 }, respiratoryRate: 26, temperature: 100.8,
    consciousness: 'VOICE', recentDelivery: true, ageYears: 26, dangerSigns: ['POSTPARTUM_BLEEDING'], injuryType: 'बाळंतपणानंतर जास्त रक्तस्त्राव',
};
const MARATHI = 'बाळंतपणानंतर जास्त रक्तस्त्राव, चक्कर येते. Danger sign: heavy bleeding. SpO2 91%, BP 82/50';

function raise(id: string, over: Partial<Parameters<typeof wf.createReferral>[0]> = {}): ReferralRecord {
    return must(wf.createReferral({
        id, eventId: `${EVENT}-${id}`, at: at(0),
        patient: { id: 'PAT-0123456789ABCDEF', name: 'सविता फटांगरे', age: 26, gender: 'F' },
        from: fac('sc-kothi')!, to: fac('phc-bhamragad')!,
        reason: MARATHI, priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
        clinicalSummary: 'Delivered at home at 6 am.', vitals: VITALS, ...over,
    }, actor(ANM)), 'create').referral;
}
/** What a camera sees of the printed code, as the pixels a reader is given. */
function scan(text: string, scale = 4, quiet = 4): string | null {
    const m = qrMatrix(text);
    const size = (m.length + quiet * 2) * scale;
    const data = new Uint8ClampedArray(size * size * 4).fill(255);
    m.forEach((row, r) => row.forEach((dark, c) => {
        if (!dark) return;
        for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) {
            const i = (((r + quiet) * scale + y) * size + (c + quiet) * scale + x) * 4;
            data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }));
    return jsQR(data, size, size)?.data ?? null;
}
const send = (ref: ReferralRecord, min: number, via: 'RELAY' | 'LOCAL_PEER') =>
    must(wf.applyAction(ref, { action: 'SEND', actor: actor(ANM), at: at(min), eventId: `${ref.id}:send:${ref.timeline.at(-1)!.id}`, sentVia: via }), 'send').referral;
const step = (ref: ReferralRecord, action: 'OPEN' | 'ACKNOWLEDGE', min: number) =>
    must(wf.applyAction(ref, { action, actor: actor(MO), at: at(min), eventId: `${ref.id}:${action}` }), action).referral;
const read = (text: string) => readSlipCode(text, fac);

print('\n1. ROUND TRIP');
const original = raise('REF-261223-0A1B2C3D4E');
{
    const code = slipCode(original);
    check('a reader gets the code back exactly', scan(code) === code, `${code.length} characters`);
    check('it is typed by a handheld scanner like any keyboard: capitals, digits and simple signs only', /^[0-9A-Z $%*+\-./:]+$/.test(code), code.slice(0, 40));
    check('the code is small enough to read from paper (at most 97 modules a side)', qrMatrix(code).length <= 97, String(qrMatrix(code).length));
    const got = read(code);
    check('it rebuilds a referral', got.ok, JSON.stringify(got));
    if (got.ok) {
        const r = got.referral;
        check('the same referral: id, patient, facilities, urgency, transport', r.id === original.id && r.patientId === original.patientId
            && r.patientName === original.patientName && r.patientAge === 26 && r.patientGender === 'F'
            && r.fromFacilityId === 'sc-kothi' && r.toFacilityId === 'phc-bhamragad' && r.priority === 'EMERGENCY' && r.transportMode === 'AMBULANCE_102', JSON.stringify(r));
        check('the facility names come from this device\'s own list', r.fromFacilityName === fac('sc-kothi')!.name && r.toFacilityName === fac('phc-bhamragad')!.name && r.toFacilityType === 'PHC');
        check('the reason in Marathi, letter for letter', r.reason === MARATHI, r.reason);
        check('the summary', r.clinicalSummary === 'Delivered at home at 6 am.', r.clinicalSummary);
        const v = r.vitalsAtReferral;
        check('every reading, the delivery and the ticked danger sign', v?.spo2 === 91 && v.heartRate === 128 && v.bloodPressure?.systolic === 82 && v.bloodPressure.diastolic === 50
            && v.respiratoryRate === 26 && v.temperature === 100.8 && v.consciousness === 'VOICE' && v.recentDelivery === true && v.dangerSigns?.[0] === VITALS.dangerSigns![0], JSON.stringify(v));
        check('its history is the sender\'s own first step', r.timeline.length === 1 && r.timeline[0].id === original.timeline[0].id && r.timeline[0].at === original.timeline[0].at
            && r.timeline[0].action === 'CREATE' && r.timeline[0].actor.userId === ANM && r.timeline[0].actor.role === 'ANM', JSON.stringify(r.timeline));
        check('not sent as far as anyone knows, and marked as read from a slip', r.status === 'CREATED' && r.fromSlip === true, `${r.status} ${r.fromSlip}`);
        check('the receiving side gets the same beds and staff to prepare', JSON.stringify(requirementsFor(wf.requirementInputOf(r))) === JSON.stringify(requirementsFor(wf.requirementInputOf(original))));
    }
    check('a reading that was not taken stays not taken', (() => {
        const r = read(slipCode(raise('REF-261223-000000000A', { vitals: { spo2: 0, heartRate: 90, injuryType: 'x', notMeasured: ['spo2', 'bloodPressure'] } })));
        return r.ok && r.referral.vitalsAtReferral?.spo2 === 0 && r.referral.vitalsAtReferral.bloodPressure === undefined && r.referral.vitalsAtReferral.notMeasured?.join() === 'spo2,bloodPressure';
    })());
    const long = raise('REF-261223-000000000B', { reason: `${'पोटात खूप दुखते आणि उलट्या होतात. '.repeat(60)}`, clinicalSummary: 'Long summary. '.repeat(80) });
    const longCode = slipCode(long);
    const longRead = read(longCode);
    check('a very long reason is cut, not refused, and the code stays readable', longRead.ok && longRead.referral.reason.endsWith('…') && qrMatrix(longCode).length <= 97 && scan(longCode) === longCode, String(qrMatrix(longCode).length));
    const emoji = read(slipCode(raise('REF-261223-000000000C', { reason: 'Fell from a tree 🌳, ಬಿದ್ದರು' })));
    check('letters of other scripts survive', emoji.ok && emoji.referral.reason === 'Fell from a tree 🌳, ಬಿದ್ದರು', emoji.ok ? emoji.referral.reason : '');
    const secret = slipCode(raise('REF-261223-000000000D'));
    check('no telephone, ABHA or location is asked for or carried', !/abha|phone|gps/i.test(JSON.stringify(read(secret))));

    // Declined once, sent on to another hospital: the slip names the new one.
    let rerouted = step(send(raise('REF-261223-000000000E'), 1, 'RELAY'), 'OPEN', 2);
    rerouted = must(wf.applyAction(rerouted, { action: 'REJECT', actor: actor(MO), at: at(3), eventId: 'rr:x', reject: { code: 'NO_BED' } }), 'reject').referral;
    const next = FACILITY_NETWORK.find(f => f.type === 'CHC')!;
    rerouted = must(wf.applyAction(rerouted, { action: 'REROUTE', actor: actor(ANM), at: at(4), eventId: 'rr:r', reroute: { id: next.id, name: next.name, type: next.type } }), 'reroute').referral;
    const again = read(slipCode(rerouted));
    check('a referral sent on to a second hospital names that one, and the step that sent it there', again.ok && again.referral.toFacilityId === next.id && again.referral.timeline.at(-1)?.id === 'rr:r', JSON.stringify(again));
}

print('\n2. REFUSED');
{
    const code = slipCode(original);
    const problem = (text: string) => { const r = read(text); return r.ok ? 'read' : r.problem; };
    check('a wristband\'s code is not a referral', problem('PAT-0123456789ABCDEF') === 'NOT_A_SLIP', problem('PAT-0123456789ABCDEF'));
    check('nor is a web address, nor nothing', problem('https://example.com/?x=1') === 'NOT_A_SLIP' && problem('') === 'NOT_A_SLIP');
    check('one cut short is damaged', problem(code.slice(0, 200)) === 'DAMAGED', problem(code.slice(0, 200)));
    check('one with a character changed is damaged', problem(`${code.slice(0, 60)}${code[60] === 'A' ? 'B' : 'A'}${code.slice(61)}`) === 'DAMAGED');
    check('one from a later version of the app says so', problem(code.replace(/^NMR1:/, 'NMR2:')) === 'NEWER_VERSION', problem(code.replace(/^NMR1:/, 'NMR2:')));
    check('spaces and a line end around it do not matter', read(` ${code}\n`).ok);
    const forged = (change: (f: Record<string, unknown>) => void) => {
        const f = JSON.parse(JSON.stringify(slipFields(original))) as Record<string, unknown>;
        change(f);
        return problem(packSlip(f));
    };
    check('the same content packed again reads', forged(() => {}) === 'read');
    check('an id that is not an id is refused', forged(f => { f.i = '../../x y<'; }) === 'DAMAGED');
    check('an urgency that does not exist is refused', forged(f => { f.u = 'Z'; }) === 'DAMAGED');
    check('a sender who may not refer is refused', forged(f => { (f.c as unknown[])[4] = 'SYSTEM'; }) === 'DAMAGED');
    check('a reading that is not a number is refused', forged(f => { (f.v as Record<string, unknown>).s = '<img>'; }) === 'DAMAGED');
    check('an age that is not a number is refused', forged(f => { f.a = 'old'; }) === 'DAMAGED');
}

print('\n3. SMS');
{
    const text = slipSms(original);
    check('one message of plain letters (160 at most)', text.length <= 160 && /^[\x20-\x7e]+$/.test(text), `${text.length}: ${text}`);
    check('urgency, number, age, sex, readings and the danger in English', /EMERGENCY/.test(text) && text.includes(original.id) && /26/.test(text) && /\bF\b/.test(text) && /BP 82\/50/.test(text) && /SpO2 91/.test(text) && /bleeding/i.test(text), text);
    check('where the patient comes from', text.includes(shortFacilityName(original.fromFacilityName)), text);
    check('nothing that names the patient', !text.includes('सविता') && !text.includes(original.patientId), text);
    const latin = slipSms(raise('REF-261223-000000000F', { patient: { id: 'PAT-1', name: 'Savita Phatangare', age: 26, gender: 'F' }, reason: 'Savita has fever' , vitals: undefined }));
    check('…a name in English letters neither, and still one message with no readings', !/Phatangare/.test(latin) && latin.length <= 160, latin);
    check('a mobile number is used as it is', smsNumber('+91 98765 43210') === '+919876543210');
    check('a landline cannot take an SMS: the number is left for the user to fill', smsNumber('+91-2425-022722') === '' && smsNumber(undefined) === '');
}

print('\n4. MERGE');
{
    const slip = must(read(slipCode(original)), 'read').referral;
    // The receiving facility worked from the slip at 40 minutes; the sender's phone found signal at 50.
    const atHospital = step(step(send(slip, 40, 'LOCAL_PEER'), 'OPEN', 41), 'ACKNOWLEDGE', 42);
    const fromNetwork = send(original, 50, 'RELAY');
    check('the sender\'s own copy is news to a device that holds only the slip', wf.isNewer(slip, original) && wf.isNewer(atHospital, fromNetwork));
    check('the slip is no news to a device that holds the referral', !wf.isNewer(original, slip) && !wf.isNewer(fromNetwork, slip));
    const here = wf.mergeReferral(atHospital, fromNetwork);
    check('the receiving facility\'s steps stand although the sender\'s "sent" is dated later', here.status === 'ACKNOWLEDGED', here.status);
    check('one "sent", not two', here.timeline.filter(e => e.action === 'SEND').length === 1);
    check('no longer marked as from a slip', !here.fromSlip);
    const longRef = raise('REF-261223-0000000010', { reason: 'Very long history. '.repeat(60), clinicalSummary: 'More. '.repeat(100) });
    const cut = must(read(slipCode(longRef)), 'read').referral;
    const whole = wf.mergeReferral(step(send(cut, 40, 'LOCAL_PEER'), 'OPEN', 41), send(longRef, 50, 'RELAY'));
    check('what the slip had to cut comes back from the sender\'s copy', whole.reason === longRef.reason && whole.clinicalSummary === longRef.clinicalSummary && whole.vitalsAtReferral?.injuryType === VITALS.injuryType && whole.status === 'DELIVERED', whole.reason.slice(0, 60));
    const other = wf.mergeReferral(original, cut.id === original.id ? cut : slip);
    check('the slip never replaces the sender\'s own words', other.vitalsAtReferral?.injuryType === VITALS.injuryType && !other.fromSlip);
}

print('\n5. DEVICE');
const session = (id: string) => {
    const u = user(id);
    return { userId: u.id, staffId: u.id, name: u.name, role: u.role, facilityId: u.facilityId, facilityName: fac(u.facilityId ?? '')?.name ?? '' } as never;
};
{
    const store = useReferralStore.getState();
    useReferralStore.setState({ referrals: [], notifications: [], loaded: true });
    const code = slipCode(original);
    const wrong = await store.receiveSlip(code, session('u-anm-kothi'));
    check('it does not open at a facility it is not addressed to', !wrong.ok && useReferralStore.getState().referrals.length === 0, JSON.stringify(wrong));
    check('…and says where the patient is expected', !wrong.ok && wrong.message.includes(shortFacilityName(fac('phc-bhamragad')!.name)), wrong.ok ? '' : wrong.message);
    const opened = await store.receiveSlip(code, session(MO));
    check('with no network, the receiving facility opens it', opened.ok, JSON.stringify(opened));
    const held = useReferralStore.getState().referrals.find(r => r.id === original.id);
    check('…as delivered to them, by whom', held?.status === 'SENT' && held.sentVia === 'LOCAL_PEER' && held.timeline.at(-1)?.note?.includes(user(MO).name) === true, JSON.stringify(held?.timeline.at(-1)));
    check('…and it is stored on the device', (await getReferral(original.id))?.status === 'SENT');
    await store.open(original.id, session(MO));
    const ack = await useReferralStore.getState().act(original.id, { action: 'ACKNOWLEDGE' }, session(MO));
    check('they can answer it there and then', ack.ok, JSON.stringify(ack));
    const twice = await store.receiveSlip(code, session(MO));
    check('scanning it again opens the same one, with their answer', twice.ok && twice.value.status === 'ACKNOWLEDGED' && useReferralStore.getState().referrals.filter(r => r.id === original.id).length === 1);
    const bad = await store.receiveSlip('PAT-0123456789ABCDEF', session(MO));
    check('any other code is refused in words', !bad.ok && bad.message.length > 10, JSON.stringify(bad));
    const before = (await getSyncQueue()).filter(q => q.id === `referral:${original.id}`);
    await useReferralStore.getState().ingest(send(original, 50, 'RELAY'), []);
    await new Promise(resolve => setTimeout(resolve, 50));
    const merged = useReferralStore.getState().referrals.find(r => r.id === original.id);
    const queued = await getSyncQueue();
    check('the district record waits for the sender\'s copy, not the slip\'s', before.length === 0 && queued.some(q => q.id === `referral:${original.id}` && !(q.data as ReferralRecord).fromSlip), `${before.length} ${queued.map(q => q.id).join()}`);
    check('when the sender\'s copy arrives it completes this one and keeps their answer', merged?.status === 'ACKNOWLEDGED' && !merged.fromSlip && merged.vitalsAtReferral?.injuryType === VITALS.injuryType, `${merged?.status} ${merged?.fromSlip}`);
}

print('\n6. RELAY');
{
    globalThis.fetch = realFetch;
    const store = new MemoryStore();
    const relay = createRelay({ store, secret: `verify-slip-${'s'.repeat(32)}` });
    const server = relay.app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (path: string, body: unknown, token?: string) => {
        const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
        return { status: res.status, body: await res.json().catch(() => null) as { error?: string; retry?: boolean; token?: string } | null };
    };
    const login = async (id: string) => (await call('/api/auth/login', { userId: id, pin: DEMO_PIN })).body?.token;
    const [anm, mo] = [await login(ANM), await login(MO)];
    const publish = (referral: ReferralRecord, token: string | undefined) => call('/api/referrals/publish', { referral, notifications: [] }, token);
    const held = async (id: string) => (await store.getReferral(id))?.referral;
    const slipOf = (ref: ReferralRecord) => must(read(slipCode(ref)), 'read').referral;
    const answer = (slip: ReferralRecord) => step(step(send(slip, 40, 'LOCAL_PEER'), 'OPEN', 41), 'ACKNOWLEDGE', 42);
    const otherMo = await login(SEED_USERS.find(u => u.role === 'MO' && u.facilityId !== user(MO).facilityId)!.id);

    // The usual case: the hospital has a network, the village does not.
    const ref = raise('REF-261223-0000000020', { reason: 'Very long history. '.repeat(60) });
    const answered = answer(slipOf(ref));
    check('a slip read somewhere it is not addressed to is not taken', (await publish(answered, otherMo)).status === 403 && !(await held(ref.id)));
    check('nor one from the facility that raised it: it has the referral itself', (await publish(slipOf(ref), anm)).status === 409 && !(await held(ref.id)));
    const early = await publish(answered, mo);
    check('from the receiving facility it is, so its other devices and the district see the patient too', early.status < 300 && (await held(ref.id))?.status === 'ACKNOWLEDGED', `${early.status} ${JSON.stringify(early.body)}`);
    check('…marked as a slip\'s copy', (await held(ref.id))?.fromSlip === true);
    check('only the sender\'s own copy completes it', (await publish({ ...answered, fromSlip: undefined }, mo)).status === 409 && (await held(ref.id))?.fromSlip === true);
    const sent = await publish(ref, anm);
    const whole = await held(ref.id);
    check('the sender\'s copy is taken when their phone finds signal', sent.status < 300, `${sent.status} ${JSON.stringify(sent.body)}`);
    check('…its full words replace the slip\'s, the answer stands, and the mark is gone', whole?.reason === ref.reason && whole.status === 'ACKNOWLEDGED' && !whole.fromSlip && whole.timeline.filter(e => e.action === 'CREATE').length === 1, `${whole?.status} ${whole?.reason.length} ${whole?.fromSlip}`);

    // Both came online at once, the sender's copy first.
    const second = raise('REF-261223-0000000021', { reason: 'Very long history. '.repeat(60) });
    await publish(second, anm);
    const late = await publish(answer(slipOf(second)), mo);
    const after = await held(second.id);
    check('after the sender\'s copy, the receiving facility\'s steps are taken from its slip copy without changing a word', late.status < 300 && after?.reason === second.reason && after.status === 'ACKNOWLEDGED' && !after.fromSlip, `${late.status} ${JSON.stringify(late.body)}`);
    check('an unmarked copy with other words is still refused', (await publish({ ...answer(slipOf(second)), fromSlip: undefined }, mo)).status === 403);

    // Someone makes up a slip with a real referral's number.
    const third = raise('REF-261223-0000000022');
    const madeUp = answer({ ...slipOf(third), reason: 'Made up', timeline: [{ ...slipOf(third).timeline[0], id: 'made-up' }] });
    await publish(madeUp, mo);
    const real = await publish(send(third, 50, 'RELAY'), anm);
    const settled = await held(third.id);
    check('a made-up slip does not stand in the way of the real referral', real.status < 300 && settled?.reason === third.reason && settled.status === 'SENT' && !settled.timeline.some(e => e.id === 'made-up'), `${real.status} ${JSON.stringify(real.body)} ${settled?.status}`);
    await new Promise(resolve => server.close(resolve));
}

print('\n7. CAMERA');
{
    const file = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
    check('the site may ask for the camera, and no other site inside it may', /camera=\(self\)/.test(file('vercel.json')));
    const manifest = file('android/app/src/main/AndroidManifest.xml');
    check('the Android app may ask for it, and still installs on a device without one', manifest.includes('"android.permission.CAMERA"') && /android\.hardware\.camera"\s+android:required="false"/.test(manifest));
    check('the iPhone app says why it asks (iOS closes an app that does not)', /<key>NSCameraUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/.test(file('ios/App/App/Info.plist')));
}

print(failures ? `\n${failures} FAILED` : '\nAll referral slip checks passed.');
process.exit(failures ? 1 : 0);
