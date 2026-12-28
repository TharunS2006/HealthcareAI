/** Open a referral from the QR code on the patient's slip, with no network. */

'use client';

import ScanDialog from '@/components/shared/ScanDialog';
import { useSay } from '@/lib/hooks/useSay';
import type { StaffSession } from '@/stores/authStore';
import { useReferralStore } from '@/stores/referralStore';

export default function ScanSlip({ session, onOpened, onClose }: {
    session: StaffSession;
    /** The referral is on this device now, as delivered to this facility. */
    onOpened: (referralId: string) => void;
    onClose: () => void;
}) {
    const say = useSay();
    const receiveSlip = useReferralStore(s => s.receiveSlip);
    return (
        <ScanDialog
            title={say('Scan referral slip', 'रेफरल पर्ची स्कैन करें', 'संदर्भ चिठ्ठी स्कॅन करा')}
            onClose={onClose}
            onText={async text => {
                const result = await receiveSlip(text, session);
                if (!result.ok) return result.message;
                onOpened(result.value.id);
                return null;
            }}
        />
    );
}
