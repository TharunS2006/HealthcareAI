/**
 * Home, set out as a department's portal is: a search for a health facility
 * with the district's own beside it on a map, the schemes a patient can use and
 * the services staff sign in to, and down the side the notices, the clinic days
 * and the health days.
 *
 * It shows no counts of patients or referrals. Those belong to the screens
 * behind sign-in.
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
import { CARE_NEEDS } from '@/lib/data/careNeeds';
import { DOCUMENTS } from '@/lib/data/documents';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { SCHEMES } from '@/lib/data/schemes';
import { useSay } from '@/lib/hooks/useSay';
import { REFERRAL_TIMING } from '@/lib/referrals/config';
import { useAuthStore } from '@/stores/authStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';

const OFTEN = ['delivery', 'vaccination', 'x-ray', 'dialysis', 'malaria'];

export default function Home() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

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
                    <Section side id="documents" title={say('Documents', 'दस्तावेज़', 'दस्तऐवज')}>
                        <ul className="rows text-sm">
                            {DOCUMENTS.map(doc => (
                                <li key={doc.href}>
                                    <a href={doc.href} target="_blank" rel="noreferrer" className="link">{doc.title[language]}{doc.pdf && ' (PDF)'}</a>
                                    <span className="block text-xs text-ink-2">{doc.issued[language]}</span>
                                </li>
                            ))}
                        </ul>
                    </Section>
                </aside>

                <Schemes />
                <StaffServices />
            </div>
        </main>
    );
}

/** The search, under it how a patient moves from the village to the district hospital, and beside both the map. */
function FindAFacility() {
    const say = useSay();
    const router = useRouter();
    const language = useLanguageStore(s => s.language);
    const { facilities: stored, loadAll } = useFacilityStore();
    const [query, setQuery] = useState('');

    useEffect(() => {
        void loadAll();
    }, [loadAll]);
    // The list the app ships with, until this device's own has loaded.
    const network = stored.length > 0 ? stored : FACILITY_NETWORK;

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

/** The register of what the portal does for staff. Each opens its screen, by way of the login for a visitor. */
function StaffServices() {
    const say = useSay();
    const session = useAuthStore(s => s.session);
    const minutes = REFERRAL_TIMING.EMERGENCY_ACK_MINUTES;

    const services: { href: string; name: string; does: string; who: string }[] = [
        {
            href: '/opd',
            name: say('OPD registration and triage', 'ओपीडी पंजीकरण व ट्राइएज', 'ओपीडी नोंदणी व ट्राइएज'),
            does: say('Patient registration, vital signs, and triage against IPHS danger signs', 'मरीज़ पंजीकरण, नाड़ी व रक्तचाप जाँच, IPHS ख़तरे के संकेतों के अनुसार ट्राइएज', 'रुग्ण नोंदणी, नाडी व रक्तदाब तपासणी, IPHS धोक्याच्या लक्षणांनुसार ट्राइएज'),
            who: say('Sub-Centre, PHC', 'उप-केंद्र, PHC', 'उपकेंद्र, PHC'),
        },
        {
            href: '/queue',
            name: say('OPD queue', 'ओपीडी कतार', 'ओपीडी रांग'),
            does: say('Token calling in order of priority; waiting room display', 'प्राथमिकता के अनुसार टोकन; प्रतीक्षालय डिस्प्ले', 'प्राधान्यानुसार टोकन; प्रतीक्षालय फलक'),
            who: 'PHC',
        },
        {
            href: '/referrals',
            name: say('Referrals', 'रेफरल', 'संदर्भ सेवा'),
            does: say(
                `Bed availability, acceptance and transport; emergencies pending over ${minutes} minutes are escalated to the DHO`,
                `बिस्तर उपलब्धता, स्वीकृति व परिवहन; ${minutes} मिनट से अधिक लंबित आपातकालीन मामले DHO को भेजे जाते हैं`,
                `खाटांची उपलब्धता, स्वीकृती व वाहतूक; ${minutes} मिनिटांहून अधिक प्रलंबित आपत्कालीन प्रकरणे DHO कडे जातात`
            ),
            who: say('All facilities', 'सभी केंद्र', 'सर्व संस्था'),
        },
        {
            href: '/followup',
            name: say('High-risk follow-up', 'उच्च जोखिम फॉलो-अप', 'अतिजोखीम पाठपुरावा'),
            does: say('Due list of high-risk pregnancies, underweight children, hypertension and diabetes', 'उच्च जोखिम गर्भावस्था, कम वज़न के बच्चे, उच्च रक्तचाप व मधुमेह की देय सूची', 'अतिजोखमीचे गरोदरपण, कमी वजनाची बालके, उच्च रक्तदाब व मधुमेह यांची देय यादी'),
            who: say('Sub-Centre, PHC', 'उप-केंद्र, PHC', 'उपकेंद्र, PHC'),
        },
        {
            href: '/diagnostics',
            name: say('Laboratory and medicine stock', 'प्रयोगशाला व दवा स्टॉक', 'प्रयोगशाळा व औषध साठा'),
            does: say('Sample tracking and results; low stock and expiry alerts', 'नमूना ट्रैकिंग व रिपोर्ट; कम स्टॉक व समाप्ति तिथि अलर्ट', 'नमुना मागोवा व अहवाल; कमी साठा व मुदत समाप्ती सूचना'),
            who: say('PHC, hospitals', 'PHC, अस्पताल', 'PHC, रुग्णालये'),
        },
        {
            href: '/dashboard',
            name: say('District command centre', 'जिला कमांड सेंटर', 'जिल्हा कमांड केंद्र'),
            does: say('Open referrals and bed position of the district', 'जिले के चालू रेफरल और बिस्तरों की स्थिति', 'जिल्ह्यातील सुरू संदर्भ व खाटांची स्थिती'),
            who: say('District Health Officer', 'जिला स्वास्थ्य अधिकारी', 'जिल्हा आरोग्य अधिकारी'),
        },
    ];

    return (
        <Section
            id="staff-services"
            title={say('Services for health staff', 'स्वास्थ्य कर्मियों के लिए सेवाएँ', 'आरोग्य कर्मचाऱ्यांसाठी सेवा')}
            aside={session
                ? <Link href={ROLE_HOME[session.role]} className="link">{say('My work', 'मेरा काम', 'माझे काम')}</Link>
                : <Link href="/staff/login" className="link">{say('Staff login', 'कर्मचारी लॉगिन', 'कर्मचारी लॉगिन')}</Link>}
        >
            <table className="table">
                <thead>
                    <tr>
                        <th scope="col" className="w-[4.5rem] whitespace-nowrap max-sm:hidden">{say('Sr. No.', 'क्र. सं.', 'अ. क्र.')}</th>
                        <th scope="col" className="max-sm:border-l-0 max-sm:pl-4 lg:w-[22%]">{say('Service', 'सेवा', 'सेवा')}</th>
                        <th scope="col" className="max-lg:hidden">{say('Functions', 'कार्य', 'कार्ये')}</th>
                        <th scope="col" className="w-48 max-md:hidden">{say('Used at', 'उपयोग स्थान', 'वापराचे ठिकाण')}</th>
                    </tr>
                </thead>
                <tbody>
                    {services.map((s, i) => (
                        <tr key={s.href}>
                            <td className="tnum max-sm:hidden">{i + 1}</td>
                            <td className="max-sm:border-l-0 max-sm:pl-4">
                                <Link href={s.href} className="link font-semibold">{s.name}</Link>
                                <p className="mt-0.5 lg:hidden">{s.does}</p>
                            </td>
                            <td className="max-lg:hidden">{s.does}</td>
                            <td className="max-md:hidden">{s.who}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </Section>
    );
}
