/**
 * Restore a facility's patient records from the district service.
 *
 * Shown when this device lacks some of the records the district service holds
 * for the signed-in user's facility — a phone that replaced a lost or broken
 * one, or one that was reset. Silent otherwise, and whenever the question
 * cannot be asked (offline, signed in on this device only, no posting). Asking
 * costs a list of ids, not the records. Records already on the device are never
 * overwritten (lib/sync/restore.ts).
 */

'use client';

import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useIsSessionOverridden, useSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { facilityName as nameOfFacility, useFacilities } from '@/lib/facilities/directory';
import { countMissing, countMissingWorkingRecords, holdsNoQueue, restoreFacilityPatients, restoreFacilityWorkingRecords, WORKING_KINDS } from '@/lib/sync/restore';
import type { FacilityRecordKind } from '@/lib/db';
import { useQueueStore } from '@/stores/queueStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useResourceStore } from '@/stores/resourceStore';
import { usePatientStore } from '@/stores/patientStore';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How each kind of working record is named to the worker, singular. */
const WORKING_NOUN: Record<FacilityRecordKind, string> = {
    queue: 'queue token',
    appointment: 'appointment',
    stock: 'stock line',
    diagnostic: 'diagnostic order',
    ticket: 'maintenance ticket',
    resource: 'bed and equipment report',
};

/** "2 queue tokens, 1 diagnostic order" — only the kinds that were restored. */
function restoredList(restored: Record<FacilityRecordKind, number>): string {
    return WORKING_KINDS.filter(k => restored[k] > 0).map(k => plural(restored[k], WORKING_NOUN[k])).join(', ');
}

export default function RestoreRecords() {
    const session = useSession();
    // The tab's own session only: the district service is asked with its token.
    const own = !useIsSessionOverridden();
    const facilityId = session?.facilityId ?? null;
    const eligible = own && Boolean(session?.token && facilityId && can(session.role, 'patient:register'));
    const loadPatients = usePatientStore(s => s.loadPatients);
    const loadQueue = useQueueStore(s => s.loadQueue);
    const facilities = useFacilities();
    const [missing, setMissing] = useState<{ count: number; total: number; working: number } | null>(null);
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
        const ask = async () => {
            if (timer) clearTimeout(timer);
            timer = undefined;
            const result = await countMissing(facilityId).catch(() => null);
            if (!alive) return;
            if (result?.ok) {
                // Queue tokens, appointments, stock lines, diagnostic orders,
                // maintenance tickets and the bed report the device lacks. Not
                // being able to count them does not hold back the patient offer.
                const working = (await countMissingWorkingRecords(facilityId).catch(() => null)) ?? 0;
                if (!alive) return;
                // A second device at a busy facility always lacks the tokens the
                // first one issued today; that alone is not worth a standing banner.
                // Working records are offered with missing patients, or on a device
                // that holds no queue at all — a replacement.
                const fresh = await holdsNoQueue().catch(() => false);
                if (!alive) return;
                if (result.missing > 0 || (working > 0 && fresh)) setMissing({ count: result.missing, total: result.total, working });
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
    }, [eligible, facilityId]);

    if (!eligible || !facilityId || !missing) return null;
    const facilityName = nameOfFacility(facilityId, facilities);

    const restore = async () => {
        setBusy(true);
        const result = await restoreFacilityPatients(facilityId);
        await loadPatients();
        const working = await restoreFacilityWorkingRecords(facilityId).catch(() => null);
        await loadQueue(facilityId).catch(() => {/* the queue screen reloads itself */});
        // Stock, lab orders, tickets and the bed report are held in these stores;
        // read them again so what was restored shows without a page reload.
        await Promise.all([
            useFacilityStore.getState().loadAll(),
            useResourceStore.getState().load(),
        ]).catch(() => {/* each screen reloads its own store on mount */});
        setBusy(false);
        if (result.restored > 0) toast.success(`${plural(result.restored, 'patient record')} restored from the district service`);
        const others = working ? WORKING_KINDS.reduce((n, k) => n + working.restored[k], 0) : 0;
        if (working && others > 0) {
            toast.success(`Also restored: ${restoredList(working.restored)}`);
        }
        if (!working) {
            toast.error('Queue tokens, appointments, stock, lab orders, maintenance tickets and bed reports could not be fetched — try again when connected.');
        } else if (working.failed.length > 0) {
            toast.error(`Not all ${working.failed.map(k => `${WORKING_NOUN[k]}s`).join(', ')} could be fetched — try again when connected.`);
        }
        if (!result.ok) {
            toast.error('The restore stopped: the district service could not be reached. What arrived is kept — try again when connected.');
            const left = missing.count - result.restored;
            setMissing(left > 0 ? { ...missing, count: left } : null);
            return;
        }
        setMissing(null);
    };

    return (
        <section className="bg-white border border-[#B9C5D6] border-l-4 border-l-[#1F3A6E] p-3" aria-labelledby="restore-records">
            <h2 id="restore-records" className="text-sm font-extrabold text-[#1F3A6E]">This device is missing {missing.count > 0 ? 'patient records' : 'facility records'}</h2>
            <p className="text-[12px] text-slate-700 mt-1">
                The district service holds {plural(missing.total, 'patient record')} for {facilityName}, and{' '}
                {missing.count === missing.total ? 'none of them are' : `${missing.count} of them are not`} on this device — on a
                replacement phone, that is the facility&rsquo;s history. Restoring downloads only what is missing; nothing
                already on this device is changed.
                {missing.working > 0 && ` ${plural(missing.working, 'other facility record')} — queue tokens, appointments, stock lines, lab orders, maintenance tickets or the bed and equipment report — will be restored too.`}
            </p>
            <button type="button" onClick={() => void restore()} disabled={busy} className="mt-2 gov-btn gov-btn-primary text-[12px] disabled:opacity-60">
                {busy ? 'Restoring…' : `Restore ${plural(missing.count + missing.working, 'record')}`}
            </button>
        </section>
    );
}
