/**
 * The side menu for signed-in staff, from 1024px up: where they are posted,
 * the screens their role may open, and whether the network is there.
 */

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import ConnectionState from '@/components/shell/ConnectionState';
import Icon, { hasIcon } from '@/components/ui/Icon';
import { useLanguageStore } from '@/stores/languageStore';
import { useSay } from '@/lib/hooks/useSay';
import { officeName } from '@/lib/auth/roleNames';
import { centreFullName } from '@/lib/utils/facilityName';
import type { StaffSession } from '@/stores/authStore';
import { isCurrent, navFor } from '@/lib/nav';

export default function SideNav({ session }: { session: StaffSession }) {
    const pathname = usePathname() ?? '/';
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    return (
        <aside className="side-nav hidden lg:block">
            <div className="sticky top-[calc(var(--header-h)+var(--sat)+1rem)] max-h-[calc(100dvh-var(--header-h)-var(--sat)-2rem)] overflow-y-auto border border-brand-line bg-page">
                <div className="border-b border-brand-line bg-wash px-4 py-3">
                    <p className="text-xs text-ink-2">{say('Place of posting', 'तैनाती स्थान', 'नेमणुकीचे ठिकाण')}</p>
                    <p className="text-sm font-bold text-brand">
                        {session.facilityId ? centreFullName(session.facilityId, session.facilityName, language) : officeName(session.role, language)}
                    </p>
                </div>

                <nav aria-label={say('Your screens', 'आपकी स्क्रीन', 'तुमच्या स्क्रीन')}>
                    {navFor(session.role).map((group, i) => (
                        <ul key={group.title?.en ?? i} aria-label={group.items.length > 1 ? group.title?.[language] : undefined} className="border-b border-brand-line last:border-b-0">
                            {group.items.map(item => {
                                const current = isCurrent(pathname, item.href);
                                return (
                                    <li key={item.href} className="border-b border-line last:border-b-0">
                                        <Link
                                            href={item.href}
                                            aria-current={current ? 'page' : undefined}
                                            className={`flex items-center gap-3 py-2 pl-4 pr-3 text-sm ${current ? 'bg-brand font-semibold text-on-brand' : 'font-medium hover:bg-brand-tint hover:text-brand'}`}
                                        >
                                            {hasIcon(item.href) && <Icon name={item.href} className={`h-[1.125rem] w-[1.125rem] ${current ? '' : 'text-brand'}`} />}
                                            {item.label[language]}
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    ))}
                </nav>

                <ConnectionState className="border-t border-brand-line bg-wash px-4 py-3" />
            </div>
        </aside>
    );
}
