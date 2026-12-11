/**
 * District totals, counted by the district service.
 *
 * Everything else on the Command Center is computed from the records that
 * happen to be on this device, so two officers on two devices can see two
 * different districts. This panel asks the district service, which counts what
 * every facility has uploaded (GET /api/v1/district/records-summary). It says
 * when it could not ask rather than showing zeros, and it shows counts only.
 */

'use client';

import { useCallback, useEffect, useState } from 'react';
import { facilityName as nameOfFacility, useFacilities } from '@/lib/facilities/directory';
import type { Facility } from '@/types/facility';
import { fetchRecordsSummary, type RecordsSummary } from '@/lib/sync/cloudRecords';
import { useStaffText } from '@/components/shared/useStaffText';
import type { StaffTextKey, StaffTranslator } from '@/lib/i18n.staff';

const WINDOWS = [7, 30, 90] as const;

const WHY: Record<string, StaffTextKey> = {
    offline: 'drs.why.offline',
    'no-session': 'drs.why.no-session',
    forbidden: 'drs.why.forbidden',
    unreachable: 'drs.why.unreachable',
    timeout: 'drs.why.timeout',
    error: 'drs.why.error',
};

const facilityName = (id: string, tx: StaffTranslator, facilities: readonly Facility[]) => (id === 'unfiled' ? tx('drs.noFacility') : nameOfFacility(id, facilities));

function ago(iso: string | null, tx: StaffTranslator): string {
    if (!iso) return '—';
    const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (minutes < 60) return tx('common.minAgo', { n: minutes });
    if (minutes < 48 * 60) return tx('common.hAgo', { n: Math.round(minutes / 60) });
    return tx('drs.daysAgo', { n: Math.round(minutes / 1440) });
}

export default function DistrictRecordsSummary() {
    const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
    const [summary, setSummary] = useState<RecordsSummary | null>(null);
    const [problem, setProblem] = useState<StaffTextKey | null>(null);
    const [loading, setLoading] = useState(true);
    const tx = useStaffText();
    const facilities = useFacilities();

    const load = useCallback(async () => {
        setLoading(true);
        const result = await fetchRecordsSummary(days);
        setLoading(false);
        if (result.ok) {
            setSummary(result.summary);
            setProblem(null);
        } else {
            setProblem(WHY[result.reason] ?? WHY.error);
        }
    }, [days]);

    useEffect(() => {
        void load();
        const onOnline = () => void load();
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [load]);

    // Red / Yellow / Green are triage colours and stay in English on every language.
    const tiles = summary
        ? [
              [tx('drs.patients'), summary.patients],
              ['Red', summary.triage.red],
              ['Yellow', summary.triage.yellow],
              ['Green', summary.triage.green],
              [tx('drs.notTriaged'), summary.untriaged],
              [tx('drs.referralsRaised'), summary.referrals_raised],
              [tx('drs.referralsOpen'), summary.referrals_open],
              [tx('drs.facilitiesReporting'), summary.facilities_reporting],
          ] as const
        : [];

    return (
        <section aria-labelledby="district-records-summary" className="bg-white border border-[#B9C5D6] p-3 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="district-records-summary" className="text-base font-bold text-[#1F3A6E]">
                    {tx('drs.title')}
                </h2>
                <div className="flex items-center gap-2 text-[12px]">
                    <label htmlFor="district-records-window" className="text-slate-700">{tx('drs.changedIn')}</label>
                    <select
                        id="district-records-window"
                        value={days}
                        onChange={e => setDays(Number(e.target.value) as (typeof WINDOWS)[number])}
                        className="border border-slate-400 px-1.5 py-1 bg-white"
                    >
                        {WINDOWS.map(d => <option key={d} value={d}>{tx('drs.nDays', { n: d })}</option>)}
                    </select>
                    <button type="button" onClick={() => void load()} disabled={loading} className="gov-btn text-[12px] disabled:opacity-60">
                        {loading ? tx('drs.asking') : tx('common.refresh')}
                    </button>
                </div>
            </div>
            <p className="text-[12px] text-slate-700">
                {tx('drs.intro')}
            </p>

            <div role="status" aria-live="polite">
                {problem && (
                    <p className="text-[12px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 px-2 py-1.5">
                        {tx(problem)} {summary ? tx('drs.lastGood') : tx('drs.noZeros')}
                    </p>
                )}
            </div>

            {summary && (
                <>
                    <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {tiles.map(([label, value]) => (
                            <div key={label} className="border border-slate-300 px-2 py-1.5">
                                <dt className="text-[11px] text-slate-700">{label}</dt>
                                <dd className="text-lg font-extrabold text-[#1F3A6E] tabular-nums">{value}</dd>
                            </div>
                        ))}
                    </dl>
                    {summary.facilities.length === 0 ? (
                        <p className="text-[12px] text-slate-700">{tx('drs.noUploads')}</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-[12px] border-collapse">
                                <caption className="sr-only">{tx('drs.caption')}</caption>
                                <thead>
                                    <tr className="text-left bg-slate-100">
                                        {[tx('drs.thFacility'), tx('drs.patients'), 'Red', 'Yellow', 'Green', tx('drs.thReferredOut'), tx('drs.thReferredIn'), tx('drs.thQueue'), tx('drs.thAppointments'), tx('drs.thStock'), tx('drs.thLastUpload')].map(h => (
                                            <th key={h} scope="col" className="border border-slate-300 px-2 py-1 font-bold">{h}</th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody>
                                    {summary.facilities.map(f => (
                                        <tr key={f.facility_id}>
                                            <th scope="row" className="border border-slate-300 px-2 py-1 text-left font-semibold">{facilityName(f.facility_id, tx, facilities)}</th>
                                            {[f.patients, f.red, f.yellow, f.green, f.referrals_out, f.referrals_in, f.queue_tokens, f.appointments, f.stock_lines].map((n, i) => (
                                                <td key={i} className="border border-slate-300 px-2 py-1 tabular-nums">{n}</td>
                                            ))}
                                            <td className="border border-slate-300 px-2 py-1">{ago(f.last_received_at, tx)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <p className="text-[11px] text-slate-600">{tx('drs.counted', { ago: ago(summary.generated_at, tx), n: summary.window_days })}</p>
                </>
            )}
        </section>
    );
}
