/**
 * The phone's tab bar for signed-in staff: the four screens their role opens
 * most, within reach of a thumb. Everything else is in the menu. It sits above
 * the home indicator and Android's navigation bar, and steps aside while the
 * keyboard is up (app/globals.css, .tab-bar).
 */

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon, { hasIcon } from '@/components/ui/Icon';
import { useLanguageStore } from '@/stores/languageStore';
import { useSay } from '@/lib/hooks/useSay';
import type { StaffRole } from '@/lib/auth/permissions';
import { isCurrent, tabsFor } from '@/lib/nav';

export default function TabBar({ role }: { role: StaffRole }) {
    const pathname = usePathname() ?? '/';
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    return (
        <nav
            aria-label={say('Quick links', 'त्वरित लिंक', 'जलद दुवे')}
            className="tab-bar fixed inset-x-0 bottom-0 z-40 border-t border-line-strong bg-page pb-[var(--sab)] pl-[var(--sal)] pr-[var(--sar)] md:hidden"
        >
            <ul className="flex">
                {tabsFor(role).map(item => {
                    const current = isCurrent(pathname, item.href);
                    return (
                        <li key={item.href} className="min-w-0 flex-1">
                            <Link
                                href={item.href}
                                aria-current={current ? 'page' : undefined}
                                className={`flex h-14 flex-col items-center justify-center gap-0.5 border-t-[3px] pb-[3px] text-xs ${current ? 'border-brand font-semibold text-brand' : 'border-transparent text-ink-2'}`}
                            >
                                {hasIcon(item.href) && <Icon name={item.href} className="h-[1.375rem] w-[1.375rem]" />}
                                <span className="max-w-full truncate px-1 leading-tight">{(item.short ?? item.label)[language]}</span>
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </nav>
    );
}
