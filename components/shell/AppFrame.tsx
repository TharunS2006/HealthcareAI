/**
 * The frame around every page: the line that says where you are, and for
 * signed-in staff the side menu beside the page, and the tab bar under it on a
 * phone. Home and the two login pages stay plain for everyone.
 */

'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import DraftTranslationNotice from '@/components/shared/DraftTranslationNotice';
import Breadcrumb from '@/components/shell/Breadcrumb';
import SideNav from '@/components/shell/SideNav';
import TabBar from '@/components/shell/TabBar';
import { screenName } from '@/lib/nav';
import { useFramed } from '@/lib/hooks/useFramed';
import { useLanguageStore } from '@/stores/languageStore';

export default function AppFrame({ children }: { children: React.ReactNode }) {
    const pathname = usePathname() ?? '/';
    const language = useLanguageStore(s => s.language);
    const framed = useFramed();

    // The export gives every screen the site's title. The browser's tab should
    // name the screen, in the reader's language.
    useEffect(() => {
        const name = screenName(pathname, language);
        if (name) document.title = `${name} | NalamMesh`;
    }, [pathname, language]);

    // While this is set, app/globals.css leaves room for the tab bar and for a lower header.
    useEffect(() => {
        document.documentElement.toggleAttribute('data-signed-in', Boolean(framed));
    }, [framed]);

    return (
        <div className="flex-1">
            <Breadcrumb />
            <div className={framed ? 'with-menu mx-auto max-w-page lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:gap-6 lg:px-6 lg:pb-12 lg:pt-5' : undefined}>
                {framed && <SideNav session={framed} />}
                <div id="main-content" tabIndex={-1} className="min-w-0 outline-none">
                    {framed && <DraftTranslationNotice className="no-print max-lg:border-x-0 max-lg:border-t-0 lg:mb-4" />}
                    {children}
                </div>
            </div>
            {framed && <TabBar role={framed.role} />}
        </div>
    );
}
