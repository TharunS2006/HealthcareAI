/**
 * Home, set out as a department's portal is: a search for a health facility
 * with the district's own beside it on a map, the schemes a patient can use,
 * the links for staff and the documents, and down the side the notices, the
 * clinic days and the health days.
 *
 * It shows no counts of patients or referrals. Those belong to the screens
 * behind sign-in. Where the app is used for referrals only (lib/config/scope.ts)
 * it has the search and the staff's links: the schemes, clinic days and notices
 * are on the department's own site, and somebody has to keep them right.
 */

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import CareRoute from '@/components/public/CareRoute';
import ClinicDays from '@/components/public/ClinicDays';
import FacilityMap, { onMap } from '@/components/public/FacilityMap';
import HealthCalendar from '@/components/public/HealthCalendar';
import Notices from '@/components/public/Notices';
import Icon from '@/components/ui/Icon';
import { Section } from '@/components/ui/Page';
import { ROLE_HOME } from '@/lib/auth/permissions';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { CARE_NEEDS } from '@/lib/data/careNeeds';
import { DOCUMENTS } from '@/lib/data/documents';
import { SCHEMES } from '@/lib/data/schemes';
import { facilitiesInUse, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { STAFF_SERVICES } from '@/lib/nav';
import { useAuthStore } from '@/stores/authStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';

const OFTEN = ['delivery', 'vaccination', 'x-ray', 'dialysis', 'malaria'];

export default function Home() {
    const say = useSay();

    if (REFERRALS_ONLY) {
        return (
            <main className="page">
                <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_19rem]">
                    <FindAFacility />
                    <aside className="space-y-6">
                        <StaffServices />
                        <Documents />
                    </aside>
                </div>
            </main>
        );
    }

    return (
        <main className="page space-y-6 lg:space-y-8">
            {/* A phone reads these in order; a wide screen puts the aside beside the other three. */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] lg:grid-rows-[auto_auto_1fr] lg:gap-x-6 lg:gap-y-8">
                <FindAFacility />

                <aside className="space-y-6 md:max-lg:columns-2 md:max-lg:gap-x-6 lg:col-start-2 lg:row-span-3 lg:row-start-1 [&>*]:break-inside-avoid">
                    <Section main id="notices" title={say('Notices', 'सूचनाएँ', 'सूचना')}>
                        <Notices />
                    </Section>
                    <Section side id="clinic-days" title={say('Clinic days at PHCs', 'PHC में क्लिनिक के दिन', 'PHC मधील तपासणीचे दिवस')}>
                        <ClinicDays level="PHC" />
                    </Section>
                    <Section side id="health-calendar" title={say('Health calendar', 'स्वास्थ्य कैलेंडर', 'आरोग्य दिनदर्शिका')}>
                        <HealthCalendar />
                    </Section>
                    <Section side id="free-services" title={say('Free of charge', 'नि:शुल्क सेवाएँ', 'मोफत सेवा')}>
                        <ul className="list-disc space-y-1 pl-4 text-sm marker:text-brand">
                            <li>{say('OPD consultation', 'ओपीडी परामर्श', 'ओपीडी सल्ला')}</li>
                            <li>{say('Essential medicines (IPHS list)', 'आवश्यक दवाएँ (IPHS सूची)', 'अत्यावश्यक औषधे (IPHS यादी)')}</li>
                            <li>{say('Antenatal care, delivery, vaccination', 'प्रसवपूर्व देखभाल, प्रसव, टीकाकरण', 'प्रसूतिपूर्व काळजी, प्रसूती, लसीकरण')}</li>
                            <li>{say('108 and 102 ambulance', '108 व 102 एम्बुलेंस', '108 व 102 रुग्णवाहिका')}</li>
                        </ul>
                    </Section>
                </aside>

                <Schemes />
                <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                    <StaffServices />
                    <Documents />
                </div>
            </div>
        </main>
    );
}

/** The search, under it how a patient moves from the village to the district hospital, and beside both the map. */
function FindAFacility() {
    const say = useSay();
    const router = useRouter();
    const language = useLanguageStore(s => s.language);
    const loadAll = useFacilityStore(s => s.loadAll);
    const network = facilitiesInUse(useFacilities());
    const [query, setQuery] = useState('');

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const search = (event: React.FormEvent) => {
        event.preventDefault();
        const q = query.trim();
        router.push(q ? `/facilities?q=${encodeURIComponent(q)}` : '/facilities');
    };

    const mapped = onMap(network);
    const all = <Link href="/facilities" className="link text-sm">{say('View all facilities', 'सभी केंद्र देखें', 'सर्व संस्था पाहा')}</Link>;

    return (
        <section aria-labelledby="find-title" className={`grid grid-cols-1 border border-brand-line bg-page ${mapped ? 'md:grid-cols-[minmax(0,1fr)_23rem] lg:grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_26rem] xl:grid-rows-[auto_1fr]' : ''}`}>
            <div className={`bg-brand-tint px-5 py-6 xl:px-6 ${mapped ? 'md:col-span-2 xl:col-span-1' : ''}`}>
                <h1 id="find-title" className="lg:text-3xl">{say('Find a government health facility', 'सरकारी स्वास्थ्य केंद्र खोजें', 'शासकीय आरोग्य संस्था शोधा')}</h1>
                <p className="mt-1.5 max-w-text">
                    {say(
                        'For common illness, first visit the nearest Sub-Centre or Primary Health Centre.',
                        'सामान्य बीमारी में पहले नज़दीकी उप-केंद्र या प्राथमिक स्वास्थ्य केंद्र जाएँ।',
                        'सामान्य आजारासाठी प्रथम जवळच्या उपकेंद्रात किंवा प्राथमिक आरोग्य केंद्रात जा.'
                    )}
                </p>

                <form onSubmit={search} role="search" className="mt-5 max-w-[40rem]">
                    <label htmlFor="find-care" className="label">
                        {say('Village, facility or service', 'गाँव, केंद्र या सेवा', 'गाव, संस्था किंवा सेवा')}
                    </label>
                    <div className="flex">
                        <input id="find-care" type="search" value={query} onChange={e => setQuery(e.target.value)} className="input min-h-[3rem] rounded-r-none border-r-0 border-brand" />
                        <button type="submit" className="btn btn-primary btn-lg rounded-l-none">
                            <Icon name="search" />
                            {say('Search', 'खोजें', 'शोधा')}
                        </button>
                    </div>
                </form>

                <p className="mt-3 text-sm">
                    {say('Frequently searched:', 'अक्सर खोजे गए:', 'वारंवार शोधलेले:')}{' '}
                    {OFTEN.map((key, i) => {
                        const need = CARE_NEEDS.find(n => n.key === key);
                        return need && (
                            <span key={key}>
                                <Link href={`/facilities?need=${key}`} className="link whitespace-nowrap">{need.label[language]}</Link>
                                {i < OFTEN.length - 1 ? ', ' : ''}
                            </span>
                        );
                    })}
                </p>
            </div>
            <div className="px-5 py-5 xl:px-6">
                <CareRoute facilities={network} />
                {!mapped && <p className="mt-4">{all}</p>}
            </div>
            {mapped && (
                <FacilityMap facilities={network} className="border-line bg-brand-tint p-3 max-md:border-t md:border-l xl:col-start-2 xl:row-span-2 xl:row-start-1">{all}</FacilityMap>
            )}
        </section>
    );
}

function Schemes() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    return (
        <Section id="schemes" title={say('Health schemes and programmes', 'स्वास्थ्य योजनाएँ एवं कार्यक्रम', 'आरोग्य योजना व कार्यक्रम')}>
            <table className="table table-stack">
                <thead>
                    <tr>
                        <th scope="col" className="w-[36%]">{say('Scheme', 'योजना', 'योजना')}</th>
                        <th scope="col" className="w-[26%]">{say('Beneficiaries', 'लाभार्थी', 'लाभार्थी')}</th>
                        <th scope="col">{say('Benefits', 'लाभ', 'लाभ')}</th>
                    </tr>
                </thead>
                <tbody>
                    {SCHEMES.map(scheme => (
                        <tr key={scheme.name.en}>
                            <th scope="row" className="text-brand">{scheme.name[language]}</th>
                            <td className="max-sm:text-ink-2">{scheme.beneficiaries[language]}</td>
                            <td>{scheme.benefits[language]}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Section>
    );
}

function StaffServices() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useAuthStore(s => s.session);
    return (
        <Section
            main={REFERRALS_ONLY}
            id="staff-services"
            title={say('Services for health staff', 'स्वास्थ्य कर्मियों के लिए सेवाएँ', 'आरोग्य कर्मचाऱ्यांसाठी सेवा')}
            aside={session
                ? <Link href={ROLE_HOME[session.role]} className="link">{say('My work', 'मेरा काम', 'माझे काम')}</Link>
                : <Link href="/staff/login" className="link">{say('Staff login', 'कर्मचारी लॉगिन', 'कर्मचारी लॉगिन')}</Link>}
        >
            <ul className={`flush quick-links grid grid-cols-1 text-sm [&>li]:border-line ${REFERRALS_ONLY ? '[&>li:not(:last-child)]:border-b' : 'max-sm:[&>li:not(:last-child)]:border-b sm:grid-flow-col sm:grid-cols-2 sm:grid-rows-5 sm:[&>li:not(:nth-child(5n))]:border-b sm:[&>li:nth-child(n+6)]:border-l'}`}>
                {STAFF_SERVICES.map(({ href, label }) => <li key={href}><Link href={href}>{label[language]}</Link></li>)}
            </ul>
        </Section>
    );
}

function Documents() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    return (
        <Section id="documents" title={say('Documents', 'दस्तावेज़', 'दस्तऐवज')}>
            <ul className="rows text-sm">
                {DOCUMENTS.map(doc => (
                    <li key={doc.href}>
                        <a href={doc.href} target="_blank" rel="noreferrer" className="link">{doc.title[language]}{doc.pdf && '\u00A0(PDF)'}</a>
                        <span className="block text-xs text-ink-2">{doc.issued[language]}</span>
                    </li>
                ))}
            </ul>
        </Section>
    );
}
