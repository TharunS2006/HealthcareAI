/**
 * "These records are on this phone only, and have been for a while."
 *
 * Shown to a signed-in staff member when the oldest record still waiting to
 * upload is older than NEXT_PUBLIC_UNSENT_WARN_HOURS (lib/sync/unsentWarning.ts).
 * The outbox will send it the moment there is signal; this is for when there
 * has been none for most of a day, because until then the phone is the only
 * copy. Counts only — never which patients.
 *
 * It also says when stored records could not be opened (damaged, or sealed
 * with a key this device no longer holds): they are kept as they are and left
 * out of every list, so the screen must say they exist (lib/db.ts).
 */

'use client';

import { useEffect, useState } from 'react';
import { useAuthStore } from '@/stores/authStore';
import { onOutboxChange, outboxSummary, type OutboxSummary } from '@/lib/sync/outbox';
import { onVaultChange } from '@/lib/security/vault';
import { syncedNow } from '@/lib/sync/clock';
import { unsentWarning } from '@/lib/sync/unsentWarning';
import { onUnreadableChange, unreadableRecordCount } from '@/lib/db';
import { useSay } from '@/lib/hooks/useSay';

const CHECK_EVERY_MS = 60_000;

export default function UnsentWarning() {
    const say = useSay();
    const signedIn = useAuthStore(s => Boolean(s.session && !s.session.locked));
    const [summary, setSummary] = useState<OutboxSummary | null>(null);
    const [now, setNow] = useState(() => syncedNow().getTime());
    const [unreadable, setUnreadable] = useState(0);

    useEffect(() => {
        setUnreadable(unreadableRecordCount());
        return onUnreadableChange(setUnreadable);
    }, []);

    useEffect(() => {
        if (!signedIn) return;
        let alive = true;
        const read = async () => {
            const next = await outboxSummary();
            if (!alive) return;
            setSummary(next);
            setNow(syncedNow().getTime());
        };
        void read();
        const timer = window.setInterval(() => void read(), CHECK_EVERY_MS);
        const stopOutbox = onOutboxChange(() => void read());
        const stopVault = onVaultChange(() => void read());
        return () => {
            alive = false;
            window.clearInterval(timer);
            stopOutbox();
            stopVault();
        };
    }, [signedIn]);

    const warning = signedIn ? unsentWarning(summary, now) : null;
    const damaged = signedIn ? unreadable : 0;
    if (!warning && damaged === 0) return null;

    return (
        <div role="status" className="border-b border-yellow bg-yellow-tint text-sm">
            <div className="wrap space-y-1 py-2">
                {warning && (
                    <p>
                        <strong className="font-semibold">
                            {say(
                                `Records not sent to the district service for ${warning.hours} hours: ${warning.records}.`,
                                `${warning.hours} घंटे से जिला सेवा को न भेजे गए रिकॉर्ड: ${warning.records}।`,
                                `${warning.hours} तासांपासून जिल्हा सेवेला न पाठवलेल्या नोंदी: ${warning.records}.`
                            )}
                        </strong>{' '}
                        {say(
                            'The only copy is on this device. Connect to mobile data or Wi-Fi to send them.',
                            'इनकी एकमात्र प्रति इसी डिवाइस पर है। भेजने के लिए मोबाइल डेटा या वाई-फ़ाई से जुड़ें।',
                            'त्यांची एकमेव प्रत याच उपकरणावर आहे. पाठवण्यासाठी मोबाइल डेटा किंवा वाय-फायला जोडा.'
                        )}
                        {warning.refused > 0 && ` ${say(
                            `Not accepted by the district service: ${warning.refused}. Inform the Medical Officer.`,
                            `जिला सेवा द्वारा अस्वीकृत: ${warning.refused}। चिकित्सा अधिकारी को सूचित करें।`,
                            `जिल्हा सेवेने नाकारलेल्या: ${warning.refused}. वैद्यकीय अधिकाऱ्यांना कळवा.`
                        )}`}
                    </p>
                )}
                {damaged > 0 && (
                    <p>
                        <strong className="font-semibold">
                            {say(
                                `Records on this device that cannot be opened: ${damaged}.`,
                                `इस डिवाइस के न खुलने वाले रिकॉर्ड: ${damaged}।`,
                                `या उपकरणावरील न उघडणाऱ्या नोंदी: ${damaged}.`
                            )}
                        </strong>{' '}
                        {say(
                            'They are not deleted, and are left out of the lists. Inform the Medical Officer. Do not clear the data on this device.',
                            'ये हटाए नहीं गए हैं, पर सूचियों में नहीं दिखते। चिकित्सा अधिकारी को सूचित करें। इस डिवाइस का डेटा न मिटाएँ।',
                            'त्या हटवलेल्या नाहीत, पण याद्यांमध्ये दिसत नाहीत. वैद्यकीय अधिकाऱ्यांना कळवा. या उपकरणाचा डेटा पुसू नका.'
                        )}
                    </p>
                )}
            </div>
        </div>
    );
}
