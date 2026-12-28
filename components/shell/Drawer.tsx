/**
 * The menu below 1024px: every screen this person may open, who is signed in,
 * the language and the display settings, and sign-out.
 */

'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon, { hasIcon } from '@/components/ui/Icon';
import ConnectionState from '@/components/shell/ConnectionState';
import { useOverlay } from '@/components/ui/useOverlay';
import { useLanguageStore } from '@/stores/languageStore';
import { useAuthStore } from '@/stores/authStore';
import { useDisplayStore } from '@/stores/displayStore';
import { useShellStore } from '@/stores/shellStore';
import { useSay } from '@/lib/hooks/useSay';
import { officeName, roleName } from '@/lib/auth/roleNames';
import { centreFullName } from '@/lib/utils/facilityName';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { EMERGENCY, HOME, PUBLIC_NAV, isCurrent, navFor, type NavGroup } from '@/lib/nav';

export default function Drawer({ onSignOut }: { onSignOut: () => void }) {
    const pathname = usePathname() ?? '/';
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useAuthStore(s => s.session);
    const { largeText, highContrast, setLargeText, setHighContrast } = useDisplayStore();
    const { menuOpen, setMenuOpen, setAssistantOpen } = useShellStore();
    const panel = useRef<HTMLDivElement>(null);
    const close = () => setMenuOpen(false);
    useOverlay(menuOpen, panel, close);

    // A link was followed, or Back was pressed: the menu has done its job.
    useEffect(() => setMenuOpen(false), [pathname, setMenuOpen]);

    if (!menuOpen) return null;

    const groups: NavGroup[] = session
        ? navFor(session.role)
        : [{ title: null, items: [HOME, ...PUBLIC_NAV] }];
    const row = 'flex min-h-[2.75rem] w-full items-center gap-3 px-4 py-2 text-left text-base';

    return (
        <div className="fixed inset-0 z-[70] lg:hidden">
            <div className="absolute inset-0 bg-[rgb(0_0_0/0.45)]" onClick={close} aria-hidden="true" />
            <div
                ref={panel}
                data-overlay
                role="dialog"
                aria-modal="true"
                aria-label={say('Menu', 'मेनू', 'मेनू')}
                tabIndex={-1}
                className="absolute inset-y-0 right-0 flex w-[min(21rem,calc(100vw-3rem))] flex-col bg-page pt-[var(--sat)] shadow-pop outline-none"
            >
                <div className="pop-head !pr-[calc(0.375rem+var(--sar))]">
                    <h2>{say('Menu', 'मेनू', 'मेनू')}</h2>
                    <button type="button" onClick={close} className="pop-close touch-target" aria-label={say('Close menu', 'मेनू बंद करें', 'मेनू बंद करा')}>
                        <Icon name="close" className="h-6 w-6" />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto pb-[calc(1.5rem+var(--sab))] pr-[var(--sar)]">
                    {session && (
                        <div className="border-b border-brand-line bg-wash px-4 py-3">
                            <p className="font-bold leading-snug text-brand">{session.name}</p>
                            <p className="text-sm text-ink-2">{roleName(session.role, language)}</p>
                            <p className="text-sm text-ink-2">{session.facilityId ? centreFullName(session.facilityId, session.facilityName, language) : officeName(session.role, language)}</p>
                        </div>
                    )}

                    <nav aria-label={say('All screens', 'सभी स्क्रीन', 'सर्व स्क्रीन')}>
                        {groups.map((group, i) => (
                            <ul key={group.title?.en ?? i} aria-label={group.items.length > 1 ? group.title?.[language] : undefined} className="border-b border-brand-line">
                                {group.items.map(item => {
                                    const current = isCurrent(pathname, item.href);
                                    return (
                                        <li key={item.href} className="border-b border-line last:border-b-0">
                                            <Link
                                                href={item.href}
                                                onClick={close}
                                                aria-current={current ? 'page' : undefined}
                                                className={`${row} ${current ? 'bg-brand font-semibold text-on-brand' : 'hover:bg-brand-tint'}`}
                                            >
                                                {hasIcon(item.href) && <Icon name={item.href} className={`h-5 w-5 ${current ? '' : 'text-brand'}`} />}
                                                {item.label[language]}
                                            </Link>
                                        </li>
                                    );
                                })}
                            </ul>
                        ))}
                    </nav>

                    <ul className="border-b border-brand-line">
                        {!REFERRALS_ONLY && (
                            <li className="border-b border-line">
                                <button type="button" onClick={() => setAssistantOpen(true)} className={`${row} hover:bg-brand-tint`}>
                                    <Icon name="chat" className="h-5 w-5 text-brand" />
                                    {say('Help', 'सहायता', 'मदत')}
                                </button>
                            </li>
                        )}
                        <li>
                            <Link href={EMERGENCY.href} onClick={close} aria-current={isCurrent(pathname, EMERGENCY.href) ? 'page' : undefined} className={`${row} font-semibold text-red hover:bg-red-tint`}>
                                <Icon name="phone" className="h-5 w-5" />
                                {EMERGENCY.label[language]}
                            </Link>
                        </li>
                    </ul>

                    <div className="border-b border-brand-line px-4 py-1.5">
                        <label className="flex min-h-[2.75rem] items-center justify-between text-base">
                            {say('Larger text', 'बड़े अक्षर', 'मोठी अक्षरे')}
                            <input type="checkbox" checked={largeText} onChange={e => setLargeText(e.target.checked)} className="h-5 w-5" />
                        </label>
                        <label className="flex min-h-[2.75rem] items-center justify-between text-base">
                            {say('High contrast', 'उच्च कंट्रास्ट', 'उच्च कॉन्ट्रास्ट')}
                            <input type="checkbox" checked={highContrast} onChange={e => setHighContrast(e.target.checked)} className="h-5 w-5" />
                        </label>
                    </div>

                    <div className="px-4 pt-4">
                        {session ? (
                            <>
                                <ConnectionState />
                                <button type="button" onClick={onSignOut} className="btn mt-4 w-full">{say('Sign out', 'साइन आउट', 'साइन आउट')}</button>
                            </>
                        ) : (
                            <Link href="/staff/login" onClick={close} className="btn btn-primary w-full">{say('Staff login', 'कर्मचारी लॉगिन', 'कर्मचारी लॉगिन')}</Link>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
