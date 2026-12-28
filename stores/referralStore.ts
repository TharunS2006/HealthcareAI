/**
 * Referral state for the whole app — referrals, their notifications, and the
 * delivery status of each one.
 *
 * Every change goes the same way:
 *
 *   1. lib/referrals/workflow decides whether it is allowed and what it becomes
 *   2. it is written to IndexedDB (and audited there) — a failed write stops
 *      here and the screen says so; nothing is shown that was not stored
 *   3. the notifications it produced are stored
 *   4. it is published: other tabs at once, other devices through the relay,
 *      and the district cloud through the outbox
 *
 * Delivery is honest. A referral stays CREATED until something confirms it
 * left this device — the relay acknowledging it, or a user at the receiving
 * facility receiving it on a connected session. It is never marked SENT just
 * because it was saved.
 */

import { create } from 'zustand';
import { newReferralId, newReplyKey } from '@/lib/ids';
import { VaultLockedError } from '@/lib/security/vault';
import { v4 as uuidv4 } from 'uuid';
import toast from 'react-hot-toast';
import { sayNow } from '@/lib/hooks/useSay';
import * as wf from '@/lib/referrals/workflow';
import type { ActionInput, FacilityRef, NewReferralInput } from '@/lib/referrals/workflow';
import { REFERRAL_TIMING } from '@/lib/referrals/config';
import {
    getAllReferrals,
    getNotifications,
    getReferral,
    markNotificationsRead,
    saveNotifications,
    saveReferral,
} from '@/lib/db';
import { can } from '@/lib/auth/permissions';
import { actorOf } from '@/lib/auth/session';
import { facilityById } from '@/lib/facilities/directory';
import { readSlipCode } from '@/lib/referrals/slip';
import { publishReferral, wireOf, type RelayOutcome, type WireActor } from '@/lib/referrals/transport';
import { queueReferral } from '@/lib/sync/outbox';
import { REFERRALS_PUSHED_KEY } from '@/lib/sync/syncPoints';
import { shortFacilityName } from '@/lib/utils/shortFacilityName';
import { useDirectoryStore } from './directoryStore';
import { useResourceStore } from './resourceStore';
import { useAuthStore, type StaffSession } from './authStore';
import type { ReferralRecord } from '@/types/patient';
import type { NotificationRecord } from '@/types/referral';

export type StoreResult<T = ReferralRecord> =
    | { ok: true; value: T; warning?: string }
    /** `notSaved`: the write to this device failed, which is worth saying even for a step nobody asked for. */
    | { ok: false; message: string; notSaved?: boolean };

export interface DeliveryState {
    status: RelayOutcome['status'];
    reason?: string;
    at: string;
}

const PUSHED_AT_KEY = REFERRALS_PUSHED_KEY;

/** Referrals being opened right now — two views of one referral must not record two openings. */
const opening = new Set<string>();

const wire = (s: StaffSession | null): WireActor | null => wireOf(s);

/**
 * Changes the relay deferred: this referral also holds another user's change
 * that has not reached the network under their own sign-in yet. Retried as the
 * user who made them (the tab's user, or a simulation pane's), backing off from
 * 3 s to a minute, until the relay accepts or refuses — then forgotten.
 */
const RETRY_FIRST_MS = 3000;
const RETRY_MAX_MS = 60_000;
const RETRY_GIVE_UP_AFTER = 30;
const deferred = new Map<string, { actor: WireActor | null; attempts: number; timer: ReturnType<typeof setTimeout> }>();

/**
 * Counts the times the records locked (unload). A read or write that began
 * before a lock and finishes after it must not put what it read back into
 * memory, where the next person at the device would see it.
 */
let lockEpoch = 0;

const byNewest = (a: NotificationRecord, b: NotificationRecord) => Date.parse(b.created_at) - Date.parse(a.created_at);

/**
 * An alert that reached this device while its records were locked. It could
 * not be stored, so the catch-up asks for it again once they open; until then
 * the lock screen counts it and an Emergency still sounds (at the first touch,
 * on a page not touched since it loaded: lib/notifications/sound.ts). Memory
 * only, and no patient detail: a locked screen may be in front of anyone.
 */
export interface HeldAlert {
    id: string;
    referralId: string;
    recipientUserId: string;
    type: NotificationRecord['type'];
    priority: NotificationRecord['priority'];
    at: string;
}

const MAX_HELD_ALERTS = 100;

/**
 * The device's stored copies, with anything newer already in memory kept: a
 * copy from the mesh stored while the read was under way must not be put back
 * to the older one by it.
 */
function mergeLoaded(stored: ReferralRecord[], inMemory: ReferralRecord[]): ReferralRecord[] {
    const byId = new Map(stored.map(r => [r.id, r]));
    for (const r of inMemory) {
        const kept = byId.get(r.id);
        if (!kept || wf.isNewer(kept, r)) byId.set(r.id, r);
    }
    return [...byId.values()];
}

/** The stored copy of one referral. One that will not open (a damaged row) counts as none, so the copy from the mesh replaces it. */
async function storedCopy(id: string): Promise<ReferralRecord | undefined> {
    try {
        return await getReferral(id);
    } catch (error) {
        if (error instanceof VaultLockedError) throw error;
        return undefined;
    }
}

interface ReferralStore {
    referrals: ReferralRecord[];
    notifications: NotificationRecord[];
    delivery: Record<string, DeliveryState>;
    isLoading: boolean;
    /** True once this device's stored referrals are in memory. False while its records are locked. */
    loaded: boolean;
    /** Alerts that arrived while the records were locked (see HeldAlert). */
    heldAlerts: HeldAlert[];

    loadReferrals: () => Promise<void>;
    /** The records locked: what is in memory is no longer what this device may show or push. */
    unload: () => void;
    /** Raise a referral, always as the signed-in user: nothing raises one automatically. */
    create: (input: Omit<NewReferralInput, 'id' | 'eventId' | 'at'>, session: StaffSession) => Promise<StoreResult>;
    act: (
        referralId: string,
        input: Omit<ActionInput, 'actor' | 'at' | 'eventId'> & { eventId?: string },
        session: StaffSession
    ) => Promise<StoreResult>;
    /** The receiver opened it: SENT → DELIVERED. A no-op for anyone else. */
    open: (referralId: string, session: StaffSession) => Promise<void>;
    comment: (referralId: string, text: string, session: StaffSession) => Promise<StoreResult>;
    escalateOnward: (
        referralId: string,
        target: FacilityRef,
        reason: string,
        priority: ReferralRecord['priority'],
        session: StaffSession
    ) => Promise<StoreResult>;
    /** Record that a CREATED referral left the device (relay ack, or received by a peer at the target). */
    /** `actor`: who publishes the "sent" step — the creator whose publish was acknowledged; the tab's user by default. */
    confirmDelivery: (referralId: string, via: 'RELAY' | 'LOCAL_PEER', receivedBy?: string, actor?: WireActor | null) => Promise<void>;
    /**
     * Open the referral in the QR code on a patient's slip (lib/referrals/slip.ts),
     * with no network at either end. Only at the facility it is addressed to,
     * where it counts as delivered.
     */
    receiveSlip: (code: string, session: StaffSession) => Promise<StoreResult>;
    markRead: (ids: string[]) => Promise<void>;
    /**
     * A referral from another tab, device or the relay. False when it, or its
     * notifications, could not be stored here: the catch-up cursor then stays
     * put and the relay sends it again (lib/referrals/transport.ts applyBatch).
     */
    ingest: (referral: ReferralRecord, notifications: NotificationRecord[]) => Promise<boolean>;
    /** Run the escalation / reservation clock. Returns how many referrals it changed. */
    sweep: (
        now?: number,
        options?: { timing?: { EMERGENCY_ACK_MINUTES: number; EMERGENCY_REALERT_MINUTES: number }; note?: string; onlyIds?: string[] }
    ) => Promise<number>;
    /** Re-offer to the relay whatever it has not acknowledged yet. */
    pushPending: () => Promise<void>;
}

export const useReferralStore = create<ReferralStore>((set, get) => {
    const directory = () => useDirectoryStore.getState().users;

    /** Count and sound what could not be stored while the records are locked: type, priority and time only. */
    const holdAlerts = (notifications: NotificationRecord[]) => {
        if (notifications.length === 0) return;
        set(state => {
            const known = new Set(state.heldAlerts.map(a => a.id));
            const fresh: HeldAlert[] = notifications
                .filter(n => !known.has(n.id) && !n.is_read)
                .map(n => ({ id: n.id, referralId: n.referral_id, recipientUserId: n.recipient_user_id, type: n.type, priority: n.priority, at: n.created_at }));
            if (fresh.length === 0) return state;
            return { heldAlerts: [...fresh, ...state.heldAlerts].slice(0, MAX_HELD_ALERTS) };
        });
    };

    /** Steps 2 and 3. Throws on a failed write so the caller can say so. */
    const persist = async (next: ReferralRecord, notifications: NotificationRecord[]) => {
        const epoch = lockEpoch;
        await saveReferral(next);
        const added = await saveNotifications(notifications);
        if (epoch !== lockEpoch) return; // stored; the records locked meanwhile, so memory stays empty
        set(state => ({
            referrals: [next, ...state.referrals.filter(r => r.id !== next.id)],
            notifications: added.length ? [...added, ...state.notifications].sort(byNewest) : state.notifications,
        }));
    };

    function forgetRetry(id: string): void {
        const entry = deferred.get(id);
        if (entry) clearTimeout(entry.timer);
        deferred.delete(id);
    }

    function scheduleRetry(id: string, actor: WireActor | null): void {
        const attempts = (deferred.get(id)?.attempts ?? 0) + 1;
        forgetRetry(id);
        if (attempts > RETRY_GIVE_UP_AFTER) return; // pushPending picks it up on the next reconnect
        const delay = Math.min(RETRY_FIRST_MS * 2 ** (attempts - 1), RETRY_MAX_MS);
        const timer = setTimeout(() => {
            const current = get().referrals.find(r => r.id === id);
            if (!current) return forgetRetry(id);
            void publishReferral(current, [], actor).then(outcome => {
                if (outcome.status === 'DEFERRED') scheduleRetry(id, actor);
                else if (outcome.status === 'UNAVAILABLE') deferred.set(id, { actor, attempts, timer: setTimeout(() => scheduleRetry(id, actor), RETRY_MAX_MS) });
                else forgetRetry(id);
                set(state => ({ delivery: { ...state.delivery, [id]: { status: outcome.status, reason: outcome.status === 'REFUSED' || outcome.status === 'DEFERRED' ? outcome.reason : undefined, at: new Date().toISOString() } } }));
                if (outcome.status === 'ACKED' && current.status === 'CREATED') void get().confirmDelivery(id, 'RELAY', undefined, actor);
            });
        }, delay);
        deferred.set(id, { actor, attempts, timer });
    }

    /** Step 4. */
    const broadcast = async (next: ReferralRecord, notifications: NotificationRecord[], actor: WireActor | null) => {
        void queueReferral(next);
        const outcome = await publishReferral(next, notifications, actor);
        set(state => ({
            delivery: {
                ...state.delivery,
                [next.id]: { status: outcome.status, reason: outcome.status === 'REFUSED' || outcome.status === 'DEFERRED' ? outcome.reason : undefined, at: new Date().toISOString() },
            },
        }));
        if (outcome.status === 'DEFERRED') scheduleRetry(next.id, actor);
        else forgetRetry(next.id);
        if (outcome.status === 'REFUSED') {
            // The relay applies the same role rules; a refusal means this device
            // and the network disagree about who may do what. Say so loudly.
            toast.error(sayNow(`Change not accepted by the district relay: ${outcome.reason}`, `जिला रिले ने बदलाव स्वीकार नहीं किया: ${outcome.reason}`, `जिल्हा रिलेने बदल स्वीकारला नाही: ${outcome.reason}`), { duration: 8000 });
        }
        if (outcome.status === 'ACKED') {
            const current = get().referrals.find(r => r.id === next.id);
            if (current?.status === 'CREATED') await get().confirmDelivery(next.id, 'RELAY', undefined, actor);
        }
    };

    return {
        referrals: [],
        notifications: [],
        delivery: {},
        isLoading: false,
        loaded: false,
        heldAlerts: [],

        loadReferrals: async () => {
            const epoch = lockEpoch;
            set({ isLoading: true });
            try {
                const [referrals, notifications] = await Promise.all([getAllReferrals(), getNotifications()]);
                // The records locked while they were being read: not loaded.
                if (epoch !== lockEpoch) {
                    set({ isLoading: false });
                    return;
                }
                const stored = new Set(notifications.map(n => n.id));
                set(state => ({
                    referrals: mergeLoaded(referrals, state.referrals),
                    notifications,
                    heldAlerts: state.heldAlerts.filter(a => !stored.has(a.id)),
                    isLoading: false,
                    loaded: true,
                }));
            } catch (error) {
                // Locked: the lock screen says so, and they load when it opens.
                // Not loaded: nothing may be pushed or swept from an empty list.
                if (error instanceof VaultLockedError) {
                    set({ isLoading: false, loaded: false });
                    return;
                }
                if (epoch !== lockEpoch) {
                    set({ isLoading: false });
                    return;
                }
                console.error('Failed to load referrals:', error);
                toast.error(sayNow('Referrals on this device could not be read', 'इस डिवाइस के रेफरल पढ़े नहीं जा सके', 'या उपकरणावरील संदर्भ वाचता आले नाहीत'));
                set({ isLoading: false, loaded: true });
            }
        },

        create: async (input, session) => {
            const result = wf.createReferral(
                { ...input, id: newReferralId(), eventId: uuidv4(), at: new Date().toISOString(), replyKey: newReplyKey() },
                actorOf(session)
            );
            if (!result.ok) return { ok: false, message: result.message };
            try {
                await persist(result.referral, []);
            } catch (error) {
                console.error('Failed to save referral:', error);
                return { ok: false, message: sayNow('Referral not saved on this device. Nothing was sent.', 'रेफरल इस डिवाइस पर सहेजा नहीं गया। कुछ भेजा नहीं गया।', 'संदर्भ या उपकरणावर जतन झाला नाही. काहीही पाठवले गेले नाही.') };
            }
            void broadcast(result.referral, [], wire(session));
            return { ok: true, value: result.referral };
        },

        act: async (referralId, input, session) => {
            const ref = get().referrals.find(r => r.id === referralId);
            if (!ref) return { ok: false, message: sayNow('Referral not found on this device', 'रेफरल इस डिवाइस पर नहीं मिला', 'संदर्भ या उपकरणावर आढळला नाही') };
            const result = wf.applyAction(ref, {
                ...input,
                actor: actorOf(session),
                at: new Date().toISOString(),
                eventId: input.eventId ?? uuidv4(),
            } as ActionInput);
            if (!result.ok) return { ok: false, message: result.message };

            const notifications = wf.notificationsFor(result.referral, result.event, directory());
            try {
                await persist(result.referral, notifications);
            } catch (error) {
                console.error('Failed to save referral change:', error);
                return { ok: false, notSaved: true, message: sayNow('Action not saved on this device. Try again.', 'कार्रवाई इस डिवाइस पर सहेजी नहीं गई। फिर प्रयास करें।', 'कृती या उपकरणावर जतन झाली नाही. पुन्हा प्रयत्न करा.') };
            }

            let warning: string | undefined;
            if (result.resourceDelta) {
                try {
                    await useResourceStore.getState().applyOccupancy(result.resourceDelta, session, referralId);
                } catch (error) {
                    warning = `${wf.ACTION_LABELS[input.action]} recorded, but the bed count was not updated: ${(error as Error).message}`;
                }
            }
            void broadcast(result.referral, notifications, wire(session));
            return { ok: true, value: result.referral, warning };
        },

        open: async (referralId, session) => {
            const ref = get().referrals.find(r => r.id === referralId);
            if (!ref || ref.status !== 'SENT' || ref.toFacilityId !== session.facilityId) return;
            if (opening.has(referralId)) return;
            opening.add(referralId);
            // One opening per delivery, whichever tab or device records it: the
            // id is derived from the send it answers, so duplicates merge away.
            const sent = wf.lastEvent(ref, 'SEND');
            const result = await get()
                .act(referralId, { action: 'OPEN', eventId: sent ? `${ref.id}:open:${sent.id}` : undefined }, session)
                .finally(() => opening.delete(referralId));
            // Opening is automatic, so a refusal (a role that receives nothing,
            // say) is not the user's error to see — but a failed write is.
            if (!result.ok && result.notSaved) toast.error(result.message);
        },

        comment: async (referralId, text, session) => {
            const ref = get().referrals.find(r => r.id === referralId);
            if (!ref) return { ok: false, message: sayNow('Referral not found on this device', 'रेफरल इस डिवाइस पर नहीं मिला', 'संदर्भ या उपकरणावर आढळला नाही') };
            const result = wf.addComment(ref, actorOf(session), text, new Date().toISOString(), uuidv4());
            if (!result.ok) return { ok: false, message: result.message };
            const notifications = wf.notificationsForComment(result.referral, result.comment, directory());
            try {
                await persist(result.referral, notifications);
            } catch {
                return { ok: false, message: sayNow('Message not saved on this device', 'संदेश इस डिवाइस पर सहेजा नहीं गया', 'संदेश या उपकरणावर जतन झाला नाही') };
            }
            void broadcast(result.referral, notifications, wire(session));
            return { ok: true, value: result.referral };
        },

        escalateOnward: async (referralId, target, reason, priority, session) => {
            const ref = get().referrals.find(r => r.id === referralId);
            if (!ref) return { ok: false, message: sayNow('Referral not found on this device', 'रेफरल इस डिवाइस पर नहीं मिला', 'संदर्भ या उपकरणावर आढळला नाही') };
            if (!session.facilityId) return { ok: false, message: 'Your session has no facility' };
            const onward = await get().create(
                {
                    patient: { id: ref.patientId, name: ref.patientName, age: ref.patientAge, gender: ref.patientGender },
                    from: { id: ref.toFacilityId, name: ref.toFacilityName, type: ref.toFacilityType },
                    to: target,
                    reason,
                    priority,
                    transportMode: priority === 'EMERGENCY' ? 'AMBULANCE_108' : ref.transportMode,
                    clinicalSummary: ref.clinicalSummary,
                    vitals: ref.vitalsAtReferral,
                    parentReferralId: ref.id,
                },
                session
            );
            if (!onward.ok) return onward;
            const linked = await get().act(referralId, { action: 'ESCALATE_ONWARD', onward: { referralId: onward.value.id, facilityName: target.name } }, session);
            if (!linked.ok) {
                return { ok: true, value: onward.value, warning: `Onward referral raised, but the original could not be linked: ${linked.message}` };
            }
            return { ok: true, value: onward.value };
        },

        confirmDelivery: async (referralId, via, receivedBy, publisher = null) => {
            const ref = get().referrals.find(r => r.id === referralId);
            if (!ref || ref.status !== 'CREATED') return;
            const result = wf.markDelivered(ref, new Date().toISOString(), via, receivedBy);
            if (!result) return;
            if (!result.ok) {
                console.error('Could not record delivery:', result.message);
                return;
            }
            const notifications = wf.notificationsFor(result.referral, result.event, directory());
            try {
                await persist(result.referral, notifications);
            } catch (error) {
                console.error('Failed to save delivery:', error);
                return;
            }
            void queueReferral(result.referral);
            const outcome = await publishReferral(result.referral, notifications, publisher);
            set(state => ({ delivery: { ...state.delivery, [referralId]: { status: outcome.status, at: new Date().toISOString() } } }));
            if (outcome.status === 'DEFERRED') scheduleRetry(referralId, publisher);
        },

        receiveSlip: async (code, session) => {
            const reading = readSlipCode(code, id => {
                const f = facilityById(id);
                return f && { id: f.id, name: f.name, type: f.type };
            });
            if (!reading.ok) {
                return {
                    ok: false,
                    message: reading.problem === 'NOT_A_SLIP'
                        ? sayNow('This is not a referral slip code.', 'यह रेफरल पर्ची का कोड नहीं है।', 'हा संदर्भ चिठ्ठीचा कोड नाही.')
                        : reading.problem === 'NEWER_VERSION'
                          ? sayNow('This slip is from a newer version of the app. Update the app on this device.', 'यह पर्ची ऐप के नए संस्करण की है। इस डिवाइस पर ऐप अपडेट करें।', 'ही चिठ्ठी ॲपच्या नवीन आवृत्तीची आहे. या उपकरणावरील ॲप अद्ययावत करा.')
                          : sayNow('The code was not read completely. Scan it again.', 'कोड पूरा नहीं पढ़ा गया। फिर स्कैन करें।', 'कोड पूर्ण वाचला गेला नाही. पुन्हा स्कॅन करा.'),
                };
            }
            const { referral } = reading;
            if (referral.toFacilityId !== session.facilityId || !can(session.role, 'referral:receive')) {
                const to = shortFacilityName(referral.toFacilityName);
                return { ok: false, message: sayNow(`This referral is to ${to}. It can be opened there by staff who receive referrals.`, `यह रेफरल ${to} के लिए है। इसे वहाँ रेफरल लेने वाले कर्मचारी खोल सकते हैं।`, `हा संदर्भ ${to} साठी आहे. तेथील संदर्भ स्वीकारणारे कर्मचारी तो उघडू शकतात.`) };
            }
            try {
                // Already here, from the network or an earlier scan: open that one.
                const held = get().referrals.find(r => r.id === referral.id) ?? (await storedCopy(referral.id));
                if (held && held.status !== 'CREATED') return { ok: true, value: held };
                const result = wf.markDelivered(held ?? referral, new Date().toISOString(), 'LOCAL_PEER', session.name);
                if (!result?.ok) return { ok: false, message: result?.message ?? '' };
                const notifications = wf.notificationsFor(result.referral, result.event, directory()).filter(n => n.recipient_user_id !== session.userId);
                await persist(result.referral, notifications);
                void broadcast(result.referral, notifications, wire(session));
                return { ok: true, value: result.referral };
            } catch (error) {
                console.error('Failed to save a referral from a slip:', error);
                return { ok: false, notSaved: true, message: sayNow('Referral not saved on this device. Scan it again.', 'रेफरल इस डिवाइस पर सहेजा नहीं गया। फिर स्कैन करें।', 'संदर्भ या उपकरणावर जतन झाला नाही. पुन्हा स्कॅन करा.') };
            }
        },

        markRead: async (ids) => {
            if (ids.length === 0) return;
            try {
                await markNotificationsRead(ids);
            } catch (error) {
                console.error('Failed to mark notifications read:', error);
                return;
            }
            const read = new Set(ids);
            set(state => ({ notifications: state.notifications.map(n => (read.has(n.id) ? { ...n, is_read: true } : n)) }));
        },

        // Kept out of memory too: the next person to open the records may not be allowed them.
        unload: () => {
            lockEpoch += 1;
            set({ loaded: false, referrals: [], notifications: [] });
        },

        ingest: async (referral, notifications) => {
            const epoch = lockEpoch;
            let local = get().referrals.find(r => r.id === referral.id);
            try {
                // Memory is not always what is stored: this tab may not have
                // loaded its referrals yet, or another tab may have stored one
                // it has not seen. Judge the copy against the stored one then,
                // so an older copy from the mesh never replaces a newer one.
                if (!local || !get().loaded) local = (await storedCopy(referral.id)) ?? local;
                if (wf.isNewer(local, referral)) {
                    const merged = wf.mergeReferral(local, referral);
                    await saveReferral(merged);
                    // Stored; but if the records locked meanwhile, memory stays empty.
                    if (epoch === lockEpoch) set(state => ({ referrals: [merged, ...state.referrals.filter(r => r.id !== merged.id)] }));
                    // Opened from the patient's slip, and complete now: the district may have it.
                    // Answered from the slip: the relay wrote that step, so no device has sent it to the district yet. The sender's does.
                    const known = new Set(local?.timeline.map(e => e.id));
                    const answered = merged.fromFacilityId === useAuthStore.getState().session?.facilityId
                        && merged.timeline.some(e => e.actor.role === 'SLIP' && !known.has(e.id));
                    if ((local?.fromSlip && !merged.fromSlip) || answered) void queueReferral(merged);
                }
            } catch (error) {
                // Locked: asked for again once this device's records open (the
                // catch-up point holds). Its alerts are counted and sounded now.
                if (error instanceof VaultLockedError) {
                    holdAlerts(notifications);
                    return false;
                }
                console.error('Failed to store a referral from the mesh:', error);
                toast.error(sayNow(`Referral update not saved on this device: ${referral.patientName}`, `रेफरल का अद्यतन इस डिवाइस पर सहेजा नहीं गया: ${referral.patientName}`, `संदर्भातील बदल या उपकरणावर जतन झाला नाही: ${referral.patientName}`));
                return false;
            }
            if (notifications.length) {
                // Re-read rather than append what was newly written: another tab
                // on this device shares the database and may already have
                // stored these rows (and marked some read), so "nothing new was
                // written" does not mean "nothing new for this tab".
                try {
                    await saveNotifications(notifications);
                    const stored = await getNotifications();
                    const ids = new Set(stored.map(n => n.id));
                    if (epoch === lockEpoch) set(state => ({ notifications: stored, heldAlerts: state.heldAlerts.filter(a => !ids.has(a.id)) }));
                    else holdAlerts(notifications);
                } catch (error) {
                    if (error instanceof VaultLockedError) holdAlerts(notifications);
                    else console.error('Failed to store notifications from the mesh:', error);
                    return false;
                }
            }
            return true;
        },

        sweep: async (now = Date.now(), options) => {
            const pool = options?.onlyIds ? get().referrals.filter(r => options.onlyIds!.includes(r.id)) : get().referrals;
            const updates = wf.sweepReferrals(pool, now, directory(), options?.timing ?? REFERRAL_TIMING, options?.note);
            for (const u of updates) {
                try {
                    await persist(u.referral, u.notifications);
                } catch (error) {
                    console.error('Failed to save an automatic referral change:', error);
                    continue;
                }
                // The relay runs this clock too, and takes a step only from the
                // referral's own facilities or the district. A device may hold
                // others (the demonstration referrals): their step stays here.
                const session = useAuthStore.getState().session;
                if (!session || wf.canViewReferral(session, u.referral)) void broadcast(u.referral, u.notifications, null);
            }
            return updates.length;
        },

        pushPending: async () => {
            // Not loaded (the records are locked, or still loading): an empty
            // list would push nothing and move the mark past every change made
            // offline, so none of them would ever be offered again.
            if (!get().loaded) return;
            let pushedAt = 0;
            try {
                pushedAt = Number(localStorage.getItem(PUSHED_AT_KEY)) || 0;
            } catch {
                /* private mode */
            }
            const startedAt = Date.now();
            // Referrals with a retry of their own in flight are that retry's job.
            const pending = get().referrals.filter(r => !deferred.has(r.id) && (r.status === 'CREATED' || Date.parse(r.updatedAt) > pushedAt));
            let complete = true;
            for (const ref of pending) {
                const outcome = await publishReferral(ref, [], null);
                if (outcome.status === 'UNAVAILABLE') return; // try again on the next reconnect
                // Another user's change in it has not arrived yet: carry on with the
                // rest, and keep the mark where it is so this one is pushed again.
                if (outcome.status === 'DEFERRED') complete = false;
                if (outcome.status === 'ACKED' && ref.status === 'CREATED') await get().confirmDelivery(ref.id, 'RELAY');
            }
            if (!complete) return;
            try {
                localStorage.setItem(PUSHED_AT_KEY, String(startedAt));
            } catch {
                /* private mode */
            }
        },
    };
});
