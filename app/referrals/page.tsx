/**
 * Referrals between centres. A Sub-Centre raises and follows its referrals
 * here; a PHC or hospital receives, answers and admits them; the District
 * Health Officer watches the district. What each person may see and do is
 * decided by lib/auth/permissions.ts and lib/referrals/workflow.ts; this page
 * only arranges it.
 *
 * On a wide screen an open referral sits beside the list. On a narrower one it
 * takes the list's place, with a way back.
 */

'use client';

import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import NewReferralForm from '@/components/referrals/NewReferralForm';
import ReferralBoard from '@/components/referrals/ReferralBoard';
import ReferralDetail from '@/components/referrals/ReferralDetail';
import ScanSlip from '@/components/referrals/ScanSlip';
import { Page, PageHead, Section } from '@/components/ui/Page';
import { can } from '@/lib/auth/permissions';
import { officeName } from '@/lib/auth/roleNames';
import { useSession } from '@/lib/auth/session';
import { useMediaQuery } from '@/lib/hooks/useMediaQuery';
import { useSay } from '@/lib/hooks/useSay';
import { centreLabel } from '@/lib/utils/facilityName';
import { useLanguageStore } from '@/stores/languageStore';

function Referrals() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const router = useRouter();
    const params = useSearchParams();
    const [openId, setOpenId] = useState<string | null>(params?.get('id') ?? null);
    const [creating, setCreating] = useState(params?.get('new') === '1');
    const [scanning, setScanning] = useState(params?.get('scan') === '1');
    const wide = useMediaQuery('(min-width: 1180px)');

    // The bell links here with ?id=; follow it when it changes.
    useEffect(() => {
        const id = params?.get('id');
        if (id) {
            setOpenId(id);
            setCreating(false);
        }
    }, [params]);

    if (!session) return null;

    const canCreate = can(session.role, 'referral:create') && Boolean(session.facilityId);
    const canScan = can(session.role, 'referral:receive') && Boolean(session.facilityId);
    const openReferral = (id: string) => {
        setCreating(false);
        setOpenId(id);
        router.replace(`/referrals?id=${encodeURIComponent(id)}`, { scroll: false });
        if (!wide) window.scrollTo({ top: 0 });
    };
    const stopScanning = () => {
        setScanning(false);
        if (params?.get('scan')) router.replace('/referrals', { scroll: false });
    };
    const close = () => {
        setOpenId(null);
        setCreating(false);
        router.replace('/referrals', { scroll: false });
    };

    if (creating) {
        return (
            <>
                <PageHead title={say('New referral', 'नया रेफरल', 'नवीन संदर्भ')} />
                <Section main title={say('Referral form', 'रेफरल फ़ॉर्म', 'संदर्भ फॉर्म')} aside={centreLabel(session.facilityId ?? '', session.facilityName, language)}>
                    <NewReferralForm session={session} onCreated={r => openReferral(r.id)} onCancel={close} />
                </Section>
            </>
        );
    }

    const head = (
        <PageHead
            title={say('Referrals', 'रेफरल', 'संदर्भ सेवा')}
            note={session.facilityId ? centreLabel(session.facilityId, session.facilityName, language) : officeName(session.role, language)}
        >
            {canScan && (
                <button type="button" onClick={() => setScanning(true)} className="btn">
                    {say('Scan referral slip', 'रेफरल पर्ची स्कैन करें', 'संदर्भ चिठ्ठी स्कॅन करा')}
                </button>
            )}
            {canCreate && (
                <button type="button" onClick={() => { setOpenId(null); setCreating(true); window.scrollTo({ top: 0 }); }} className="btn btn-primary">
                    {say('New referral', 'नया रेफरल', 'नवीन संदर्भ')}
                </button>
            )}
        </PageHead>
    );

    // On a narrow screen the open referral takes the whole page. It keeps its place
    // in the tree either way: turning a tablet must not close the slip being
    // scanned, or lose what is being typed.
    const alone = Boolean(openId) && !wide;

    return (
        <>
            {alone
                ? <button type="button" onClick={close} className="btn btn-sm mb-4">{say('All referrals', 'सभी रेफरल', 'सर्व संदर्भ')}</button>
                : head}
            {!alone && scanning && canScan && <ScanSlip session={session} onOpened={id => { setScanning(false); openReferral(id); }} onClose={stopScanning} />}
            {openId ? (
                <div className={alone ? undefined : 'grid grid-cols-[minmax(0,21rem)_minmax(0,1fr)] items-start gap-x-5'}>
                    {!alone && <ReferralBoard session={session} selectedId={openId} onOpen={openReferral} compact />}
                    <ReferralDetail referralId={openId} session={session} onClose={alone ? undefined : close} onOpenReferral={openReferral} heading={alone ? 'h1' : 'h2'} />
                </div>
            ) : (
                <ReferralBoard session={session} onOpen={openReferral} />
            )}
        </>
    );
}

export default function ReferralsPage() {
    return (
        <Page>
            <Suspense fallback={null}>
                <Referrals />
            </Suspense>
        </Page>
    );
}
