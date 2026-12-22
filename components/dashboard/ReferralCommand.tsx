/**
 * What is happening now: every open referral, those that need someone first,
 * and the bed position of each centre. Read from the records this device
 * receives as they change.
 *
 * `scopeFacilityId` narrows it all to one centre, for a hospital's own
 * administrator.
 */

'use client';

import { useMemo } from 'react';
import CentresTable from '@/components/dashboard/CentresTable';
import OpenReferrals from '@/components/dashboard/OpenReferrals';
import { Section } from '@/components/ui/Page';
import { useAvailability, useNow } from '@/lib/capacity/useAvailability';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { useSay } from '@/lib/hooks/useSay';
import { useFacilityStore } from '@/stores/facilityStore';
import { useReferralStore } from '@/stores/referralStore';

export default function ReferralCommand({ scopeFacilityId }: { scopeFacilityId?: string }) {
    const say = useSay();
    const all = useReferralStore(s => s.referrals);
    const stored = useFacilityStore(s => s.facilities);
    const facilities = stored.length ? stored : FACILITY_NETWORK;
    const availabilityOf = useAvailability();
    const now = useNow(30_000);

    const referrals = useMemo(
        () => all.filter(r => r.status !== 'CREATED' && (!scopeFacilityId || r.fromFacilityId === scopeFacilityId || r.toFacilityId === scopeFacilityId)),
        [all, scopeFacilityId]
    );

    // A whole district has hundreds of Sub-Centres, and none of them has a bed.
    const listed = scopeFacilityId ? facilities.filter(f => f.id === scopeFacilityId) : facilities.length > 40 ? facilities.filter(f => f.type !== 'SC') : facilities;

    return (
        <div className="space-y-5">
            <OpenReferrals referrals={referrals} now={now} />

            <Section id="centres" title={say('Bed position', 'बिस्तरों की स्थिति', 'खाटांची स्थिती')}>
                <CentresTable facilities={listed} referrals={referrals} availabilityOf={availabilityOf} />
            </Section>
        </div>
    );
}
