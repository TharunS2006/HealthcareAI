'use client';

/**
 * Pilot measures for the district (lib/pilot/metrics.ts): how the tool's triage
 * compares with the clinician's, and how long referrals take, with a
 * de-identified export for the study team. Computed from every record the
 * district service holds, merged with this device's own; when the service
 * cannot be reached, from this device alone, and the panel says so.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import { mergeRecords, pilotCsv, pilotSummary } from '@/lib/pilot/metrics';
import { fetchAllStoreRecords } from '@/lib/sync/cloudRecords';
import { useFacilities } from '@/lib/facilities/directory';
import type { Patient, ReferralRecord } from '@/types/patient';
import { useStaffText } from '@/components/shared/useStaffText';
import type { StaffTextKey, StaffTranslator } from '@/lib/i18n.staff';

type Source =
    | { kind: 'loading' }
    | { kind: 'district'; patients: Patient[]; referrals: ReferralRecord[] }
    | { kind: 'device'; reason: string };

const REASON: Record<string, StaffTextKey> = {
    offline: 'pilot.reason.offline',
    unreachable: 'pilot.reason.unreachable',
    timeout: 'pilot.reason.timeout',
    forbidden: 'pilot.reason.forbidden',
    'no-session': 'pilot.reason.no-session',
    error: 'pilot.reason.error',
};

const pct = (part: number, whole: number, tx: StaffTranslator) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : tx('pilot.notRecorded'));
const minutes = (m: number | null, tx: StaffTranslator) => (m === null ? tx('pilot.notRecorded') : tx('common.durMin', { m }));

export default function PilotStudyPanel() {
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);
    const referrals = useReferralStore(s => s.referrals);
    const referralsLoaded = useReferralStore(s => s.loaded);
    const loadReferrals = useReferralStore(s => s.loadReferrals);
    const facilities = useFacilities();
    const tx = useStaffText();

    useEffect(() => {
        if (patients.length === 0) void loadPatients();
    }, [patients.length, loadPatients]);
    useEffect(() => {
        if (!referralsLoaded) void loadReferrals();
    }, [referralsLoaded, loadReferrals]);

    const [source, setSource] = useState<Source>({ kind: 'loading' });
    const loadDistrict = useCallback(async () => {
        setSource({ kind: 'loading' });
        const [p, r] = await Promise.all([
            fetchAllStoreRecords<Patient>('patient_records'),
            fetchAllStoreRecords<ReferralRecord>('care_referrals'),
        ]);
        // The reason is kept as its code and worded at render, in the language then selected.
        if (!p.ok) return setSource({ kind: 'device', reason: p.reason });
        if (!r.ok) return setSource({ kind: 'device', reason: r.reason });
        setSource({ kind: 'district', patients: p.records, referrals: r.records });
    }, []);
    useEffect(() => {
        void loadDistrict();
    }, [loadDistrict]);

    const data = useMemo(
        () => (source.kind === 'district' ? mergeRecords({ patients, referrals }, source) : { patients, referrals }),
        [source, patients, referrals]
    );
    const s = useMemo(() => pilotSummary(data.patients, data.referrals), [data]);

    const download = () => {
        const blob = new Blob([pilotCsv(data.patients, data.referrals, {}, facilities)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `nalammesh-pilot-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    // The four triage-agreement measures stay in English on every language: they are
    // clinical study measures a clinician interprets (see lib/i18n.staff.ts).
    const tiles = [
        { label: 'Clinician reviews', value: `${s.reviews}`, note: 'triage results a clinician rated' },
        { label: 'Under-triage', value: pct(s.under, s.reviews, tx), note: `${s.under} rated less urgent by the tool than by the clinician` },
        { label: 'Over-triage', value: pct(s.over, s.reviews, tx), note: `${s.over} rated more urgent by the tool` },
        { label: 'RED caught', value: pct(s.toolRedOfClinicianRed, s.clinicianRed, tx), note: `${s.toolRedOfClinicianRed} of ${s.clinicianRed} the clinician rated RED` },
        { label: tx('pilot.ackLabel'), value: minutes(s.medianMinutesToAcknowledge, tx), note: tx('pilot.ackNote', { n: s.acknowledged, total: s.referrals }) },
        { label: tx('pilot.arrivalLabel'), value: minutes(s.medianMinutesToArrival, tx), note: `${tx('pilot.ackNote', { n: s.arrived, total: s.referrals })}${s.clockErrors ? tx('pilot.clockErrors', { n: s.clockErrors }) : ''}` },
    ];

    return (
        <section aria-labelledby="pilot-heading" className="border border-border-subtle bg-white">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-border-subtle px-4 py-3">
                <div>
                    <p className="text-[0.625rem] font-bold uppercase tracking-wider text-gov-navy">{tx('pilot.kicker')}</p>
                    <h2 id="pilot-heading" className="text-sm font-extrabold text-emerald-deep">{tx('pilot.title')}</h2>
                    <p className="text-[0.6875rem] text-txt-secondary mt-0.5 max-w-3xl">
                        {tx('pilot.intro')}
                    </p>
                    <p role="status" className="text-[0.6875rem] font-bold text-gov-navy mt-1">
                        {source.kind === 'loading' && tx('pilot.reading')}
                        {source.kind === 'district' && tx('pilot.fromDistrict', { p: source.patients.length, r: source.referrals.length })}
                        {source.kind === 'device' && tx('pilot.fromDevice', { reason: REASON[source.reason] ? tx(REASON[source.reason]) : source.reason })}
                    </p>
                </div>
                <div className="flex gap-2">
                    <button
                        type="button"
                        onClick={() => void loadDistrict()}
                        disabled={source.kind === 'loading'}
                        className="border border-gov-navy bg-white px-3 py-2 text-xs font-bold text-gov-navy disabled:opacity-60"
                    >
                        {tx('common.refresh')}
                    </button>
                    <button
                        type="button"
                        onClick={download}
                        disabled={s.reviews === 0 || source.kind === 'loading'}
                        className="border border-gov-navy bg-gov-navy px-3 py-2 text-xs font-bold text-white hover:bg-gov-navy-hover disabled:opacity-60"
                    >
                        {tx('pilot.download')}
                    </button>
                </div>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 p-4">
                {tiles.map(t => (
                    <div key={t.label} className="border border-gov-blue-border bg-gov-blue-bg p-3 text-gov-navy">
                        <p className="text-[0.625rem] font-bold uppercase tracking-wider">{t.label}</p>
                        <p className="text-xl font-extrabold tabular-nums leading-tight mt-0.5">{t.value}</p>
                        <p className="text-[0.6875rem] leading-snug mt-0.5">{t.note}</p>
                    </div>
                ))}
            </div>
            <p className="border-t border-border-subtle px-4 py-3 text-[0.6875rem] leading-relaxed text-txt-secondary">
                {tx('pilot.privacy')}
            </p>
        </section>
    );
}
