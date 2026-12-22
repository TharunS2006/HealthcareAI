/** An address that leads nowhere. */

'use client';

import Link from 'next/link';
import { Page, PageHead, Section } from '@/components/ui/Page';
import { useSay } from '@/lib/hooks/useSay';
import { EMERGENCY, HOME, PUBLIC_NAV } from '@/lib/nav';
import { useLanguageStore } from '@/stores/languageStore';

export default function NotFound() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    return (
        <Page>
            <PageHead
                title={say('Page not found', 'पृष्ठ नहीं मिला', 'पान सापडले नाही')}
                note={say('Check the address, or use the links below.', 'पता जाँचें, या नीचे दिए लिंक का उपयोग करें।', 'पत्ता तपासा, किंवा खालील दुवे वापरा.')}
            />
            <Section className="max-w-[30rem]" title={say('Quick links', 'त्वरित लिंक', 'जलद दुवे')}>
                <ul className="rows">
                    {[HOME, ...PUBLIC_NAV, EMERGENCY].map(item => <li key={item.href}><Link href={item.href} className="link">{item.label[language]}</Link></li>)}
                </ul>
            </Section>
        </Page>
    );
}
