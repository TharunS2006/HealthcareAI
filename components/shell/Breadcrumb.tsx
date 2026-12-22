/** Where this page is, under the menu bar: the line every Indian government site carries (GIGW 3.0). Not on a phone, where the title is right under the header. */

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { HOME, screenName } from '@/lib/nav';
import { useLanguageStore } from '@/stores/languageStore';
import { useSay } from '@/lib/hooks/useSay';

export default function Breadcrumb() {
    const pathname = usePathname() ?? '/';
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const name = screenName(pathname, language);
    if (pathname === '/' || !name) return null;

    return (
        <div className="no-print border-b border-line bg-wash text-xs max-sm:hidden">
            <div className="wrap py-1.5">
                <nav aria-label={say('You are here', 'आप यहाँ हैं', 'तुम्ही येथे आहात')}>
                    <ol className="flex flex-wrap items-center gap-x-2">
                        <li className="flex items-center gap-x-2">
                            <Link href="/" className="text-brand hover:underline">{HOME.label[language]}</Link>
                            <span aria-hidden="true" className="text-ink-3">»</span>
                        </li>
                        <li aria-current="page" className="font-semibold">{name}</li>
                    </ol>
                </nav>
            </div>
        </div>
    );
}
