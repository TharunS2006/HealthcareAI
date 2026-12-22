/**
 * Restore a facility's records from the district service.
 *
 * Shown when this device lacks some of the records the district service holds
 * for the signed-in user's facility — a phone that replaced a lost or broken
 * one, or one that was reset. Patient records for those who register patients;
 * OPD queue tokens, stock counts and appointments for those who manage them.
 * Silent otherwise, and whenever the question cannot be asked (offline, signed
 * in on this device only, no posting). Asking costs a list of ids, not the
 * records. A patient record already on the device is never overwritten; a
 * token, stock line or appointment only by a newer copy, never over a change
 * still waiting to upload (lib/sync/restore.ts).
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { useIsSessionOverridden, useSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import {
    countFacilityRecordsWanted,
    countMissing,
    restorableKinds,
    restoreFacilityPatients,
    restoreFacilityRecords,
} from '@/lib/sync/restore';
import type { FacilityRecordKind } from '@/lib/sync/cloudRecords';
import { usePatientStore } from '@/stores/patientStore';
import { useQueueStore } from '@/stores/queueStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useAppointmentStore } from '@/stores/appointmentStore';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const KIND_WORDS: Record<FacilityRecordKind, string> = {
    queue: 'OPD queue token',
    stock: 'stock count',
    appointments: 'appointment',
};

/** What the district service holds that this device should take, by kind. */
type Offer = {
    patients?: { count: number; total: number };
} & Partial<Record<FacilityRecordKind, { count: number; total: number }>>;

const offerTotal = (offer: Offer) => Object.values(offer).reduce((n, part) => n + (part?.count ?? 0), 0);

export default function RestoreRecords() {
    const session = useSession();
    // The tab's own session only: the district service is asked with its token.
    const own = !useIsSessionOverridden();
    const facilityId = session?.facilityId ?? null;
    const role = session?.role ?? null;
    const patientsToo = can(role, 'patient:register');
    const kinds = useMemo(() => restorableKinds(role), [role]);
    const kindsKey = kinds.join(',');
    const eligible = own && Boolean(session?.token && facilityId && (patientsToo || kinds.length > 0));
    const loadPatients = usePatientStore(s => s.loadPatients);
    const [offer, setOffer] = useState<Offer | null>(null);
    const [busy, setBusy] = useState(false);

    // Asked until it gets an answer: a replacement phone signs in on whatever
    // signal there is, often while the relay or the district service is a moment
    // away (just restarted, a weak link). One failed request used to mean the
    // offer never appeared at all. Retries back off to a minute, and coming back
    // online asks again at once.
    useEffect(() => {
        if (!eligible || !facilityId) return;
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let attempt = 0;
        const wantedKinds = kindsKey ? (kindsKey.split(',') as FacilityRecordKind[]) : [];
        const ask = async () => {
            if (timer) clearTimeout(timer);
            timer = undefined;
            const next: Offer = {};
            let answered = true;
            if (patientsToo) {
                const result = await countMissing(facilityId).catch(() => null);
                if (result?.ok) {
                    if (result.missing > 0) next.patients = { count: result.missing, total: result.total };
                } else answered = false;
            }
            if (answered && wantedKinds.length > 0) {
                const result = await countFacilityRecordsWanted(facilityId, wantedKinds).catch(() => null);
                if (result?.ok) {
                    for (const kind of wantedKinds) {
                        const part = result.counts[kind];
                        if (part && part.wanted > 0) next[kind] = { count: part.wanted, total: part.total };
                    }
                } else answered = false;
            }
            if (!alive) return;
            if (answered) {
                if (offerTotal(next) > 0) setOffer(next);
                return;
            }
            // Every failure is retried, 'no-session' and 'forbidden' included: just
            // after sign-in the token may not be in place yet, and a district
            // service that checks revocation with a relay that has just restarted
            // can refuse once. A session that is really revoked is signed out by
            // the relay, which unmounts this component and stops the asking.
            attempt += 1;
            timer = setTimeout(() => void ask(), Math.min(60_000, 2_000 * 2 ** Math.min(attempt, 5)));
        };
        const onOnline = () => { attempt = 0; void ask(); };
        void ask();
        window.addEventListener('online', onOnline);
        return () => {
            alive = false;
            if (timer) clearTimeout(timer);
            window.removeEventListener('online', onOnline);
        };
    }, [eligible, facilityId, patientsToo, kindsKey]);

    if (!eligible || !facilityId || !offer || offerTotal(offer) === 0) return null;
    const facilityName = FACILITY_NETWORK.find(f => f.id === facilityId)?.name ?? facilityId;

    const restore = async () => {
        setBusy(true);
        const left: Offer = { ...offer };
        let stopped = false;
        if (offer.patients) {
            const result = await restoreFacilityPatients(facilityId);
            await loadPatients();
            if (result.restored > 0) toast.success(`${plural(result.restored, 'patient record')} restored from the district service`);
            const remaining = offer.patients.count - result.restored;
            if (result.ok || remaining <= 0) delete left.patients;
            else left.patients = { ...offer.patients, count: remaining };
            stopped ||= !result.ok;
        }
        for (const kind of kinds) {
            const part = offer[kind];
            if (!part || stopped) continue;
            const result = await restoreFacilityRecords(facilityId, kind);
            if (result.restored > 0) toast.success(`${plural(result.restored, KIND_WORDS[kind])} restored from the district service`);
            const remaining = part.count - result.restored;
            if (result.ok || remaining <= 0) delete left[kind];
            else left[kind] = { ...part, count: remaining };
            stopped ||= !result.ok;
        }
        if (kinds.includes('queue')) await useQueueStore.getState().loadQueue(facilityId);
        if (kinds.includes('stock')) await useFacilityStore.getState().loadAll();
        if (kinds.includes('appointments')) await useAppointmentStore.getState().loadAppointments();
        setBusy(false);
        if (stopped) toast.error('The restore stopped: the district service could not be reached. What arrived is kept — try again when connected.');
        setOffer(offerTotal(left) > 0 ? left : null);
    };

    const parts: string[] = [];
    if (offer.patients) {
        parts.push(offer.patients.count === offer.patients.total
            ? `all ${plural(offer.patients.total, 'patient record')}`
            : `${offer.patients.count} of its ${plural(offer.patients.total, 'patient record')}`);
    }
    for (const kind of kinds) {
        const part = offer[kind];
        if (part) parts.push(plural(part.count, KIND_WORDS[kind]));
    }

    return (
        <section className="bg-white border border-[#B9C5D6] border-l-4 border-l-[#1F3A6E] p-3" aria-labelledby="restore-records">
            <h2 id="restore-records" className="text-sm font-extrabold text-[#1F3A6E]">This device is missing records</h2>
            <p className="text-[12px] text-slate-700 mt-1">
                The district service holds records for {facilityName} that this device does not, or holds an older copy
                of: {parts.join(', ')}. On a replacement phone, that is the facility&rsquo;s history and today&rsquo;s
                work. Restoring downloads only these; a patient record already here is never changed, and nothing
                replaces a change still waiting to upload from this device.
            </p>
            <button type="button" onClick={() => void restore()} disabled={busy} className="mt-2 gov-btn gov-btn-primary text-[12px] disabled:opacity-60">
                {busy ? 'Restoring…' : `Restore ${plural(offerTotal(offer), 'record')}`}
            </button>
        </section>
    );
}
