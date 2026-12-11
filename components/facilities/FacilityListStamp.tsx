/**
 * How current this device's facility list is — on /facilities and the
 * referral form. A device that has not reached the relay since the district
 * added or changed a facility cannot refer by the new list, and offline that
 * is expected; the line says which list it is so nobody takes it for the
 * network's when it is not (lib/facilities/directory.ts facilityListSource).
 */

'use client';

import { facilityListSource, useFacilities } from '@/lib/facilities/directory';
import { useStaffText } from '@/components/shared/useStaffText';

export default function FacilityListStamp({ className = '' }: { className?: string }) {
    const tx = useStaffText();
    const source = facilityListSource(useFacilities());
    const text = source.from === 'network'
        ? tx('fac.listNetwork', { time: new Date(source.asOf!).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) })
        : source.asOf
            ? tx('fac.listBuild', { date: source.asOf })
            : tx('fac.listBuildUndated');
    return <p className={`text-[11px] text-slate-600 ${className}`} data-facility-list={source.from}>{text}</p>;
}
