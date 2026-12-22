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
import { unsentWarning } from '@/lib/sync/unsentWarning';
import { onUnreadableChange, unreadableRecordCount } from '@/lib/db';

const CHECK_EVERY_MS = 60_000;

export default function UnsentWarning() {
    const signedIn = useAuthStore(s => Boolean(s.session && !s.session.locked));
    const [summary, setSummary] = useState<OutboxSummary | null>(null);
    const [now, setNow] = useState(() => Date.now());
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
            setNow(Date.now());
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

    const records = warning ? `${warning.records} record${warning.records === 1 ? '' : 's'}` : '';
    return (
        <div role="status" className="border-b border-amber-400 bg-amber-50 px-4 py-2 text-[0.8125rem] text-amber-950">
            {warning && (
                <p className="mx-auto max-w-6xl">
                    <span className="font-bold">{records} made on this device {warning.records === 1 ? 'has' : 'have'} not reached the district service for {warning.hours} hours.</span>{' '}
                    Until {warning.records === 1 ? 'it does, it exists' : 'they do, they exist'} only here: if this device is lost or broken,{' '}
                    {warning.records === 1 ? 'it is' : 'they are'} lost with it. Connect to mobile data or Wi-Fi to upload.
                    {warning.refused > 0 && ` ${warning.refused} of them ${warning.refused === 1 ? 'was' : 'were'} refused by the district service and will not go by waiting — tell your Medical Officer.`}
                </p>
            )}
            {damaged > 0 && (
                <p className="mx-auto max-w-6xl">
                    <span className="font-bold">{damaged} stored record{damaged === 1 ? '' : 's'} on this device could not be opened</span>{' '}
                    (damaged, or sealed with a key this device no longer holds). {damaged === 1 ? 'It is' : 'They are'} kept as {damaged === 1 ? 'it is' : 'they are'}, and left out of every list. Tell your Medical Officer; do not clear this device&rsquo;s data.
                </p>
            )}
        </div>
    );
}
