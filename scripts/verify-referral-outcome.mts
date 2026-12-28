/**
 * A referral is of use even where the hospital has no NalamMesh —
 * `npm run verify:referral-outcome`
 *
 * It used to need everyone at once: unless the hospital had accounts and
 * someone opened it, a referral stayed "sent" for ever. The sending centre can
 * now record what it was told of the patient, and the hospital can answer from
 * the slip or the SMS with no app and no account.
 *
 *   1. REPORT   who may record one, and what it changes and does not
 *   2. CLOCK    an emergency the hospital has answered is not escalated
 *   3. LINK     the address on the slip and in the SMS, and what they give away
 *   4. RELAY    the slip's key opens one referral and adds a reply, no more
 *   5. HELD     a reply that comes before the referral waits for it
 *   6. DEVICE   the sender's phone gets the reply, and tells the district
 *   7. WORDS    in the reader's language
 */

import 'fake-indexeddb/auto';
import type { AddressInfo } from 'node:net';
import type { ReferralRecord } from '../types/patient';
import type { ReportCode, ReportSource } from '../types/referral';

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

const wf = await import('../lib/referrals/workflow');
const { readSlipCode, slipCode, slipSms, looksLikeSlip } = await import('../lib/referrals/slip');
const { readSmsReply, replyBase, slipAddress, smsReplyLink } = await import('../lib/referrals/replyLink');
const { newReplyKey } = await import('../lib/ids');
const { noteText } = await import('../lib/referrals/words');
const { notificationText } = await import('../lib/notifications/words');
const { SEED_USERS, DEMO_PIN } = await import('../lib/auth/users');
const { FACILITY_NETWORK } = await import('../lib/data/facilities');
const { createRelay } = await import('../server/relay/app');
const { MemoryStore } = await import('../server/relay/store');
const { MAX_HELD_REPLIES, MAX_SLIP_MISSES, MAX_SLIP_REPLIES } = await import('../server/relay/slipReply');
const { qrMatrix } = await import('../lib/qr');
const { getSyncQueue } = await import('../lib/db');
const { useReferralStore } = await import('../stores/referralStore');
const { useAuthStore } = await import('../stores/authStore');
const jsQR = (await import('jsqr')).default;

const user = (id: string) => SEED_USERS.find(u => u.id === id)!;
const fac = (id: string) => {
    const f = FACILITY_NETWORK.find(x => x.id === id);
    return f && { id: f.id, name: f.name, type: f.type };
};
const actor = (id: string) => wf.actorFromUser(user(id), fac(user(id).facilityId ?? '')?.name);
const ANM = 'u-anm-kothi', OTHER_ANM = 'u-anm-govindpur', MO = 'u-mo-bhamragad';
const PHC = fac('phc-bhamragad')!;
const CHC = FACILITY_NETWORK.find(f => f.type === 'CHC')!;
const BASE = 'https://relay.example.org';
const T0 = Date.now() - 60 * 60_000;
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const must = <T extends { ok: boolean }>(r: T, label: string) => {
    if (!r.ok) throw new Error(`${label}: ${JSON.stringify(r)}`);
    return r as Extract<T, { ok: true }>;
};
let serial = 0;
function raise(over: Partial<Parameters<typeof wf.createReferral>[0]> = {}): ReferralRecord {
    serial += 1;
    const id = `REF-261228-${serial.toString(16).toUpperCase().padStart(10, '0')}`;
    return must(wf.createReferral({
        id, eventId: `create-${id}`, at: at(0), patient: { id: `PAT-${serial}`, name: 'Savita Phatangare', age: 26, gender: 'F' },
        from: fac('sc-kothi')!, to: PHC, reason: 'Savita has heavy bleeding after delivery', priority: 'EMERGENCY', transportMode: 'AMBULANCE_108',
        vitals: { spo2: 91, heartRate: 128, bloodPressure: { systolic: 82, diastolic: 50 }, injuryType: 'Savita bleeding' }, replyKey: newReplyKey(), ...over,
    }, actor(ANM)), 'create').referral;
}
const send = (ref: ReferralRecord, min = 1) => must(wf.applyAction(ref, { action: 'SEND', actor: actor(ANM), at: at(min), eventId: `${ref.id}:send:${ref.timeline.length}`, sentVia: 'RELAY' }), 'send').referral;
const step = (ref: ReferralRecord, action: 'OPEN' | 'ACKNOWLEDGE' | 'ACCEPT' | 'MARK_ARRIVED', min: number) =>
    must(wf.applyAction(ref, { action, actor: actor(MO), at: at(min), eventId: `${ref.id}:${action}`, ...(action === 'ACCEPT' ? { override: { reason: 'no bed listed' } } : {}) }), action).referral;
const tell = (ref: ReferralRecord, code: ReportCode, min: number, extra: { source?: ReportSource; reason?: 'NO_BED' | 'OTHER'; text?: string; by?: string } = {}) =>
    wf.applyAction(ref, { action: 'REPORT', actor: actor(extra.by ?? ANM), at: at(min), eventId: `${ref.id}:report:${code}:${min}`, report: { code, source: extra.source ?? 'HOSPITAL_PHONE', reason: extra.reason, text: extra.text } });
const told = (...args: Parameters<typeof tell>) => must(tell(...args), 'report').referral;

print('\n1. REPORT');
{
    const sent = send(raise());
    check('the sending centre may record what it was told while nobody answers', wf.availableActions(actor(ANM), sent, T0).join() === 'REPORT', wf.availableActions(actor(ANM), sent, T0).join());
    check('another centre may not', !tell(sent, 'ARRIVED', 5, { by: OTHER_ANM }).ok);
    check('nor the hospital, which records it as its own step', !tell(sent, 'ARRIVED', 5, { by: MO }).ok);
    check('nor may the sender say that it came from the slip', !tell(sent, 'ARRIVED', 5, { source: 'SLIP_REPLY' }).ok);
    const cases: [ReportCode, ReturnType<typeof wf.standingOf>, ReturnType<typeof wf.stageOf>, boolean][] = [
        ['WILL_TAKE', 'ACCEPTED', 'ACCEPTED', false], ['CANNOT_TAKE', 'REJECTED', 'CLOSED', false], ['ARRIVED', 'PATIENT_ARRIVED', 'AT_FACILITY', true],
        ['ADMITTED', 'ADMITTED', 'AT_FACILITY', true], ['TREATED', 'DISCHARGED', 'CLOSED', true], ['ELSEWHERE', 'ENDED', 'CLOSED', true], ['NOT_GONE', 'ENDED', 'CLOSED', true], ['DIED', 'ENDED', 'CLOSED', true],
    ];
    for (const [code, standing, stage, known] of cases) {
        const r = told(sent, code, 10);
        check(`${code}: stands as ${standing}, ${known ? 'outcome known' : 'outcome not known yet'}`, wf.standingOf(r) === standing && wf.stageOf(r) === stage && wf.outcomeKnown(r) === known, `${wf.standingOf(r)} ${wf.stageOf(r)} ${wf.outcomeKnown(r)}`);
        if (r.status !== 'SENT') check(`${code} leaves the hospital's own status alone`, false, r.status);
    }
    check('the hospital\'s own record outweighs what was said on the phone', wf.standingOf(step(step(step(told(sent, 'NOT_GONE', 5), 'OPEN', 6), 'ACCEPT', 7), 'MARK_ARRIVED', 8)) === 'PATIENT_ARRIVED');
    check('the latest report counts', wf.standingOf(told(told(sent, 'WILL_TAKE', 5), 'ADMITTED', 9)) === 'ADMITTED' && wf.standingOf(told(told(sent, 'ADMITTED', 9), 'WILL_TAKE', 5)) === 'ADMITTED');

    const reroute = (r: ReferralRecord) => wf.applyAction(r, { action: 'REROUTE', actor: actor(ANM), at: at(20), eventId: `${r.id}:rr`, reroute: { id: CHC.id, name: CHC.name, type: CHC.type } });
    check('no re-routing while the first hospital may still answer', !reroute(sent).ok);
    const refused = told(sent, 'CANNOT_TAKE', 10, { reason: 'NO_BED', text: 'both beds taken' });
    const again = must(reroute(refused), 'reroute').referral;
    check('after "cannot take" the sender may choose another hospital', wf.needsAnotherFacility(refused) && again.toFacilityId === CHC.id && again.routeHistory?.[0].code === 'NO_BED' && again.routeHistory[0].detail === 'both beds taken', JSON.stringify(again.routeHistory));
    const slowPhone = must(wf.applyAction(refused, { action: 'REROUTE', actor: actor(ANM), at: at(8), eventId: `${refused.id}:slow`, reroute: { id: CHC.id, name: CHC.name, type: CHC.type } }), 'reroute').referral;
    check('…even where the phone that re-routes it has a slow clock', wf.reportOf(slowPhone) === null && !wf.needsAnotherFacility(slowPhone));
    check('…and starts afresh there', wf.reportOf(again) === null && wf.standingOf(again) === 'CREATED' && wf.isOpenCase(again));
    check('…and the relay takes it', wf.verifyPublishedReferral(refused, send(again, 21)).ok && wf.verifyPublishedReferral(undefined, send(again, 21)).ok, JSON.stringify(wf.verifyPublishedReferral(refused, send(again, 21))));

    const there = step(step(sent, 'OPEN', 6), 'ACCEPT', 7);
    const both = wf.mergeReferral(told(sent, 'ADMITTED', 30), there);
    check('a report made offline and the hospital\'s later steps are both kept', both.status === 'ACCEPTED' && wf.standingOf(both) === 'ADMITTED' && wf.mergeReferral(there, told(sent, 'ADMITTED', 30)).status === 'ACCEPTED', both.status);
    const forged = { ...told(sent, 'ADMITTED', 10) };
    forged.timeline = forged.timeline.map(e => (e.report ? { ...e, report: { ...e.report, code: 'CURED' as never } } : e));
    check('the relay refuses a report it does not know', !wf.verifyPublishedReferral(sent, forged).ok);
}

print('\n2. CLOCK');
{
    const sent = send(raise());
    const later = T0 + 30 * 60_000;
    check('an emergency nobody answers is escalated', wf.sweepReferrals([sent], later, SEED_USERS).some(u => u.event.action === 'EMERGENCY_ESCALATION'));
    check('one the hospital has answered on the phone is not', wf.sweepReferrals([told(sent, 'WILL_TAKE', 5)], later, SEED_USERS).length === 0);
}

print('\n3. LINK');
{
    const ref = raise();
    check('no address to print: the code is the app\'s own, as before', replyBase() === null && /^NMR1:/.test(slipCode(ref)));
    process.env.NEXT_PUBLIC_REPLY_URL = 'http://not-secure.example';
    check('an address without HTTPS is not printed', replyBase() === null);
    process.env.NEXT_PUBLIC_REPLY_URL = `${BASE}/`;
    check('the address comes from NEXT_PUBLIC_REPLY_URL', replyBase() === BASE);
    const code = slipCode(ref);
    check('with one, any phone\'s camera opens the slip\'s code', new RegExp(`^${BASE.replace(/\./g, '\\.')}/reply#\\d+$`).test(code), code.slice(0, 60));
    const scan = (text: string) => {
        const m = qrMatrix(text), scale = 4, size = (m.length + 8) * scale;
        const data = new Uint8ClampedArray(size * size * 4).fill(255);
        m.forEach((row, r) => row.forEach((dark, c) => {
            if (dark) for (let y = 0; y < scale; y++) for (let x = 0; x < scale; x++) data.fill(0, (((r + 4) * scale + y) * size + (c + 4) * scale + x) * 4, (((r + 4) * scale + y) * size + (c + 4) * scale + x) * 4 + 3);
        }));
        return jsQR(data, size, size)?.data;
    };
    check('an independent reader gets it back', scan(code) === code);
    const got = readSlipCode(code, fac);
    const { fromSlip: _s, ...read } = got.ok ? got.referral : ({} as ReferralRecord);
    check('the app reads the same referral from it, key and all', got.ok && looksLikeSlip(code) && read.id === ref.id && read.patientName === ref.patientName && read.reason === ref.reason && read.replyKey === ref.replyKey, JSON.stringify(got).slice(0, 200));
    check('…from whichever site printed it', readSlipCode(code.replace(BASE, 'https://another.example/app'), fac).ok);
    const damaged = [code.slice(0, -1), `${code.slice(0, 80)}${code[80] === '9' ? '8' : '9'}${code.slice(81)}`, `${code}1`];
    check('a damaged one is refused', damaged.every(c => !readSlipCode(c, fac).ok));
    const long = raise({ reason: 'पोटात खूप दुखते आणि उलट्या होतात. '.repeat(60), clinicalSummary: 'Long summary. '.repeat(80), patient: { id: 'PAT-L', name: 'सविता फटांगरे', age: 26, gender: 'F' } });
    const longCode = slipCode(long);
    const longRead = readSlipCode(longCode, fac);
    check('a very long reason is cut, and the code still reads from paper (97 modules)', longRead.ok && longRead.referral.reason.endsWith('…') && qrMatrix(longCode).length <= 97 && scan(longCode) === longCode, `${qrMatrix(longCode).length}`);
    process.env.NEXT_PUBLIC_REPLY_URL = `https://${'health-department-of-maharashtra.'.repeat(2)}gov.in/nalammesh`;
    check('…with a long address too', qrMatrix(slipCode(long)).length <= 97 && readSlipCode(slipCode(long), fac).ok, `${qrMatrix(slipCode(long)).length}`);
    process.env.NEXT_PUBLIC_REPLY_URL = BASE;

    const link = smsReplyLink(ref)!;
    const sms = slipSms(ref, link);
    check('the SMS ends in a short address with the number and the key', sms.endsWith(link) && JSON.stringify(readSmsReply(new URL(link).hash)) === JSON.stringify({ id: ref.id, key: ref.replyKey, round: 0 }), sms);
    check('…names no patient, and fits two messages', !/Savita|Phatangare/i.test(sms) && !sms.includes(ref.patientId) && sms.length <= 306 && /^[\x20-\x7e]+$/.test(sms), `${sms.length}`);
    check('a referral from before the key has the old code and no address', slipAddress({ replyKey: undefined }) === null && smsReplyLink({ ...ref, replyKey: undefined }) === null);
    const keys = new Set(Array.from({ length: 500 }, newReplyKey));
    check('keys are 12 letters none of which looks like another, and do not repeat', keys.size === 500 && [...keys].every(k => /^[0-9A-HJKMNP-TV-Z]{12}$/.test(k)));
}

print('\n4. RELAY');
const store = new MemoryStore();
const relay = createRelay({ store, secret: `verify-outcome-${'s'.repeat(32)}`, trustProxy: true });
const server = relay.app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const call = async (path: string, body: unknown, { token, from = '10.0.0.1' }: { token?: string; from?: string } = {}) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': from, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) as Record<string, unknown> | null };
};
const token = (await call('/api/auth/login', { userId: ANM, pin: DEMO_PIN })).body?.token as string;
const publish = (referral: ReferralRecord) => call('/api/referrals/publish', { referral, notifications: [] }, { token });
const held = async (id: string) => (await store.getReferral(id))?.referral;
let n = 0;
const reply = (ref: ReferralRecord, over: Record<string, unknown> = {}) => ({ id: ref.id, key: ref.replyKey, to: ref.toFacilityId, replyId: `r-${n += 1}`, code: 'ADMITTED', name: 'Dr. A. Patil, MO', ...over });
{
    const ref = send(raise());
    await publish(ref);
    const view = await call('/api/slip/view', { id: ref.id, key: ref.replyKey });
    const seen = JSON.stringify(view.body);
    check('the key opens the referral with no account', view.status === 200 && view.body?.priority === 'EMERGENCY' && (view.body.vitals as { spo2: number }).spo2 === 91, seen);
    check('…without the patient\'s name, even where the reason has it', !/Savita|Phatangare/i.test(seen) && !seen.includes(ref.patientId) && !seen.includes(ref.replyKey!), seen);
    check('a wrong key opens nothing', (await call('/api/slip/view', { id: ref.id, key: newReplyKey() })).status === 404 && (await call('/api/slip/view', { id: ref.id })).status === 400);
    check('a wrong key answers nothing', (await call('/api/slip/reply', reply(ref, { key: newReplyKey() }))).status === 403 && wf.reportOf((await held(ref.id))!) === null);
    for (const [label, over] of [['no name', { name: ' ' }], ['a step it may not take', { code: 'NOT_GONE' }], ['"cannot take" with no reason', { code: 'CANNOT_TAKE' }], ['"other hospital" with no name of it', { code: 'ELSEWHERE' }], ['details without end', { text: 'x'.repeat(601) }]] as const) {
        check(`a reply with ${label} is refused`, (await call('/api/slip/reply', reply(ref, over))).status === 400);
    }
    const good = reply(ref, { text: 'Female ward. Blood given.' });
    const ok = await call('/api/slip/reply', good);
    const after = (await held(ref.id))!;
    const event = wf.reportOf(after)?.event;
    check('the hospital\'s reply is on the referral, as from the slip and with the name as typed', ok.status === 202 && ok.body?.held === false && wf.standingOf(after) === 'ADMITTED' && event?.actor.role === 'SLIP' && event.actor.name === 'Dr. A. Patil, MO' && event.report?.source === 'SLIP_REPLY' && event.report.text === 'Female ward. Blood given.', JSON.stringify(event));
    check('…its status and beds are untouched', after.status === 'SENT' && !after.reservation && !after.arrivedAt, after.status);
    check('the staff at the sending centre are told', (await store.getReferral(ref.id))!.notifications.some(x => x.type === 'REFERRAL_REPORT' && x.recipient_user_id === ANM));
    await call('/api/slip/reply', good);
    check('the same reply sent twice counts once', (await held(ref.id))!.timeline.filter(e => e.action === 'REPORT').length === 1);
    check('the sender\'s phone, which has not heard of it, does not undo it', (await publish(told(ref, 'ARRIVED', 40))).status < 300 && (await held(ref.id))!.timeline.filter(e => e.action === 'REPORT').length === 2);

    const forged = send(raise());
    await publish(forged);
    const event2 = { ...event!, id: `${forged.id}:slip:x` };
    const carried = await publish({ ...forged, timeline: [...forged.timeline, event2] });
    check('a phone cannot put a hospital\'s reply on a referral: it is left out', carried.status < 300 && !(await held(forged.id))!.timeline.some(e => e.actor.role === 'SLIP'), `${carried.status} ${JSON.stringify(carried.body)}`);
    const accept = await publish({ ...forged, timeline: [...forged.timeline, { ...event2, id: 'x2', action: 'ACCEPT', toStatus: 'ACCEPTED', report: undefined }], status: 'ACCEPTED' } as ReferralRecord);
    check('…nor any other step in its name', accept.status === 403, `${accept.status}`);

    const moved = send(raise());
    await publish(moved);
    const no = await call('/api/slip/reply', reply(moved, { code: 'CANNOT_TAKE', reason: 'NO_BED' }));
    const refused = (await held(moved.id))!;
    const next = send(must(wf.applyAction(refused, { action: 'REROUTE', actor: actor(ANM), at: new Date().toISOString(), eventId: `${moved.id}:rr`, reroute: { id: CHC.id, name: CHC.name, type: CHC.type } }), 'reroute').referral, 61);
    check('"cannot take" from the slip lets the sender choose another hospital', no.status === 202 && (await publish(next)).status < 300 && (await held(moved.id))?.toFacilityId === CHC.id);
    const lateReply = await call('/api/slip/reply', reply(moved, { code: 'WILL_TAKE' }));
    check('the first hospital can no longer answer for the second', lateReply.status === 409 && wf.reportOf((await held(moved.id))!) === null, JSON.stringify(lateReply));
    const oldLink = readSmsReply(new URL(smsReplyLink(moved)!).hash)!, newLink = readSmsReply(new URL(smsReplyLink(next)!).hash)!;
    check('its SMS now says where the patient was sent', (await call('/api/slip/view', oldLink)).body?.movedTo === CHC.name && (await call('/api/slip/view', newLink)).body?.id === moved.id);

    const busy = send(raise());
    await publish(busy);
    const statuses: number[] = [];
    for (let i = 0; i <= MAX_SLIP_REPLIES; i++) statuses.push((await call('/api/slip/reply', reply(busy, { code: 'ARRIVED' }), { from: '10.0.0.2' })).status);
    check(`a referral takes ${MAX_SLIP_REPLIES} replies an hour`, statuses.slice(0, -1).every(s => s === 202) && statuses.at(-1) === 429, statuses.join());
    let guess = 0;
    for (let i = 0; i <= MAX_SLIP_MISSES; i++) guess = (await call('/api/slip/view', { id: busy.id, key: newReplyKey() }, { from: '10.0.0.3' })).status;
    check('trying keys is stopped', guess === 429 && (await call('/api/slip/view', { id: busy.id, key: busy.replyKey }, { from: '10.0.0.3' })).status === 429);
    check('…for that address only', (await call('/api/slip/view', { id: busy.id, key: busy.replyKey }, { from: '10.0.0.4' })).status === 200);
}

print('\n5. HELD');
{
    // The village has no signal; the hospital has. The patient and the slip arrive first.
    const ref = raise();
    const early = await call('/api/slip/reply', reply(ref, { code: 'ARRIVED' }), { from: '10.0.1.1' });
    check('a reply to a referral that is still on the sender\'s phone is kept', early.status === 202 && early.body?.held === true && !(await held(ref.id)), JSON.stringify(early));
    await call('/api/slip/reply', reply(ref, { code: 'ADMITTED', key: newReplyKey(), name: 'Someone else' }), { from: '10.0.1.2' });
    await publish(ref);
    const after = (await held(ref.id))!;
    check('it is added when the referral arrives', wf.standingOf(after) === 'PATIENT_ARRIVED', JSON.stringify(after.timeline.map(e => e.action)));
    check('…and one with the wrong key is not', !after.timeline.some(e => e.actor.name === 'Someone else'));
    check('…the sender is told, and nothing is left waiting', (await store.getReferral(ref.id))!.notifications.some(x => x.type === 'REFERRAL_REPORT') && !(await store.getHeldReplies(ref.id)));
    const flood = raise();
    const statuses: number[] = [];
    for (let i = 0; i <= MAX_HELD_REPLIES; i++) statuses.push((await call('/api/slip/reply', reply(flood), { from: '10.0.1.3' })).status);
    check(`only ${MAX_HELD_REPLIES} wait for one referral`, statuses.at(-1) === 429 && (await store.getHeldReplies(flood.id))?.replies.length === MAX_HELD_REPLIES, statuses.join());
}
await new Promise(resolve => server.close(resolve));

print('\n6. DEVICE');
{
    Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
    globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;
    const u = user(ANM);
    const session = { userId: u.id, staffId: u.staffId, name: u.name, role: u.role, facilityId: u.facilityId, facilityName: fac(u.facilityId!)!.name } as never;
    useAuthStore.setState({ session });
    useReferralStore.setState({ referrals: [], notifications: [], loaded: true });
    const made = await useReferralStore.getState().create({
        patient: { id: 'PAT-D', name: 'Savita Phatangare', age: 26, gender: 'F' }, from: fac('sc-kothi')!, to: PHC, reason: 'Fever', priority: 'URGENT', transportMode: 'SELF',
    }, session);
    const mine = () => useReferralStore.getState().referrals.find(r => made.ok && r.id === made.value.id)!;
    check('a new referral has a key', made.ok && /^[0-9A-Z]{12}$/.test(mine().replyKey ?? ''), JSON.stringify(made).slice(0, 200));
    const saved = await useReferralStore.getState().act(mine().id, { action: 'REPORT', report: { code: 'WILL_TAKE', source: 'HOSPITAL_PHONE', text: ' Ask for Sister Jadhav ' } }, session);
    check('the outcome is recorded with no network', saved.ok && wf.reportOf(mine())?.report.text === 'Ask for Sister Jadhav' && wf.standingOf(mine()) === 'ACCEPTED', JSON.stringify(saved).slice(0, 200));
    const answered = must(wf.applyAction(mine(), { action: 'REPORT', actor: { userId: 'slip', role: 'SLIP', name: 'Dr. A. Patil', facilityId: PHC.id, facilityName: PHC.name }, at: new Date(Date.now() + 1000).toISOString(), eventId: 'slip-1', report: { code: 'TREATED', source: 'SLIP_REPLY' } }), 'slip').referral;
    await useReferralStore.getState().ingest(answered, []);
    await new Promise(resolve => setTimeout(resolve, 50));
    check('a reply that comes in closes the referral', wf.stageOf(mine()) === 'CLOSED' && wf.reachedFacility(mine()));
    const queued = (await getSyncQueue()).find(q => q.id === `referral:${mine().id}`);
    check('…and goes on to the district from the sender\'s phone', (queued?.data as ReferralRecord | undefined)?.timeline.some(e => e.id === 'slip-1') === true);
}

print('\n7. WORDS');
{
    const r = told(send(raise()), 'CANNOT_TAKE', 5, { reason: 'NO_BED', text: 'both beds taken' });
    const event = wf.reportOf(r)!.event;
    check('the history in English', noteText(event, 'en') === 'Cannot take the patient: No bed available. By phone from the hospital. both beds taken', noteText(event, 'en'));
    check('in Hindi and Marathi', /बिस्तर उपलब्ध नहीं/.test(noteText(event, 'hi')) && /खाट उपलब्ध नाही/.test(noteText(event, 'mr')) && !/Cannot|phone/.test(noteText(event, 'hi') + noteText(event, 'mr')));
    const bySlip = must(wf.applyAction(r, { action: 'REPORT', actor: { userId: 'slip', role: 'SLIP', name: 'Dr. A. Patil', facilityId: PHC.id, facilityName: PHC.name }, at: at(9), eventId: 's', report: { code: 'ADMITTED', source: 'SLIP_REPLY' } }), 'slip');
    const [note] = wf.notificationsFor(bySlip.referral, bySlip.event, SEED_USERS);
    check('the alert says what the hospital answered', /Admitted/.test(note.message) && /दाखल झाले/.test(notificationText(note, bySlip.referral, 'mr')) && /भर्ती हुए/.test(notificationText(note, bySlip.referral, 'hi')), `${note.message} | ${notificationText(note, bySlip.referral, 'mr')}`);
}

print(failures ? `\n${failures} FAILED` : '\nAll referral outcome checks passed.');
process.exit(failures ? 1 : 0);
