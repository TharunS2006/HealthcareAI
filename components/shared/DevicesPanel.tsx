/**
 * Devices and the records they are still holding back.
 *
 * A record made offline exists on one phone until its outbox uploads it; if
 * that phone is lost first, nothing anywhere says the record existed. Every
 * device therefore checks in with the district service (lib/sync/heartbeat.ts):
 * how many records it is holding, since when, when it last got one out, and
 * whether its records are encrypted at rest. This panel shows the last check-in
 * of each: first the quiet ones still holding records, then the rest, quietest
 * first, so a phone that has gone quiet with records on it is looked for while
 * there may still be time.
 *
 * A facility's Medical Officer sees that facility's devices; the District
 * Health Officer sees every device. Counts and times only: no record is shown.
 */

'use client';

import { useEffect, useState } from 'react';
import GovPanel from '@/components/gov/GovPanel';
import { fetchDevices, type DeviceCheckIn, type DevicesResult } from '@/lib/sync/cloudRecords';
import { ROLE_LABELS, type StaffRole } from '@/lib/auth/permissions';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { dateTime, timeAgo } from '@/lib/utils/time';

const REFRESH_MS = 5 * 60_000;

const FAILURE: Record<Exclude<DevicesResult, { ok: true }>['reason'], string> = {
    offline: 'No network — device check-ins are shown when this device is back online.',
    unreachable: 'The district service could not be reached.',
    timeout: 'The district service did not answer in time.',
    error: 'The district service answered with an error.',
    forbidden: 'Your role may not see device check-ins here.',
    'no-session': 'Sign in with the relay to see device check-ins.',
};

function waiting(d: DeviceCheckIn): number {
    return d.pending + d.blocked;
}

export default function DevicesPanel({ facilityId, title = 'Devices and unsent records' }: { facilityId?: string; title?: string }) {
    const [result, setResult] = useState<DevicesResult | null>(null);
    const users = useDirectoryStore(s => s.users);
    const stored = useFacilityStore(s => s.facilities);
    const facilities = stored.length ? stored : FACILITY_NETWORK;

    useEffect(() => {
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let early = 0;
        const load = async () => {
            const answer = await fetchDevices(facilityId);
            if (cancelled) return;
            setResult(answer);
            // Just signed in: the token reaches the client a moment after the page.
            // A few quick tries; after that the five-minute refresh, or the network returning.
            if (!answer.ok && answer.reason === 'no-session' && early++ < 5) retry = setTimeout(() => void load(), 2000);
        };
        void load();
        const timer = setInterval(() => void load(), REFRESH_MS);
        const online = () => void load();
        window.addEventListener('online', online);
        return () => {
            cancelled = true;
            clearInterval(timer);
            if (retry) clearTimeout(retry);
            window.removeEventListener('online', online);
        };
    }, [facilityId]);

    const nameOf = (userId: string | null) => (userId ? users.find(u => u.id === userId)?.name ?? userId : '—');
    const facilityOf = (id: string | null) => (id ? facilities.find(f => f.id === id)?.name ?? id : '—');

    if (!result) {
        return (
            <GovPanel title={title} tone="plain">
                <p className="text-[12px] text-slate-600" role="status">Loading device check-ins…</p>
            </GovPanel>
        );
    }
    if (!result.ok) {
        return (
            <GovPanel title={title} tone="plain">
                <p className="text-[12px] text-slate-700" role="status">{FAILURE[result.reason]}</p>
            </GovPanel>
        );
    }

    // Quiet and holding records first: those are the ones to go and find.
    const devices = [...result.devices].sort((a, b) => {
        const ra = a.quiet && waiting(a) > 0 ? 0 : 1;
        const rb = b.quiet && waiting(b) > 0 ? 0 : 1;
        return ra - rb || Date.parse(a.reported_at) - Date.parse(b.reported_at);
    });
    const atRisk = devices.filter(d => d.quiet && waiting(d) > 0);
    const unsent = devices.reduce((sum, d) => sum + waiting(d), 0);
    const unencrypted = devices.filter(d => d.encrypted === false).length;
    const unrecoverable = devices.filter(d => d.encrypted === true && d.recoverable === false).length;
    const meta = `${devices.length} device${devices.length === 1 ? '' : 's'} · ${unsent} record${unsent === 1 ? '' : 's'} not yet at the district · quiet after ${result.quietHours} h`;

    return (
        <GovPanel title={title} meta={meta} tone="plain" flush>
            {atRisk.length > 0 && (
                <p className="px-3 py-2 text-[12px] bg-red-50 text-red-900 border-b border-red-200" role="alert">
                    <strong>
                        {atRisk.length} quiet device{atRisk.length === 1 ? ' holds' : 's hold'} {atRisk.reduce((s, d) => s + waiting(d), 0)} record(s) that reached no one else.
                    </strong>{' '}
                    Find {atRisk.length === 1 ? 'it' : 'them'} and connect to a network: if a device is lost, those records are lost with it.
                </p>
            )}
            {unencrypted > 0 && (
                <p className="px-3 py-2 text-[12px] bg-amber-50 text-amber-900 border-b border-amber-200">
                    {unencrypted} device{unencrypted === 1 ? ' stores' : 's store'} records unencrypted (an old browser, or a page served over plain HTTP).
                </p>
            )}
            {unrecoverable > 0 && (
                <p className="px-3 py-2 text-[12px] bg-amber-50 text-amber-900 border-b border-amber-200">
                    {unrecoverable} encrypted device{unrecoverable === 1 ? ' has' : 's have'} no recovery copy at the relay: if every PIN on {unrecoverable === 1 ? 'it' : 'them'} is forgotten, records not yet sent cannot be opened. Connect {unrecoverable === 1 ? 'it' : 'them'} to the relay over HTTPS, or use a build that pins the relay&rsquo;s recovery key.
                </p>
            )}
            {devices.length === 0 ? (
                <p className="px-3 py-3 text-[12px] text-slate-600">No device has checked in yet.</p>
            ) : (
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={title}>
                    <table className="gov-table">
                        <thead>
                            <tr>
                                <th scope="col">Device</th>
                                <th scope="col">Facility</th>
                                <th scope="col">Last signed in</th>
                                <th scope="col" className="text-right">Not yet sent</th>
                                <th scope="col">Oldest waiting since</th>
                                <th scope="col">Last upload</th>
                                <th scope="col">Last check-in</th>
                                <th scope="col">Encrypted</th>
                            </tr>
                        </thead>
                        <tbody>
                            {devices.map(d => {
                                const risk = d.quiet && waiting(d) > 0;
                                return (
                                    <tr key={d.device_id} className={risk ? 'bg-red-50' : undefined}>
                                        <td className="font-mono text-[11px]" title={d.device_id}>…{d.device_id.slice(-8)}</td>
                                        <td className="text-[11.5px]">{facilityOf(d.facility_id)}</td>
                                        <td className="text-[11.5px]">
                                            {nameOf(d.user_id)}
                                            {d.role && <span className="block text-[10px] text-slate-600">{ROLE_LABELS[d.role as StaffRole] ?? d.role}</span>}
                                        </td>
                                        <td className="text-right tabular-nums font-bold">
                                            {waiting(d)}
                                            {d.blocked > 0 && <span className="block text-[10px] font-normal text-red-800">{d.blocked} refused</span>}
                                        </td>
                                        <td className="text-[11.5px]">{d.oldest_pending_at && waiting(d) > 0 ? dateTime(d.oldest_pending_at) : '—'}</td>
                                        <td className="text-[11.5px]">{d.last_upload_at ? timeAgo(d.last_upload_at) : 'never'}</td>
                                        <td className="text-[11.5px]">
                                            {timeAgo(d.reported_at)}
                                            {d.quiet && <span className={`block text-[10px] font-bold ${risk ? 'text-red-800' : 'text-amber-800'}`}>quiet</span>}
                                        </td>
                                        <td className="text-[11.5px]">
                                            {d.encrypted === null ? '—' : d.encrypted ? 'Yes' : <span className="font-bold text-amber-800">No</span>}
                                            {d.encrypted && d.recoverable === false && <span className="block text-[10px] font-bold text-amber-800">no recovery copy</span>}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </GovPanel>
    );
}
