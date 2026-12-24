/**
 * A referral arriving from the mesh never overwrites a newer stored copy —
 * `npx tsx scripts/verify-referral-ingest.mts`
 *
 * stores/referralStore.ts `ingest` merges what arrives with what this device
 * already holds. The screen's list in memory is not the whole of that: a tab
 * that has not loaded its referrals yet (or a background tab) holds none, and
 * merging against nothing would write the older incoming copy over the newer
 * one in IndexedDB — losing an acceptance, a dispatch or a comment.
 *
 *   1. EMPTY MEMORY   an older copy arriving while nothing is loaded leaves the
 *                     stored, newer copy as it is
 *   2. MERGE          a copy with one new event and an older status is merged
 *                     with the stored copy: both sides' events are kept and the
 *                     newer status stands
 *   3. NEW            a referral this device has never held is stored as it is
 */

import 'fake-indexeddb/auto';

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

// Offline: nothing here should reach a network.
Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
globalThis.fetch = (async () => { throw new TypeError('fetch failed'); }) as typeof fetch;

const wf = await import('../lib/referrals/workflow');
const { saveReferral, getReferral } = await import('../lib/db');
const { useReferralStore } = await import('../stores/referralStore');
const { SEED_USERS } = await import('../lib/auth/users');
const { FACILITY_NETWORK } = await import('../lib/data/facilities');

const user = (id: string) => SEED_USERS.find(u => u.id === id)!;
const actor = (id: string) => wf.actorFromUser(user(id), user(id).facilityId ?? undefined);
const fac = (id: string) => {
    const f = FACILITY_NETWORK.find(x => x.id === id)!;
    return { id: f.id, name: f.name, type: f.type };
};
const T0 = Date.parse('2026-11-15T08:00:00.000Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();
const must = <T extends { ok: boolean }>(r: T, label: string) => {
    if (!r.ok) throw new Error(`${label}: ${(r as unknown as { message: string }).message}`);
    return r as Extract<T, { ok: true }>;
};

function referral(id: string) {
    let ref = must(wf.createReferral({
        id, eventId: `${id}:c`, at: at(0),
        patient: { id: `p-${id}`, name: 'Ingest Test', age: 26, gender: 'F' },
        from: fac('sc-kothi'), to: fac('phc-bhamragad'),
        reason: 'Bleeding in late pregnancy', priority: 'EMERGENCY', transportMode: 'AMBULANCE_102',
    }, actor('u-anm-kothi')), 'create').referral;
    ref = must(wf.applyAction(ref, { action: 'SEND', actor: actor('u-anm-kothi'), at: at(0), eventId: `${id}:s` }), 'send').referral;
    return ref;
}
const step = (ref: ReturnType<typeof referral>, action: 'OPEN' | 'ACKNOWLEDGE', min: number, eventId: string) =>
    must(wf.applyAction(ref, { action, actor: actor('u-mo-bhamragad'), at: at(min), eventId }), action).referral;

print('\n1. EMPTY MEMORY');
{
    const sent = referral('ref-ingest-1');
    const newer = step(step(sent, 'OPEN', 2, 'i1:o'), 'ACKNOWLEDGE', 3, 'i1:a');
    await saveReferral(newer);
    useReferralStore.setState({ referrals: [] });
    check('the screen holds nothing yet', useReferralStore.getState().referrals.length === 0);
    await useReferralStore.getState().ingest(sent, []);
    const stored = await getReferral(newer.id);
    check('an older copy arriving leaves the stored status as it was', stored?.status === 'ACKNOWLEDGED', stored?.status);
    check('…and every stored event', stored?.timeline.length === newer.timeline.length && newer.timeline.every(e => stored?.timeline.some(x => x.id === e.id)),
        stored?.timeline.map(e => e.id).join(','));
}

print('\n2. MERGE');
{
    const sent = referral('ref-ingest-2');
    const storedCopy = step(step(sent, 'OPEN', 2, 'i2:o'), 'ACKNOWLEDGE', 3, 'i2:a');
    await saveReferral(storedCopy);
    // Another device commented on the copy it had before the acknowledgement.
    const theirs = must(wf.addComment(sent, actor('u-anm-kothi'), 'Mother travelling with her', at(1), 'i2:cm'), 'comment').referral;
    useReferralStore.setState({ referrals: [] });
    await useReferralStore.getState().ingest(theirs, []);
    const stored = await getReferral(storedCopy.id);
    check('the incoming comment is kept', stored?.comments.some(c => c.id === 'i2:cm') === true);
    check('…and so is the stored acknowledgement, with its status', stored?.status === 'ACKNOWLEDGED' && stored.timeline.some(e => e.id === 'i2:a'), stored?.status);
    const shown = useReferralStore.getState().referrals.find(r => r.id === storedCopy.id);
    check('…and the screen shows the merged copy, not the older one', shown?.status === 'ACKNOWLEDGED' && shown.comments.some(c => c.id === 'i2:cm'), shown?.status);
}

print('\n3. NEW');
{
    const fresh = referral('ref-ingest-3');
    useReferralStore.setState({ referrals: [] });
    await useReferralStore.getState().ingest(fresh, []);
    const stored = await getReferral(fresh.id);
    check('a referral never held here is stored as it arrived', stored?.status === 'SENT' && stored.timeline.length === fresh.timeline.length, stored?.status);
}

print(failures === 0 ? '\nverify-referral-ingest — all checks passed' : `\nverify-referral-ingest — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
