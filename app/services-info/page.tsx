/**
 * What a health centre offers, on which days, and what is free there. People
 * who do not know this go without care, or pay for what they need not.
 *
 * Services, days and entitlements are reference data and work with no network.
 * Medicine availability is read from the stock records on this device, never
 * from the demonstration data the app ships with, which would tell people a
 * medicine is in stock whatever the centre holds. With no stock reported, the
 * page says so.
 */

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import ClinicDays from '@/components/public/ClinicDays';
import { Facts, Page, PageHead, Section } from '@/components/ui/Page';
import { useSession } from '@/lib/auth/session';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { LEVELS, placeOf } from '@/lib/data/levels';
import { freeEssentialMedicinesAt, getEntitlements } from '@/lib/data/patientServices';
import { serviceName } from '@/lib/data/serviceNames';
import { useSay } from '@/lib/hooks/useSay';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';

export default function ServicesInfoPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const { facilities: stored, medicines, loadAll } = useFacilityStore();
    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const network = stored.length > 0 ? stored : FACILITY_NETWORK;
    const [facilityId, setFacilityId] = useState(FACILITY_NETWORK.find(f => f.type === 'PHC')?.id ?? '');
    const facility = network.find(f => f.id === facilityId) ?? network[0];

    const { lines } = getEntitlements(facility.type);
    const stock = freeEssentialMedicinesAt(facility.id, medicines);

    // For people who read little. Does nothing where the device has no speech.
    const readAloud = () => {
        if (!('speechSynthesis' in window)) return;
        window.speechSynthesis.cancel();
        const speech = new SpeechSynthesisUtterance(lines.map(l => `${l.what[language]}. ${l[language]}`).join(' '));
        speech.lang = language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN';
        window.speechSynthesis.speak(speech);
    };

    return (
        <Page>
            <PageHead
                title={say('Services and entitlements', 'सेवाएँ व अधिकार', 'सेवा व हक्क')}
                note={say('Government health facilities under the National Health Mission', 'राष्ट्रीय स्वास्थ्य मिशन के अंतर्गत सरकारी स्वास्थ्य केंद्र', 'राष्ट्रीय आरोग्य अभियानांतर्गत शासकीय आरोग्य संस्था')}
            />

            <div className="filters mb-5">
                <label htmlFor="services-facility" className="label">{say('Health facility', 'स्वास्थ्य केंद्र', 'आरोग्य संस्था')}</label>
                <select id="services-facility" value={facility.id} onChange={e => setFacilityId(e.target.value)} className="input max-w-[28rem]">
                    {LEVELS.map(level => {
                        const here = network.filter(f => f.type === level.type);
                        return here.length > 0 && (
                            <optgroup key={level.type} label={level.plural[language]}>
                                {here.map(f => <option key={f.id} value={f.id}>{level.name[language]}, {placeOf(f, language)}</option>)}
                            </optgroup>
                        );
                    })}
                </select>
            </div>

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-6">
                <div className="min-w-0 space-y-5 lg:space-y-6">
                    <Section
                        main
                        id="free"
                        title={say('Services free of charge', 'नि:शुल्क सेवाएँ', 'मोफत सेवा')}
                        aside={<button type="button" onClick={readAloud} className="btn-text">{say('Read aloud', 'पढ़कर सुनाएँ', 'वाचून दाखवा')}</button>}
                    >
                        <Facts className="[--facts:9rem] sm:[--facts:13rem]" items={lines.map(line => [line.what[language], line[language]] as const)} />
                        <p className="mt-3 text-sm text-ink-2">
                            {say('Eligibility is confirmed at the facility. If payment is demanded:', 'पात्रता की पुष्टि केंद्र पर होती है। पैसे माँगे जाने पर:', 'पात्रतेची खात्री संस्थेत केली जाते. पैसे मागितल्यास:')}{' '}
                            <Link href="/feedback" className="link">{say('Grievance redressal', 'शिकायत निवारण', 'तक्रार निवारण')}</Link>
                        </p>
                    </Section>

                    <Section id="offered" title={say('Services available', 'उपलब्ध सेवाएँ', 'उपलब्ध सेवा')} aside={<Link href={`/facilities?id=${encodeURIComponent(facility.id)}`} className="link">{say('Address, timings and beds', 'पता, समय व बिस्तर', 'पत्ता, वेळ व खाटा')}</Link>}>
                        <ul className="flush grid grid-cols-1 gap-px bg-line sm:grid-cols-2">
                            {facility.services.map(s => <li key={s} className="bg-page px-4 py-2 last:odd:col-span-full">{serviceName(s, language)}</li>)}
                        </ul>
                    </Section>
                </div>

                <div className="space-y-5 lg:space-y-6">
                    <Section side id="days" title={say('Clinic days', 'क्लिनिक के दिन', 'तपासणीचे दिवस')}>
                        <ClinicDays level={facility.type} />
                        <p className="mt-3 text-sm text-ink-2">
                            {say('Usual schedule. Confirm with the facility.', 'सामान्य समय-सारणी। केंद्र से पुष्टि करें।', 'नेहमीचे वेळापत्रक. संस्थेकडून खात्री करा.')}
                        </p>
                    </Section>

                    <Section side id="medicines" title={say('Medicine availability', 'दवा उपलब्धता', 'औषध उपलब्धता')}>
                        {stock.total === 0 ? (
                            <p className="text-sm">
                                {say('Stock not reported by this facility.', 'इस केंद्र ने स्टॉक की सूचना नहीं दी है।', 'या संस्थेने साठा कळवलेला नाही.')}
                            </p>
                        ) : (
                            <>
                                <p className="text-sm">
                                    {say(
                                        `Essential medicines in stock: ${stock.inStock} of ${stock.total}`,
                                        `स्टॉक में आवश्यक दवाएँ: ${stock.total} में से ${stock.inStock}`,
                                        `साठ्यातील अत्यावश्यक औषधे: ${stock.total} पैकी ${stock.inStock}`
                                    )}
                                </p>
                                <ul className="mt-2 list-disc space-y-0.5 pl-4 text-sm marker:text-brand">
                                    {stock.names.map(name => <li key={name}>{name}</li>)}
                                </ul>
                            </>
                        )}
                    </Section>
                </div>
            </div>
        </Page>
    );
}
