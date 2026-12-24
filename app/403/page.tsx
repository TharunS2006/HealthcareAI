/**
 * Where the route guard sends someone who opens a page their role may not use.
 * It says which page, who may open it and who they are signed in as, so "wrong
 * role" and "not signed in" do not look like the same problem.
 */

'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Facts, Page, PageHead, Section } from '@/components/ui/Page';
import { ROLE_HOME, STAFF_ROLES, can, requiredPermissionForRoute } from '@/lib/auth/permissions';
import { officeName, roleName } from '@/lib/auth/roleNames';
import { useSay } from '@/lib/hooks/useSay';
import { screenName } from '@/lib/nav';
import { centreLabel } from '@/lib/utils/facilityName';
import { useAuthStore } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';

function NotPermitted() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const from = useSearchParams()?.get('from') ?? '';
    const session = useAuthStore(s => s.session);
    const needed = from ? requiredPermissionForRoute(from) : null;
    const holders = needed ? STAFF_ROLES.filter(r => can(r, needed)) : [];
    const signIn = `/staff/login${from ? `?next=${encodeURIComponent(from)}` : ''}`;

    const facts: [string, string][] = [
        ...(from ? [[say('Page', 'पृष्ठ', 'पान'), screenName(from, language) ?? from] as [string, string]] : []),
        ...(holders.length > 0 ? [[say('Permitted roles', 'अनुमत भूमिकाएँ', 'परवानगी असलेल्या भूमिका'), holders.map(r => roleName(r, language)).join(', ')] as [string, string]] : []),
        [
            say('Signed in as', 'साइन इन', 'साइन इन'),
            session
                ? `${session.name}, ${roleName(session.role, language)}, ${session.facilityId ? centreLabel(session.facilityId, session.facilityName, language) : officeName(session.role, language)}`
                : say('Not signed in', 'साइन इन नहीं हैं', 'साइन इन केलेले नाही'),
        ],
    ];

    return (
        <Page>
            <PageHead
                title={session
                    ? say('Access not permitted', 'प्रवेश की अनुमति नहीं', 'प्रवेशाची परवानगी नाही')
                    : say('Staff login required', 'कर्मचारी लॉगिन आवश्यक', 'कर्मचारी लॉगिन आवश्यक')}
            />
            <Section className="max-w-[48rem]" title={say('Access details', 'प्रवेश विवरण', 'प्रवेश तपशील')}>
                <Facts className="[--facts:7.5rem] sm:[--facts:11rem]" items={facts} />
                <div className="mt-4 flex flex-wrap gap-2">
                    {session && <Link href={ROLE_HOME[session.role]} className="btn btn-primary">{say('My work', 'मेरा काम', 'माझे काम')}</Link>}
                    <Link href={signIn} className={`btn ${session ? '' : 'btn-primary'}`}>
                        {session ? say('Sign in as another user', 'दूसरे उपयोगकर्ता के रूप में साइन इन', 'दुसऱ्या वापरकर्त्याने साइन इन') : say('Staff login', 'कर्मचारी लॉगिन', 'कर्मचारी लॉगिन')}
                    </Link>
                    <Link href="/" className="btn">{say('Home', 'मुख्य पृष्ठ', 'मुख्य पान')}</Link>
                </div>
                {session && (
                    <p className="mt-4 text-sm text-ink-2">
                        {say('For a correction in role or posting, contact the Super Admin.', 'भूमिका या तैनाती में सुधार के लिए सुपर एडमिन से संपर्क करें।', 'भूमिका किंवा नेमणुकीतील दुरुस्तीसाठी सुपर ॲडमिनशी संपर्क करा.')}
                    </p>
                )}
            </Section>
        </Page>
    );
}

export default function ForbiddenPage() {
    return (
        <Suspense fallback={<Page><p className="text-ink-2">Loading</p></Page>}>
            <NotPermitted />
        </Suspense>
    );
}
