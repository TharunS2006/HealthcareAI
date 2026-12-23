/**
 * How current this device's list of facilities is, under the list on
 * /facilities and on the referral form. A device that has not reached the
 * network since a facility was added cannot refer to it, so the line says
 * which list this one is (facilityListSource in lib/facilities/directory.ts).
 */

'use client';

import { facilityListSource, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { dateTime, fullDate } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';

export default function FacilityListStamp({ className = '' }: { className?: string }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { from, asOf } = facilityListSource(useFacilities());
    const list = from === 'network'
        ? say('Facility list updated on the network', 'केंद्र सूची, नेटवर्क पर अद्यतन', 'संस्था यादी, नेटवर्कवर अद्ययावत')
        : say('Facility list supplied with the app', 'केंद्र सूची, ऐप के साथ मिली', 'संस्था यादी, ॲपसोबत मिळालेली');
    // A build's date has no time of day; noon keeps it on the same day in every time zone.
    const when = from === 'network' ? dateTime(asOf, language) : asOf && fullDate(`${asOf}T12:00`, language);
    return <p className={`text-xs text-ink-2 ${className}`} data-facility-list={from}>{when ? `${list}: ${when}` : list}</p>;
}
