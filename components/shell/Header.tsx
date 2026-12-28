/**
 * The top of every page, laid out as an Indian government department's site
 * is: the tricolour, a strip with the government's name, the text size and the
 * language, a white band with the mark and the portal's name, and the menu bar.
 *
 * As the page scrolls, a wide screen keeps the menu bar and a phone keeps the
 * white band, which has the ambulance number and the menu button on it. Below
 * 1024px the menu bar's links are in the drawer (components/shell/Drawer.tsx).
 */

'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import StateEmblem from '@/components/brand/StateEmblem';
import NotificationBell from '@/components/notifications/NotificationBell';
import DemoTools from '@/components/shell/DemoTools';
import Drawer from '@/components/shell/Drawer';
import Icon from '@/components/ui/Icon';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import { useAuthStore, type StaffSession } from '@/stores/authStore';
import { useDisplayStore } from '@/stores/displayStore';
import { useShellStore } from '@/stores/shellStore';
import { useFramed } from '@/lib/hooks/useFramed';
import { useSay } from '@/lib/hooks/useSay';
import { ROLE_HOME } from '@/lib/auth/permissions';
import { roleName } from '@/lib/auth/roleNames';
import { DEPLOYMENT, dep } from '@/lib/config/deployment';
import { PRODUCTION } from '@/lib/config/mode';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { HELPLINES } from '@/lib/data/helplines';
import { ABOUT, EMERGENCY, HOME, POLICIES, PUBLIC_NAV, isCurrent } from '@/lib/nav';

export const LANGUAGES: { code: Language; name: string }[] = [
    { code: 'mr', name: 'मराठी' },
    { code: 'hi', name: 'हिन्दी' },
    { code: 'en', name: 'English' },
];

export default function Header() {
    const router = useRouter();
    const session = useAuthStore(s => s.session);
    const { setMenuOpen } = useShellStore();

    // Leave the guarded page first and end the session on arrival: clearing it
    // here would let the route guard on this page answer 403 before the
    // navigation to sign-in lands.
    const signOut = () => {
        setMenuOpen(false);
        router.push('/staff/login?signout=1');
    };

    return (
        <>
            <TopStrip />
            <Band session={session} onSignOut={signOut} />
            <MenuBar session={session} />
            <DemonstrationNotice />
            <Drawer onSignOut={signOut} />
        </>
    );
}

/** The tricolour, whose site this is, and how it is shown (GIGW 3.0). */
function TopStrip() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const setLanguage = useLanguageStore(s => s.setLanguage);
    const { largeText, highContrast, setLargeText, setHighContrast, restore } = useDisplayStore();

    useEffect(() => restore(), [restore]);

    // Screen readers choose their voice from this.
    useEffect(() => {
        document.documentElement.lang = language;
    }, [language]);

    const name = 'flex h-full items-center whitespace-nowrap pr-2.5 before:mr-2.5 before:h-3 before:border-l before:border-on-bar/50';
    const size = (on: boolean) => `touch-target inline-flex h-6 min-w-[1.75rem] items-center justify-center border border-on-bar/40 px-1 font-semibold ${on ? 'bg-on-bar text-bar-dark' : 'hover:bg-bar'}`;

    return (
        <div className="site-header on-bar bg-bar-dark text-on-bar">
            <div className="grid h-1 grid-cols-3" aria-hidden="true">
                <span className="bg-saffron" />
                <span className="bg-[#fff]" />
                <span className="bg-flag-green" />
            </div>
            <div className="wrap flex h-10 items-center justify-between gap-4 text-xs lg:h-9">
                {/* The government in Marathi and in English. On a phone the reader's own comes
                    first, because a name with no room wraps out of sight and is not cut in
                    half. The rule before the first name is outside the edge. */}
                <p className="h-full min-w-0 overflow-hidden font-medium">
                    <span className="-ml-[calc(0.625rem+1px)] flex h-full flex-wrap">
                        <span lang="mr" className={`${name} ${language === 'en' ? 'max-sm:order-1' : ''}`}>{DEPLOYMENT.government.mr}</span>
                        <span lang="en" className={name}>{DEPLOYMENT.government.en}</span>
                        <span className={`${name} max-md:hidden`}>{dep('authority', language)}</span>
                    </span>
                </p>

                <div className="flex shrink-0 items-center gap-4">
                    <div className="hidden items-center gap-4 lg:flex">
                        <div role="group" aria-label={say('Text size', 'अक्षर का आकार', 'अक्षरांचा आकार')} className="flex -space-x-px">
                            <button type="button" aria-pressed={!largeText} aria-label={say('A, normal text', 'A, सामान्य अक्षर', 'A, सामान्य अक्षरे')} onClick={() => setLargeText(false)} className={size(!largeText)}>A</button>
                            <button type="button" aria-pressed={largeText} aria-label={say('A+, larger text', 'A+, बड़े अक्षर', 'A+, मोठी अक्षरे')} onClick={() => setLargeText(true)} className={`${size(largeText)} text-sm`}>A+</button>
                        </div>
                        <button type="button" aria-pressed={highContrast} onClick={() => setHighContrast(!highContrast)} className="inline-flex items-center gap-1.5 hover:underline">
                            <Icon name="contrast" className="h-4 w-4" />
                            {highContrast ? say('Normal colours', 'सामान्य रंग', 'सामान्य रंग') : say('High contrast', 'उच्च कंट्रास्ट', 'उच्च कॉन्ट्रास्ट')}
                        </button>
                        <span className="h-4 border-l border-on-bar/40" aria-hidden="true" />
                    </div>

                    <div role="group" aria-label={say('Language', 'भाषा', 'भाषा')} className="hidden items-center md:flex">
                        {LANGUAGES.map(({ code, name: own }) => (
                            <button
                                key={code}
                                type="button"
                                lang={code}
                                aria-pressed={language === code}
                                onClick={() => setLanguage(code)}
                                className={`touch-target h-6 px-2.5 ${language === code ? 'bg-saffron font-semibold text-bar-dark' : 'hover:underline'}`}
                            >
                                {own}
                            </button>
                        ))}
                    </div>
                    <label className="md:hidden">
                        <span className="sr-only">{say('Language', 'भाषा', 'भाषा')}</span>
                        <select value={language} onChange={e => setLanguage(e.target.value as Language)} className="strip-select h-8 bg-bar-dark pl-1 text-sm text-on-bar">
                            {LANGUAGES.map(({ code, name: own }) => <option key={code} value={code} lang={code}>{own}</option>)}
                        </select>
                    </label>
                </div>
            </div>
        </div>
    );
}

/**
 * The white band: the emblem, the portal's name, and signing in or out. A page
 * for the public has the helplines in it; a staff screen has a lower band and
 * starts its work higher.
 */
function Band({ session, onSignOut }: { session: StaffSession | null; onSignOut: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { menuOpen, setMenuOpen } = useShellStore();
    const framed = Boolean(useFramed());
    const district = dep('district', language);

    return (
        // lg:z-auto as well as lg:static: <body> is a flex box, where z-index counts
        // without a position, and the notifications would open under the menu bar.
        <header className="site-header sticky top-[var(--sat)] z-50 border-b border-brand-line bg-page lg:static lg:z-auto">
            <div className={`wrap flex h-[var(--header-h)] items-center gap-3 lg:gap-6 ${framed ? 'lg:h-[4.25rem]' : 'lg:h-[5.25rem]'}`}>
                {/* On a phone too narrow for the name beside the buttons, the name wraps
                    out of sight and the mark stands alone. Nothing is cut in half. */}
                <Link href="/" className="flex h-12 min-w-0 flex-wrap items-center gap-x-2.5 overflow-hidden lg:h-auto lg:gap-x-4">
                    <span className="flex h-full items-center">
                        <StateEmblem size={framed ? 48 : 60} className="max-lg:hidden" />
                        <StateEmblem size={42} className="lg:hidden" />
                    </span>
                    <span className="flex-1">
                        <span className="flex items-baseline gap-2.5 text-[min(1.25rem,5vw)] font-bold leading-tight text-brand lg:text-2xl">
                            <span lang="mr" className="border-r border-brand-line pr-2.5 max-sm:hidden">नलममेश</span>
                            <span>NalamMesh</span>
                        </span>
                        <span className={`block h-[1.125rem] overflow-hidden text-xs font-medium text-ink-2 lg:h-[1.3125rem] lg:text-sm ${session ? 'max-sm:hidden' : ''}`}>
                            {say('Rural health services portal', 'ग्रामीण स्वास्थ्य सेवा पोर्टल', 'ग्रामीण आरोग्य सेवा पोर्टल')}
                            {district && <span className="max-lg:hidden">, {say(`${district} district`, `${district} जिला`, `${district} जिल्हा`)}</span>}
                        </span>
                    </span>
                </Link>

                {!framed && (
                    <dl aria-label={say('Helplines', 'हेल्पलाइन', 'हेल्पलाइन')} className="ml-auto hidden divide-x divide-brand-line lg:flex">
                        {HELPLINES.slice(0, 3).map((line, i) => (
                            <div key={line.number} className={`flex flex-col-reverse px-4 text-center ${i > 0 && (session || i === 2) ? 'hidden xl:flex' : ''}`}>
                                <dt className="text-xs text-ink-2">{(line.short ?? line.name)[language]}</dt>
                                <dd><a href={`tel:${line.number}`} className={`tnum text-xl font-bold leading-tight hover:underline ${i === 0 ? 'text-red' : 'text-brand'}`}>{line.number}</a></dd>
                            </div>
                        ))}
                    </dl>
                )}

                <div className={`flex items-center gap-2 max-lg:ml-auto lg:gap-2.5 ${framed ? 'lg:ml-auto' : ''}`}>
                    <a href="tel:108" className="touch-target inline-flex h-10 items-center justify-center gap-1.5 rounded bg-red px-2 text-base font-bold text-on-red hover:bg-red-dark sm:px-3 lg:hidden">
                        <Icon name="phone" className={`h-[1.125rem] w-[1.125rem] ${session ? 'max-sm:hidden' : 'max-[389px]:hidden'}`} />
                        <span className="sr-only">{say('Ambulance', 'एम्बुलेंस', 'रुग्णवाहिका')} </span>
                        108
                    </a>

                    {session ? (
                        <>
                            <div className="hidden max-w-[15rem] text-right lg:block">
                                <p className="truncate text-sm font-semibold leading-snug text-brand">{session.name}</p>
                                <p className="truncate text-xs text-ink-2">{roleName(session.role, language)}</p>
                            </div>
                            <NotificationBell session={session} />
                            <button type="button" onClick={onSignOut} className="btn hidden lg:inline-flex">{say('Sign out', 'साइन आउट', 'साइन आउट')}</button>
                        </>
                    ) : (
                        <Link href="/staff/login" className="btn btn-primary hidden sm:inline-flex">{say('Staff login', 'कर्मचारी लॉगिन', 'कर्मचारी लॉगिन')}</Link>
                    )}

                    <button
                        type="button"
                        onClick={() => setMenuOpen(true)}
                        aria-expanded={menuOpen}
                        aria-haspopup="dialog"
                        aria-label={say('Menu', 'मेनू', 'मेनू')}
                        className="touch-target inline-flex h-10 items-center gap-1.5 rounded border border-brand px-2 font-semibold text-brand hover:bg-brand-tint lg:hidden"
                    >
                        <Icon name="menu" className="h-6 w-6" />
                        <span className="hidden pr-1 sm:inline">{say('Menu', 'मेनू', 'मेनू')}</span>
                    </button>
                </div>
            </div>
        </header>
    );
}

/** The navy bar. The item for the page on screen is underlined in saffron. */
function MenuBar({ session }: { session: StaffSession | null }) {
    const pathname = usePathname() ?? '/';
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { assistantOpen, setAssistantOpen } = useShellStore();

    const publicPage = [...PUBLIC_NAV, EMERGENCY, ...POLICIES, ...ABOUT].some(item => isCurrent(pathname, item.href));
    const items = [
        { ...HOME, current: pathname === '/' },
        ...(session ? [{ href: ROLE_HOME[session.role], label: { en: 'My work', hi: 'मेरा काम', mr: 'माझे काम' }, short: undefined, current: pathname !== '/' && !publicPage }] : []),
        ...PUBLIC_NAV.map(item => ({ ...item, current: isCurrent(pathname, item.href) })),
    ];
    const item = 'flex h-full items-center border-b-[3px] px-3.5 pt-[3px] xl:px-4';

    return (
        <nav aria-label={say('Main', 'मुख्य', 'मुख्य')} className="menu-bar on-bar sticky top-[var(--sat)] z-50 hidden bg-bar text-on-bar lg:block">
            <div className="wrap flex h-[var(--header-h)] items-stretch text-sm font-semibold">
                <ul className="flex">
                    {items.map(({ href, label, short, current }) => (
                        <li key={href}>
                            <Link href={href} aria-current={current ? 'page' : undefined} className={`${item} ${current ? 'border-saffron bg-bar-dark' : 'border-transparent hover:bg-bar-dark'}`}>
                                {(short ?? label)[language]}
                            </Link>
                        </li>
                    ))}
                </ul>
                {!REFERRALS_ONLY && (
                    <button type="button" onClick={() => setAssistantOpen(!assistantOpen)} aria-expanded={assistantOpen} className={`${item} ml-auto gap-2 border-transparent hover:bg-bar-dark`}>
                        <Icon name="chat" className="h-[1.125rem] w-[1.125rem]" />
                        {say('Help', 'सहायता', 'मदत')}
                    </button>
                )}
                <Link href={EMERGENCY.href} aria-current={isCurrent(pathname, EMERGENCY.href) ? 'page' : undefined} className={`${item} ${REFERRALS_ONLY ? 'ml-auto' : ''} bg-red text-on-red hover:bg-red-dark ${isCurrent(pathname, EMERGENCY.href) ? 'border-saffron' : 'border-transparent'}`}>
                    {EMERGENCY.label[language]}
                </Link>
            </div>
        </nav>
    );
}

/** What an evaluation build is: nobody should take it for the department's own site, or its patients for real ones. */
function DemonstrationNotice() {
    const say = useSay();
    if (PRODUCTION) return null;
    return (
        <div role="note" className="no-print border-b border-yellow bg-yellow-tint text-xs text-ink">
            <p className="wrap py-1.5">
                <strong className="mr-2 font-semibold">{say('Demonstration', 'प्रदर्शन', 'प्रात्यक्षिक')}</strong>
                <span className="md:hidden">
                    {say(
                        'Fictional patients. A student prototype, not an official government website.',
                        'काल्पनिक मरीज़। यह छात्रों का प्रोटोटाइप है, आधिकारिक सरकारी वेबसाइट नहीं।',
                        'काल्पनिक रुग्ण. हा विद्यार्थ्यांचा नमुना आहे, अधिकृत शासकीय संकेतस्थळ नाही.'
                    )}
                </span>
                <span className="hidden md:inline">
                    {say(
                        `The patients and staff are fictional. Do not enter real patients. This is a student prototype, not an official ${dep('government', 'en')} website.`,
                        `मरीज़ और कर्मचारी काल्पनिक हैं। वास्तविक मरीज़ की जानकारी न भरें। यह छात्रों का प्रोटोटाइप है, ${dep('government', 'hi')} की आधिकारिक वेबसाइट नहीं।`,
                        `रुग्ण व कर्मचारी काल्पनिक आहेत. खऱ्या रुग्णाची माहिती भरू नका. हा विद्यार्थ्यांचा नमुना आहे, ${dep('government', 'mr')} यांचे अधिकृत संकेतस्थळ नाही.`
                    )}
                </span>{' '}
                <DemoTools />
            </p>
        </div>
    );
}
