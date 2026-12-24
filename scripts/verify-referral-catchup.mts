/**
 * Referral catch-up — `npm run verify:referral-catchup`
 *
 * A device that connects asks the relay for every referral since its catch-up
 * point, then moves the point to the relay's time (lib/referrals/transport.ts,
 * applyBatch). The point must never pass a referral that is not yet stored on
 * the device: a new phone whose first sign-in was followed at once by another
 * screen moved the point, lost the unsaved referral with the page, and never
 * asked the relay for it again (found by check:production, 3. RECEIVING MO).
 *
 *   1. SLOW SAVE    the point waits until every referral in the batch is stored
 *   2. FAILED SAVE  a referral that could not be stored keeps the point where it was
 *   3. THROW        a subscriber that throws counts as not stored; nothing escapes
 *   4. NO REFERRALS capacity, tickets and the directory alone move the point,
 *                   and never hold it back
 *   5. NOBODY       with no subscriber, nothing stored the batch: the point stays
 */

import type { ReferralRecord } from '../types/patient';
import type { FacilityResources } from '../types/resources';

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

class MemoryStorage {
    private data = new Map<string, string>();
    getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null; }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
    removeItem(key: string) { this.data.delete(key); }
    clear() { this.data.clear(); }
    key(i: number) { return Array.from(this.data.keys())[i] ?? null; }
    get length() { return this.data.size; }
}
const local = new MemoryStorage();
Object.defineProperty(globalThis, 'localStorage', { value: local, configurable: true });
// One process, no other tabs: without this, Node's BroadcastChannel keeps the check running.
Object.defineProperty(globalThis, 'BroadcastChannel', { value: undefined, configurable: true });

let escaped = 0;
process.on('unhandledRejection', () => { escaped += 1; });

const { applyBatch, onSyncMessage } = await import('../lib/referrals/transport');

const KEY = 'nalammesh-referral-sync-at:u-mo';
const point = () => local.getItem(KEY);
const ref = (id: string) => ({ referral: { id } as unknown as ReferralRecord, notifications: [] });
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

print('\n1. SLOW SAVE');
let release!: () => void;
const saving = new Promise<void>(resolve => { release = resolve; });
const slow = onSyncMessage(async message => {
    if (message.kind === 'referral') await saving;
});
const applying = applyBatch({ referrals: [ref('R-1')], serverTime: 1000 }, KEY);
await tick();
check('while the referral is still being saved, the catch-up point has not moved', point() === null, String(point()));
release();
await applying;
check('once it is stored, the point moves to the relay\'s time', point() === '1000', String(point()));
slow();

print('\n2. FAILED SAVE');
const picky = onSyncMessage(message => (message.kind === 'referral' ? message.referral.id !== 'R-3' : undefined));
await applyBatch({ referrals: [ref('R-2'), ref('R-3')], serverTime: 2000 }, KEY);
check('one referral that could not be stored keeps the point where it was', point() === '1000', String(point()));
picky();
const both = [onSyncMessage(() => true), onSyncMessage(() => false)];
await applyBatch({ referrals: [ref('R-4')], serverTime: 2500 }, KEY);
check('…and so does one subscriber of two that could not store it', point() === '1000', String(point()));
both.forEach(stop => stop());

print('\n3. THROW');
const broken = onSyncMessage(message => {
    if (message.kind === 'referral') throw new Error('QuotaExceededError');
});
await applyBatch({ referrals: [ref('R-5')], serverTime: 3000 }, KEY);
await tick();
check('a subscriber that throws counts as not stored', point() === '1000', String(point()));
check('…and nothing escapes as an unhandled rejection', escaped === 0, `${escaped} escaped`);
broken();

print('\n4. NO REFERRALS');
const capacityFails = onSyncMessage(message => message.kind === 'referral');
await applyBatch({ referrals: [], resources: [{ facilityId: 'phc-x' } as unknown as FacilityResources], serverTime: 4000 }, KEY);
check('a batch with no referrals moves the point', point() === '4000', String(point()));
await applyBatch({ referrals: [ref('R-6')], resources: [{ facilityId: 'phc-x' } as unknown as FacilityResources], serverTime: 5000 }, KEY);
check('capacity that was not stored does not hold the point back (it comes whole with every batch)', point() === '5000', String(point()));
capacityFails();

print('\n5. NOBODY');
await applyBatch({ referrals: [ref('R-7')], serverTime: 6000 }, KEY);
check('with nobody listening, nothing stored the referral and the point stays', point() === '5000', String(point()));

print(failures === 0 ? '\nAll referral catch-up checks passed.\n' : `\n${failures} check(s) FAILED.\n`);
process.exit(failures === 0 ? 0 : 1);
