/**
 * Pops a toast when a notification arrives for this user, and sounds the
 * alert tone for Emergencies (if the user has not turned it off).
 *
 * Only notifications that arrive while the user is watching are toasted —
 * the backlog present at sign-in is what the bell's count is for. 'global'
 * uses the app's toaster; 'inline' draws toasts inside the element it sits
 * in, which is how each pane of the two-user simulation gets its own.
 */

'use client';

import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import Icon from '@/components/ui/Icon';
import { PriorityTag } from '@/components/ui/Tag';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { StaffSession } from '@/stores/authStore';
import type { NotificationRecord } from '@/types/referral';
import { useSay } from '@/lib/hooks/useSay';
import { notificationText, notificationTitle } from '@/lib/notifications/words';
import { isAudibleAlert, playEmergencyAlert } from '@/lib/notifications/sound';

interface Props {
    session: StaffSession | null;
    mode?: 'global' | 'inline';
    onOpenReferral?: (referralId: string) => void;
}

export default function NotificationToaster({ session, mode = 'global', onOpenReferral }: Props) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const notifications = useReferralStore(s => s.notifications);
    const referrals = useReferralStore(s => s.referrals);
    const loaded = useReferralStore(s => s.loaded);
    const held = useReferralStore(s => s.heldAlerts);
    const seen = useRef<Set<string> | null>(null);
    const owner = useRef<string | null>(null);
    const heard = useRef<Set<string>>(new Set());
    const [inline, setInline] = useState<NotificationRecord[]>([]);

    // An Emergency that reached this device while its records were locked
    // still sounds (at the first touch, if the page has not been touched since
    // it loaded); the lock screen counts it, and it is stored and shown once
    // the records open (stores/referralStore.ts HeldAlert) — without sounding
    // a second time.
    useEffect(() => {
        if (!session || mode !== 'global') return;
        const fresh = held.filter(a => a.recipientUserId === session.userId && !heard.current.has(a.id));
        if (fresh.length === 0) return;
        fresh.forEach(a => heard.current.add(a.id));
        if (fresh.some(isAudibleAlert)) playEmergencyAlert();
    }, [held, session, mode]);

    useEffect(() => {
        if (!session || !loaded) {
            seen.current = null;
            owner.current = null;
            return;
        }
        const mine = notifications.filter(n => n.recipient_user_id === session.userId && !n.is_read);
        if (seen.current === null || owner.current !== session.userId) {
            // First look for this user: everything already here is backlog.
            seen.current = new Set(mine.map(n => n.id));
            owner.current = session.userId;
            return;
        }
        const fresh = mine.filter(n => !seen.current!.has(n.id));
        if (fresh.length === 0) return;
        fresh.forEach(n => seen.current!.add(n.id));

        if (fresh.some(n => isAudibleAlert(n) && !heard.current.has(n.id))) playEmergencyAlert();

        if (mode === 'inline') {
            setInline(prev => [...fresh, ...prev].slice(0, 3));
            const ids = new Set(fresh.map(n => n.id));
            setTimeout(() => setInline(prev => prev.filter(n => !ids.has(n.id))), 6500);
            return;
        }
        for (const n of fresh.slice(0, 3)) {
            const urgent = n.priority === 'EMERGENCY';
            toast(<span><span className="block font-semibold">{notificationTitle(n.type, language)}</span>{notificationText(n, referrals.find(r => r.id === n.referral_id), language)}</span>, {
                duration: urgent ? 9000 : 5000,
                id: n.id,
                icon: <Icon name="bell" className={`h-6 w-6 self-start ${urgent ? 'text-red' : 'text-brand'}`} />,
            });
        }
        if (fresh.length > 3) toast(say(`Other new notifications: ${fresh.length - 3}`, `अन्य नई सूचनाएँ: ${fresh.length - 3}`, `इतर नवीन सूचना: ${fresh.length - 3}`));
    }, [notifications, referrals, loaded, session, mode, language, say]);

    if (mode !== 'inline' || inline.length === 0) return null;

    return (
        <div className="absolute inset-x-3 bottom-3 z-30 space-y-2 sm:left-auto sm:w-[25rem] sm:max-w-[calc(100%-1.5rem)]" aria-live="polite">
            {inline.map(n => (
                <button
                    key={n.id}
                    type="button"
                    onClick={() => {
                        setInline(prev => prev.filter(x => x.id !== n.id));
                        onOpenReferral?.(n.referral_id);
                    }}
                    className={`w-full rounded border bg-page px-3 py-2 text-left text-sm shadow-pop ${n.priority === 'EMERGENCY' ? 'border-red' : 'border-line-strong'}`}
                >
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
                        {notificationTitle(n.type, language)}
                        {n.priority === 'EMERGENCY' && <PriorityTag priority="EMERGENCY" />}
                    </span>
                    <span className="block text-ink-2">{notificationText(n, referrals.find(r => r.id === n.referral_id), language)}</span>
                </button>
            ))}
        </div>
    );
}
