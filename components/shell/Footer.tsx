/**
 * The footer: whose site it is, the helplines, related government websites,
 * the pages a government site has to publish about itself (GIGW 3.0), and when
 * the site last changed. A staff screen has the policies and the date only.
 */

'use client';

import Link from 'next/link';
import StateEmblem from '@/components/brand/StateEmblem';
import { PRODUCTION } from '@/lib/config/mode';
import { dep } from '@/lib/config/deployment';
import { HELPLINES } from '@/lib/data/helplines';
import { ABOUT, POLICIES } from '@/lib/nav';
import { BUILD_YEAR, lastUpdated } from '@/lib/utils/built';
import { useLanguageStore } from '@/stores/languageStore';
import { useFramed } from '@/lib/hooks/useFramed';
import { useSay } from '@/lib/hooks/useSay';

const PORTALS = [
    { href: 'https://mohfw.gov.in', en: 'Ministry of Health and Family Welfare', hi: 'स्वास्थ्य एवं परिवार कल्याण मंत्रालय', mr: 'आरोग्य व कुटुंब कल्याण मंत्रालय' },
    { href: 'https://nhm.gov.in', en: 'National Health Mission', hi: 'राष्ट्रीय स्वास्थ्य मिशन', mr: 'राष्ट्रीय आरोग्य अभियान' },
    { href: 'https://abdm.gov.in', en: 'Ayushman Bharat Digital Mission', hi: 'आयुष्मान भारत डिजिटल मिशन', mr: 'आयुष्मान भारत डिजिटल मिशन' },
    { href: 'https://esanjeevani.mohfw.gov.in', en: 'eSanjeevani', hi: 'ई-संजीवनी', mr: 'ई-संजीवनी' },
];

export default function Footer() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const framed = Boolean(useFramed());
    const updated = lastUpdated(language);
    const about = [...POLICIES, ...ABOUT];

    // Only a build the department itself deploys may speak in its name.
    const owner = PRODUCTION
        ? `© ${BUILD_YEAR} ${dep('authority', language)}, ${dep('government', language)}`
        : say(
            `© ${BUILD_YEAR} Team TechDevs_6, for Smart India Hackathon 2026. A prototype, not an official ${dep('government', 'en')} website.`,
            `© ${BUILD_YEAR} टीम TechDevs_6, स्मार्ट इंडिया हैकाथॉन 2026 के लिए। यह प्रोटोटाइप है, ${dep('government', 'hi')} की आधिकारिक वेबसाइट नहीं।`,
            `© ${BUILD_YEAR} टीम TechDevs_6, स्मार्ट इंडिया हॅकॅथॉन 2026 साठी. हा नमुना आहे, ${dep('government', 'mr')} यांचे अधिकृत संकेतस्थळ नाही.`
        );
    const closing = (
        <div className="wrap flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 py-3 text-xs">
            <p>{owner}</p>
            {updated && <p>{say(`Last updated: ${updated}`, `अंतिम अद्यतन: ${updated}`, `शेवटचे अद्यतन: ${updated}`)}</p>}
        </div>
    );

    if (framed) {
        return (
            <footer className="site-footer on-bar border-t-4 border-saffron bg-bar-dark pb-[calc(var(--tabbar-h)+var(--sab))] text-xs text-on-bar">
                <nav aria-label={say('Website policies', 'वेबसाइट नीतियाँ', 'संकेतस्थळ धोरणे')} className="border-b border-on-bar/25">
                    <ul className="wrap flex flex-wrap gap-x-5 py-2">
                        {about.map(item => <li key={item.href}><Link href={item.href} className="inline-block py-1 hover:text-saffron hover:underline">{item.label[language]}</Link></li>)}
                    </ul>
                </nav>
                {closing}
            </footer>
        );
    }

    const heading = 'mb-2 border-b border-on-bar/25 pb-1.5 text-sm font-semibold';
    const link = 'inline-block py-1 hover:text-saffron hover:underline';
    return (
        <footer className="site-footer on-bar border-t-4 border-saffron bg-bar-dark pb-[calc(var(--tabbar-h)+var(--sab))] text-sm text-on-bar">
            <div className="wrap grid gap-x-10 gap-y-7 py-8 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.1fr_1.15fr_1.35fr]">
                <div className="flex gap-4">
                    {PRODUCTION && <StateEmblem size={56} light />}
                    <div>
                        <p className="font-semibold leading-snug">
                            {dep('authority', language)}
                            <span className="block font-normal">{dep('government', language)}</span>
                        </p>
                        <p className="mt-3 text-xs leading-5">
                            {dep('authorityAddress', language) && <span className="mb-2 block">{dep('authorityAddress', language)}</span>}
                            <span className="block font-semibold">{say('Nodal officer', 'नोडल अधिकारी', 'नोडल अधिकारी')}</span>
                            {dep('nodalOfficer', language)}
                        </p>
                    </div>
                </div>

                <section aria-labelledby="helplines">
                    <h2 id="helplines" className={heading}>{say('Helplines (24×7)', 'हेल्पलाइन (24×7)', 'हेल्पलाइन (24×7)')}</h2>
                    <ul>
                        {HELPLINES.map(line => (
                            <li key={line.number} className="flex items-baseline justify-between gap-3 py-1">
                                {line.name[language]}
                                <a href={`tel:${line.number}`} className="tnum font-bold text-saffron hover:underline">{line.number}</a>
                            </li>
                        ))}
                    </ul>
                </section>

                <nav aria-labelledby="footer-portals">
                    <h2 id="footer-portals" className={heading}>{say('Related websites', 'संबंधित वेबसाइटें', 'संबंधित संकेतस्थळे')}</h2>
                    <ul>
                        {PORTALS.map(item => <li key={item.href}><a href={item.href} target="_blank" rel="noreferrer" className={link}>{item[language]}</a></li>)}
                    </ul>
                </nav>

                <nav aria-labelledby="footer-policies">
                    <h2 id="footer-policies" className={heading}>{say('Website policies', 'वेबसाइट नीतियाँ', 'संकेतस्थळ धोरणे')}</h2>
                    <ul className="grid grid-cols-2 gap-x-4">
                        {about.map(item => <li key={item.href}><Link href={item.href} className={link}>{item.label[language]}</Link></li>)}
                    </ul>
                </nav>
            </div>
            <div className="border-t border-on-bar/25">{closing}</div>
        </footer>
    );
}
