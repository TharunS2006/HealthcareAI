/**
 * The bell: the unread count and the latest notifications for one user.
 *
 * Takes the session it belongs to as a prop, so the header shows the tab's
 * user and each pane of the two-user simulation shows its own.
 */

'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { StaffSession } from '@/stores/authStore';
import { notificationText, notificationTitle } from '@/lib/notifications/words';
import { alertSoundEnabled, setAlertSoundEnabled } from '@/lib/notifications/sound';
import { timeAgo } from '@/lib/utils/time';
import { useSay } from '@/lib/hooks/useSay';
import Icon from '@/components/ui/Icon';
import { PriorityTag } from '@/components/ui/Tag';

interface Props {
    session: StaffSession;
    /** Open a referral in place (simulation panes); defaults to /referrals?id=. */
    onOpenReferral?: (referralId: string) => void;
    /** Which edge the dropdown aligns to. */
    align?: 'left' | 'right';
    /** Drawn on the blue header, rather than on a white page. */
    onBar?: boolean;
}

export default function NotificationBell({ session, onOpenReferral, align = 'right', onBar = false }: Props) {
    const router = useRouter();
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const all = useReferralStore(s => s.notifications);
    const referrals = useReferralStore(s => s.referrals);
    const markRead = useReferralStore(s => s.markRead);
    const [open, setOpen] = useState(false);
    const [sound, setSound] = useState(true);
    const [now, setNow] = useState(() => Date.now());
    const panelRef = useRef<HTMLDivElement>(null);

    const mine = useMemo(() => all.filter(n => n.recipient_user_id === session.userId), [all, session.userId]);
    const unread = mine.filter(n => !n.is_read);
    const shown = unread.length > 99 ? '99+' : String(unread.length);

    useEffect(() => setSound(alertSoundEnabled()), []);

    useEffect(() => {
        if (!open) return;
        setNow(Date.now());
        const onDown = (e: MouseEvent) => {
            if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
        };
    }, [open]);

    const openReferral = (notificationId: string, referralId: string) => {
        void markRead([notificationId]);
        setOpen(false);
        if (onOpenReferral) onOpenReferral(referralId);
        else router.push(`/referrals?id=${encodeURIComponent(referralId)}`);
    };

    const urgent = unread.some(n => n.priority === 'EMERGENCY');

    return (
        <div className="relative" ref={panelRef}>
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                className={`touch-target relative inline-flex h-10 w-10 items-center justify-center rounded ${onBar ? 'hover:bg-bar-dark' : 'border border-line-strong text-brand hover:bg-brand-tint'}`}
                aria-expanded={open}
                aria-haspopup="true"
            >
                <Icon name="bell" className="h-6 w-6" />
                {/* Named by its own text, "Notifications, 21 unread", so what a screen
                    reader says always contains the count on screen, "99+" included,
                    even while a new one is arriving (WCAG 2.1 SC 2.5.3). */}
                <span className="sr-only">
                    {unread.length > 0
                        ? say('Notifications, ', 'सूचनाएँ, ', 'सूचना, ')
                        : say('Notifications, none unread', 'सूचनाएँ, कोई अपठित नहीं', 'सूचना, न वाचलेली एकही नाही')}
                </span>
                {unread.length > 0 && (
                    <span className={`tnum absolute right-0 top-0 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full px-1 text-xs font-semibold leading-none ${urgent ? 'bg-red text-on-red ring-1 ring-on-bar' : 'bg-page text-ink ring-1 ring-bar'}`}>
                        {shown}
                    </span>
                )}
                {unread.length > 0 && <span className="sr-only">{say(' unread', ' अपठित', ' न वाचलेल्या')}</span>}
            </button>

            {open && (
                <div
                    className={`absolute ${align === 'right' ? '-right-12 sm:right-0' : 'left-0'} z-[60] mt-2 w-[min(24rem,calc(100vw-2rem))] border border-brand bg-page text-ink shadow-pop`}
                    role="dialog"
                    aria-label={say('Notifications', 'सूचनाएँ', 'सूचना')}
                    style={{ '--focus': 'rgb(var(--c-brand))' } as CSSProperties}
                >
                    <div className="pop-head !min-h-[2.5rem] !pr-4">
                        <h2>{say('Notifications', 'सूचनाएँ', 'सूचना')}</h2>
                        {unread.length > 0 && (
                            <button type="button" onClick={() => void markRead(unread.map(n => n.id))} className="btn-text text-sm">
                                {say('Mark all as read', 'सभी को पठित करें', 'सर्व वाचले म्हणून नोंदवा')}
                            </button>
                        )}
                    </div>
                    <ul className="max-h-[60vh] divide-y overflow-y-auto">
                        {mine.length === 0 && <li className="px-4 py-6 text-sm text-ink-2">{say('No notifications.', 'कोई सूचना नहीं।', 'सूचना नाहीत.')}</li>}
                        {mine.slice(0, 30).map(n => (
                            <li key={n.id}>
                                <button type="button" onClick={() => openReferral(n.id, n.referral_id)} className={`w-full px-4 py-2.5 text-left hover:bg-wash ${n.is_read ? '' : 'bg-brand-tint'}`}>
                                    <span className="flex items-baseline justify-between gap-3 text-sm">
                                        <span className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 ${n.is_read ? 'font-medium' : 'font-semibold'}`}>
                                            {notificationTitle(n.type, language)}
                                            {n.priority === 'EMERGENCY' && <PriorityTag priority="EMERGENCY" />}
                                        </span>
                                        <span className="shrink-0 text-xs text-ink-2">
                                            {!n.is_read && <span className="sr-only">{say('Unread', 'अपठित', 'न वाचलेले')}, </span>}
                                            {timeAgo(n.created_at, now, language)}
                                        </span>
                                    </span>
                                    <span className="mt-0.5 block text-sm text-ink-2">{notificationText(n, referrals.find(r => r.id === n.referral_id), language)}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                    <label className="flex items-center gap-2.5 border-t border-brand-line bg-wash px-4 py-2.5 text-sm">
                        <input
                            type="checkbox"
                            checked={sound}
                            onChange={e => {
                                setSound(e.target.checked);
                                setAlertSoundEnabled(e.target.checked);
                            }}
                        />
                        {say('Sound alert for emergencies', 'आपातकाल पर ध्वनि सूचना', 'आपत्कालीन स्थितीत ध्वनी सूचना')}
                    </label>
                </div>
            )}
        </div>
    );
}
