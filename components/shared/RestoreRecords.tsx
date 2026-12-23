/**
 * Restore a facility's records from the district service.
 *
 * Shown when this device lacks some of the records the district service holds
 * for the signed-in user's facility: a phone that replaced a lost or broken
 * one, or one that was reset. Patient records for those who register patients;
 * the facility's working records (OPD queue tokens, appointments, stock,
 * laboratory orders, repairs, the bed report) for those who work with them.
 * Silent otherwise, and whenever the question cannot be asked (offline, signed
 * in on this device only, no posting). Asking costs a list of ids, not the
 * records. A patient record already on the device is never overwritten; a
 * working record only by a newer copy, never over a change still waiting to
 * upload (lib/sync/restore.ts).
 *
 * A second device at a busy facility always lacks the tokens the first one
 * issued today; that alone is not worth a standing notice. So working records
 * are offered with missing patients, or on a device that holds no queue token
 * at all: a replacement.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Notice } from '@/components/ui/Page';
import { useIsSessionOverridden, useSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { holdsNoQueue } from '@/lib/db';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import {
    countFacilityRecordsWanted,
    countMissing,
    restorableKinds,
    restoreFacilityPatients,
    restoreFacilityRecords,
} from '@/lib/sync/restore';
import type { FacilityRecordKind } from '@/lib/sync/cloudRecords';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useQueueStore } from '@/stores/queueStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useAppointmentStore } from '@/stores/appointmentStore';
import { useResourceStore } from '@/stores/resourceStore';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One kind of record, counted: "12 patient records". Hindi and Marathi nouns are given in the form that suits any number. */
const COUNTED: Record<'patients' | FacilityRecordKind, { en: string; hi: string; mr: string }> = {
    patients: { en: 'patient record', hi: 'मरीज़ रिकॉर्ड', mr: 'रुग्ण नोंदी' },
    queue: { en: 'OPD queue token', hi: 'ओपीडी टोकन', mr: 'ओपीडी टोकन' },
    appointment: { en: 'appointment', hi: 'अपॉइंटमेंट', mr: 'अपॉइंटमेंट' },
    stock: { en: 'stock entry', hi: 'दवा स्टॉक प्रविष्टि', mr: 'औषधसाठा नोंदी' },
    diagnostic: { en: 'laboratory order', hi: 'लैब जाँच के आदेश', mr: 'लॅब तपासणीच्या नोंदी' },
    ticket: { en: 'repair record', hi: 'मरम्मत के रिकॉर्ड', mr: 'दुरुस्तीच्या नोंदी' },
    resource: { en: 'bed and equipment report', hi: 'बिस्तर व उपकरण का विवरण', mr: 'खाटा व उपकरणांची नोंद' },
};

/** What the district service holds that this device should take, by kind. */
type Offer = {
    patients?: { count: number; total: number };
} & Partial<Record<FacilityRecordKind, { count: number; total: number }>>;

const offerTotal = (offer: Offer) => Object.values(offer).reduce((n, part) => n + (part?.count ?? 0), 0);

export default function RestoreRecords() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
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
    const facilities = useFacilities();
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
            if (wantedKinds.length > 0) {
                const result = await countFacilityRecordsWanted(facilityId, wantedKinds).catch(() => null);
                if (result?.ok) {
                    for (const kind of wantedKinds) {
                        const part = result.counts[kind];
                        if (part && part.wanted > 0) next[kind] = { count: part.wanted, total: part.total };
                    }
                } else answered = false;
            }
            // What is known is offered at once; what could not be asked is asked again.
            const worthOffering = offerTotal(next) > 0 && (Boolean(next.patients) || (await holdsNoQueue().catch(() => false)));
            if (!alive) return;
            if (worthOffering) setOffer(next);
            if (answered) return;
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
    const facility = facilityById(facilityId, facilities);
    const facilityName = facility ? shortName(facility, language) : facilityId;
    const counted = (n: number, kind: 'patients' | FacilityRecordKind) => {
        const { en, hi, mr } = COUNTED[kind];
        // "stock entries": the one noun here that does not take a plain s.
        return say(kind === 'stock' && n !== 1 ? `${n} stock entries` : plural(n, en), `${n} ${hi}`, `${n} ${mr}`);
    };
    const restored = (n: number, kind: 'patients' | FacilityRecordKind) =>
        say(`${counted(n, kind)} restored from the district service`, `जिला सेवा से वापस मिले: ${counted(n, kind)}`, `जिल्हा सेवेतून परत मिळाले: ${counted(n, kind)}`);

    const restore = async () => {
        setBusy(true);
        const left: Offer = { ...offer };
        let stopped = false;
        if (offer.patients) {
            const result = await restoreFacilityPatients(facilityId);
            await loadPatients();
            if (result.restored > 0) toast.success(restored(result.restored, 'patients'));
            const remaining = offer.patients.count - result.restored;
            if (result.ok || remaining <= 0) delete left.patients;
            else left.patients = { ...offer.patients, count: remaining };
            stopped ||= !result.ok;
        }
        for (const kind of kinds) {
            const part = offer[kind];
            if (!part || stopped) continue;
            const result = await restoreFacilityRecords(facilityId, kind);
            if (result.restored > 0) toast.success(restored(result.restored, kind));
            const remaining = part.count - result.restored;
            if (result.ok || remaining <= 0) delete left[kind];
            else left[kind] = { ...part, count: remaining };
            stopped ||= !result.ok;
        }
        if (kinds.includes('queue')) await useQueueStore.getState().loadQueue(facilityId);
        if (kinds.includes('stock') || kinds.includes('diagnostic')) await useFacilityStore.getState().loadAll();
        if (kinds.includes('appointment')) await useAppointmentStore.getState().loadAppointments();
        if (kinds.includes('ticket') || kinds.includes('resource')) await useResourceStore.getState().load();
        setBusy(false);
        if (stopped) toast.error(say(
            'Records partly restored. The district service cannot be reached. Try again when connected.',
            'रिकॉर्ड आंशिक रूप से वापस आए। जिला सेवा से संपर्क नहीं हो पा रहा है। नेटवर्क होने पर फिर कोशिश करें।',
            'नोंदी अंशतः परत आल्या. जिल्हा सेवेशी संपर्क होत नाही. नेटवर्क असताना पुन्हा प्रयत्न करा.'
        ));
        setOffer(offerTotal(left) > 0 ? left : null);
    };

    const parts: string[] = [];
    if (offer.patients) parts.push(counted(offer.patients.count, 'patients'));
    for (const kind of kinds) {
        const part = offer[kind];
        if (part) parts.push(counted(part.count, kind));
    }
    const all = offerTotal(offer);

    return (
        <section aria-labelledby="restore-records" className="mb-6">
            <Notice tone="attention">
                <h2 id="restore-records" className="text-base">{say(`Records of ${facilityName} not on this device`, `${facilityName} के रिकॉर्ड, जो इस डिवाइस पर नहीं हैं`, `${facilityName} येथील, या उपकरणावर नसलेल्या नोंदी`)}</h2>
                <p className="mt-0.5 max-w-text">
                    {say(
                        `Available from the district service: ${parts.join(', ')}. Records already on this device are not changed.`,
                        `जिला सेवा में उपलब्ध: ${parts.join(', ')}। इस डिवाइस पर मौजूद रिकॉर्ड नहीं बदलते।`,
                        `जिल्हा सेवेत उपलब्ध: ${parts.join(', ')}. या उपकरणावरील आधीच्या नोंदी बदलत नाहीत.`
                    )}
                </p>
                <button type="button" onClick={() => void restore()} disabled={busy} className="btn btn-primary mt-3">
                    {busy ? say('Restoring', 'वापस लाए जा रहे हैं', 'परत आणत आहे') : say(`Restore ${plural(all, 'record')}`, `${all} रिकॉर्ड वापस लाएँ`, `${all} नोंदी परत आणा`)}
                </button>
            </Notice>
        </section>
    );
}
