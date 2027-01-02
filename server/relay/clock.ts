/**
 * The escalation and reservation clock, run by the relay itself.
 *
 * Every open app runs the same clock (components/referrals/ReferralRuntime.tsx),
 * but an Emergency must not wait for somebody to open one. The steps come from
 * the same function, with the same ids, so the relay's and a device's count once.
 *
 * It runs every 30 seconds on a facility's server (server/mesh-server.ts). The
 * hosted relay has no process that stays up, so there it runs when any device
 * asks for news, and on a schedule for when none does (./hosted.ts,
 * scripts/build-relay-deploy.sh).
 *
 * @module server/relay/clock
 */

import { lastEvent, markDelivered, normalizeReferral, sweepReferrals } from '../../lib/referrals/workflow';
import { REFERRAL_TIMING } from '../../lib/referrals/config';
import type { StaffUser } from '../../lib/auth/users';
import type { NotificationRecord } from '../../types/referral';
import { dhoAlertText, type Alerts } from './alerts';
import { CLOCK_TOLERANCE_MS } from './patientShape';
import type { CachedReferral, ReferralAlert, RelayStore } from './store';

const MINUTE = 60_000;
/** A referral the relay holds unsent for this long was sent: the phone lost signal before saying so. */
const COUNTS_AS_SENT_MS = MINUTE;
/** After this the relay leaves it: a day of reminders has not helped, and the record stays. */
const GIVE_UP_MS = 24 * 60 * MINUTE;
/** This many reminders at the usual interval, then one every REMINDERS_PER_HOUR. */
const FREQUENT_REMINDERS = 3;
const REMINDERS_PER_HOUR = 60 / REFERRAL_TIMING.EMERGENCY_REALERT_MINUTES;
/** Texts to the District Health Officer for one sending of a referral. */
const MAX_TEXTS = 3;
/** A text still "sending" after this was cut off with the server that sent it. */
const SENDING_MS = 2 * MINUTE;

export interface ClockOptions {
    store: RelayStore;
    /** Everyone who may be notified. */
    directory: () => Promise<readonly StaffUser[]>;
    /** The receiving facility's number, for the text. */
    phoneOf: (facilityId: string) => Promise<string | undefined>;
    /** Pass a change on to connected devices. */
    changed: (entry: CachedReferral, fresh: NotificationRecord[]) => void;
    alerts: Alerts | null;
    /** Referrals nobody is ever texted about (the demonstration ones). */
    neverText: (referralId: string) => boolean;
    log: (message: string, data?: object) => void;
}

/** The entry as the clock leaves it at `now`: the same object when nothing is due. */
function advance(entry: CachedReferral, now: number, directory: readonly StaffUser[]): { entry: CachedReferral; fresh: NotificationRecord[] } {
    const stay = { entry, fresh: [] };
    let ref = normalizeReferral(entry.referral);

    // Reached the relay, but the phone lost signal before recording "sent".
    if (ref.priority === 'EMERGENCY' && ref.status === 'CREATED' && !ref.fromSlip && now - entry.ts >= COUNTS_AS_SENT_MS) {
        const delivered = markDelivered(ref, new Date(entry.ts).toISOString(), 'RELAY');
        if (delivered?.ok) ref = delivered.referral;
    }
    // A phone whose clock is ahead: its steps count from when they got here,
    // or the ten minutes would start hours from now.
    if (ref.timeline.some(e => Date.parse(e.at) > now + CLOCK_TOLERANCE_MS)) {
        const arrived = new Date(Math.min(entry.ts, now)).toISOString();
        ref = { ...ref, timeline: ref.timeline.map(e => (Date.parse(e.at) > now + CLOCK_TOLERANCE_MS ? { ...e, at: arrived } : e)) };
    }

    const [update] = sweepReferrals([ref], now, directory);
    if (!update) return stay;
    if (update.event.action === 'EMERGENCY_ESCALATION') {
        const sent = lastEvent(ref, 'SEND')!;
        if (now - Date.parse(sent.at) > GIVE_UP_MS) return stay;
        const before = ref.escalation?.sendEventId === sent.id ? ref.escalation.level : 0;
        if (before >= FREQUENT_REMINDERS && update.referral.escalation!.level - before < REMINDERS_PER_HOUR) return stay;
    }
    const seen = new Set(entry.notifications.map(n => n.id));
    const fresh = update.notifications.filter(n => !seen.has(n.id));
    return { entry: { ...entry, referral: update.referral, notifications: [...entry.notifications, ...fresh].slice(-60), ts: now }, fresh };
}

/** The text now due about this referral, claimed as being sent; null when none is. */
function nextText({ referral: ref, alert }: CachedReferral, now: number): ReferralAlert | null {
    if (ref.priority !== 'EMERGENCY' || (ref.status !== 'SENT' && ref.status !== 'DELIVERED')) return null;
    const sent = lastEvent(ref, 'SEND');
    if (!sent) return null;
    const waited = now - Date.parse(sent.at);
    if (waited < REFERRAL_TIMING.EMERGENCY_ACK_MINUTES * MINUTE || waited > GIVE_UP_MS) return null;
    const last = alert?.sendEventId === sent.id ? alert : null;
    const claim = (texts: number, tries: number): ReferralAlert => ({ sendEventId: sent.id, state: 'SENDING', at: now, texts, tries });
    if (!last) return claim(0, 1);
    const since = now - last.at;
    if (last.state === 'SENT') return last.texts < MAX_TEXTS && since >= REFERRAL_TIMING.EMERGENCY_REALERT_MINUTES * MINUTE ? claim(last.texts, 1) : null;
    // Refused or cut off: again after 1, 2, 4, 8 and then every 10 minutes.
    const wait = last.state === 'SENDING' ? SENDING_MS : Math.min(2 ** (last.tries - 1), 10) * MINUTE;
    return since >= wait ? claim(last.texts, last.tries + 1) : null;
}

export function createClock({ store, directory, phoneOf, changed, alerts, neverText, log }: ClockOptions) {
    const textFor = (entry: CachedReferral, now: number) => (alerts && !neverText(entry.referral.id) ? nextText(entry, now) : null);

    const failed = (id: string, error: unknown) => log('The referral clock failed on one referral; it runs again', { id, error: error instanceof Error ? error.message : String(error) });

    /** Whether anything is due. A referral that cannot be read is logged and left: the others must still be escalated. */
    function isDue(entry: CachedReferral, now: number): boolean {
        try {
            return advance(entry, now, []).entry !== entry || Boolean(textFor(entry, now));
        } catch (error) {
            failed(entry.referral.id, error);
            return false;
        }
    }

    /** Send a claimed text, then record what became of it. */
    async function text(entry: CachedReferral, claim: ReferralAlert, now: number): Promise<void> {
        const { referral: ref } = entry;
        const minutes = Math.floor((now - Date.parse(lastEvent(ref, 'SEND')!.at)) / MINUTE);
        const message = dhoAlertText(ref, minutes, await phoneOf(ref.toFacilityId).catch(() => undefined));
        const results = await Promise.allSettled(alerts!.phones.map(to => alerts!.send(to, message)));
        const failed = results.flatMap(r => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : String(r.reason)] : []));
        const reached = results.length - failed.length;
        if (failed.length) log('Text to the District Health Officer not sent', { id: ref.id, failed: failed.length, of: results.length, reason: failed[0] });
        if (reached) log('Text sent to the District Health Officer', { id: ref.id, minutes, numbers: reached });
        // One number reached is the officer told: trying again would text that one twice.
        const outcome: ReferralAlert = reached ? { ...claim, state: 'SENT', texts: claim.texts + 1 } : { ...claim, state: 'FAILED' };
        await store.withLock(`referral:${ref.id}`, async () => {
            const held = await store.getReferral(ref.id);
            if (held?.alert?.sendEventId === claim.sendEventId && held.alert.at === claim.at) await store.putReferral({ ...held, alert: outcome });
        });
    }

    /**
     * Take every step due at `now`; returns how many referrals changed.
     * `listed`: what the caller has just read from the store, to read it once.
     */
    async function run(now = Date.now(), listed?: readonly CachedReferral[]): Promise<number> {
        let count = 0;
        const texts: Promise<void>[] = [];
        for (const { referral: { id } } of (listed ?? await store.listReferrals()).filter(e => isDue(e, now))) {
            try {
                // Read again under the lock: an answer may have come meanwhile,
                // or another server may be running the same clock.
                await store.withLock(`referral:${id}`, async () => {
                    const held = await store.getReferral(id);
                    if (!held) return;
                    const next = advance(held, now, await directory());
                    const claim = textFor(next.entry, now);
                    if (next.entry === held && !claim) return;
                    const entry = claim ? { ...next.entry, alert: claim } : next.entry;
                    await store.putReferral(entry);
                    if (next.entry !== held) {
                        count += 1;
                        changed(entry, next.fresh);
                    }
                    if (claim) texts.push(text(entry, claim, now));
                });
            } catch (error) {
                failed(id, error);
            }
        }
        for (const result of await Promise.allSettled(texts)) {
            if (result.status === 'rejected') log('Recording a text failed', { error: String(result.reason) });
        }
        return count;
    }

    return { run };
}
