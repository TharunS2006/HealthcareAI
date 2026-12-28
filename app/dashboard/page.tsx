/**
 * The command centre, for the District Health Officer and the Super Admin: what
 * needs an answer now, the district's figures, its high-risk patients, the
 * devices holding records back, and the state's published statistics. A
 * hospital's administrator sees the first and the last, for their own hospital.
 *
 * The district's figures come from the district service, which counts every
 * record the devices uploaded (GET /api/v1/district/overview). When it cannot
 * be reached the page keeps its last answer, or counts this device's records by
 * the same rules (lib/analytics/districtFigures.ts), and says which it did.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import DistrictFigures, { type Source } from '@/components/dashboard/DistrictFigures';
import HighRiskPatients from '@/components/dashboard/HighRiskPatients';
import ReferralCommand from '@/components/dashboard/ReferralCommand';
import StateFigures from '@/components/dashboard/StateFigures';
import DevicesPanel from '@/components/shared/DevicesPanel';
import { Tabs } from '@/components/ui/Choice';
import { Page, PageHead } from '@/components/ui/Page';
import { districtFigures, figuresFromOverview } from '@/lib/analytics/districtFigures';
import { computeTravelSavings, scoreAllFacilities } from '@/lib/analytics/facilityMetrics';
import { isDistrictWide } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { dep, hasDistrict } from '@/lib/config/deployment';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { facilitiesInUse, useFacilities } from '@/lib/facilities/directory';
import { useDistrictOverview } from '@/lib/hooks/useDistrictOverview';
import { useSay } from '@/lib/hooks/useSay';
import { centreLabel } from '@/lib/utils/facilityName';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useQueueStore } from '@/stores/queueStore';
import { useReferralStore } from '@/stores/referralStore';

type View = 'NOW' | 'FIGURES' | 'PATIENTS' | 'DEVICES' | 'STATE';

export default function CommandCentrePage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const districtWide = isDistrictWide(session?.role ?? null);
    const { patients, loadPatients } = usePatientStore();
    const { referrals, loadReferrals } = useReferralStore();
    const { queue, loadQueue } = useQueueStore();
    const { medicines, loadAll } = useFacilityStore();
    const facilities = useFacilities();
    const [view, setView] = useState<View>('NOW');

    useEffect(() => {
        void loadPatients();
        void loadReferrals();
        void loadQueue();
        void loadAll();
    }, [loadPatients, loadReferrals, loadQueue, loadAll]);

    const state = useDistrictOverview(districtWide, session?.userId ?? null);
    const source: Source = state.status === 'ok' ? { from: 'service', overview: state.overview }
        : state.status === 'failed' && state.last ? { from: 'earlier', overview: state.last.overview, at: state.last.fetchedAt }
        : state.status === 'loading' ? { from: 'asking' }
        : { from: 'device' };
    const overview = 'overview' in source ? source.overview : null;
    const onDevice = useMemo(() => districtFigures(patients, referrals, queue, medicines), [patients, referrals, queue, medicines]);
    const figures = useMemo(() => (overview ? figuresFromOverview(overview) : onDevice), [overview, onDevice]);
    const scorecards = useMemo(() => scoreAllFacilities(facilitiesInUse(facilities)), [facilities]);
    // This needs where each patient lives, which only the device knows.
    const travel = useMemo(() => computeTravelSavings(patients, referrals, facilities), [patients, referrals, facilities]);

    if (!session) return null;

    const views: { value: View; label: string }[] = [
        { value: 'NOW', label: REFERRALS_ONLY ? say('Referrals', 'रेफरल', 'संदर्भ') : say('Referrals and beds', 'रेफरल व बिस्तर', 'संदर्भ व खाटा') },
        ...(districtWide ? [
            { value: 'FIGURES' as const, label: say('Figures', 'आँकड़े', 'आकडे') },
            ...(REFERRALS_ONLY ? [] : [{ value: 'PATIENTS' as const, label: say('High-risk patients', 'उच्च जोखिम वाले मरीज़', 'अतिजोखमीचे रुग्ण') }]),
            { value: 'DEVICES' as const, label: say('Devices', 'डिवाइस', 'उपकरणे') },
        ] : []),
        ...(REFERRALS_ONLY ? [] : [{ value: 'STATE' as const, label: say('State figures', 'राज्य के आँकड़े', 'राज्याचे आकडे') }]),
    ];

    return (
        <Page>
            <PageHead
                title={say('District command centre', 'जिला कमांड सेंटर', 'जिल्हा कमांड केंद्र')}
                note={districtWide
                    ? hasDistrict() && say(`${dep('district', 'en')} district`, `${dep('district', 'hi')} जिला`, `${dep('district', 'mr')} जिल्हा`)
                    : centreLabel(session.facilityId, session.facilityName ?? '', language)}
            />
            <Tabs label={say('What to show', 'क्या देखना है', 'काय पाहायचे')} options={views} value={view} onChange={setView} className={view === 'STATE' ? '' : 'mb-5'} />

            {view === 'NOW' && <ReferralCommand scopeFacilityId={districtWide ? undefined : session.facilityId ?? undefined} />}
            {view === 'FIGURES' && <DistrictFigures figures={figures} source={source} travel={travel} scorecards={scorecards} role={session.role} />}
            {view === 'PATIENTS' && <HighRiskPatients patients={patients} />}
            {view === 'DEVICES' && <DevicesPanel />}
            {view === 'STATE' && <StateFigures />}
        </Page>
    );
}
