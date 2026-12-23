/**
 * Teleconsultation: what a specialist advised about a patient at a far-off
 * centre, and the referral that follows from it.
 *
 * The call itself is on eSanjeevani, the national telemedicine service. This
 * app holds no call, and says so. The evaluation build shows one worked
 * example with a made-up patient; the referral it raises is a real one within
 * the demonstration. A production build has no consultation record yet, so it
 * sends the worker to eSanjeevani and to Referrals.
 */

'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import Readings from '@/components/shared/Readings';
import Field from '@/components/ui/Field';
import { Facts, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { can } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { PRODUCTION } from '@/lib/config/mode';
import { SEED_TELECONSULT as CONSULT } from '@/lib/data/facilities';
import { shortName } from '@/lib/data/levels';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { centreLabel } from '@/lib/utils/facilityName';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { ReferralRecord } from '@/types/patient';

const ESANJEEVANI = 'https://esanjeevani.mohfw.gov.in';

export default function TeleconsultPage() {
    return PRODUCTION ? <CallOnly /> : <WorkedExample />;
}

function CallOnly() {
    const say = useSay();
    return (
        <Page>
            <PageHead title={say('Teleconsultation', 'टेलीकंसल्टेशन', 'टेलिकन्सल्टेशन')} />
            <Section title={say('eSanjeevani, national telemedicine service', 'ई-संजीवनी, राष्ट्रीय टेलीमेडिसिन सेवा', 'ई-संजीवनी, राष्ट्रीय टेलिमेडिसिन सेवा')}>
                <p className="max-w-text">{say(
                    'Consultations are held on eSanjeevani. Record the specialist’s advice in the patient’s referral.',
                    'परामर्श ई-संजीवनी पर होता है। विशेषज्ञ की सलाह मरीज़ के रेफरल में दर्ज करें।',
                    'सल्लामसलत ई-संजीवनीवर होते. तज्ज्ञांचा सल्ला रुग्णाच्या संदर्भात नोंदवा.'
                )}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                    <a href={ESANJEEVANI} target="_blank" rel="noreferrer" className="btn btn-primary">{say('Open eSanjeevani', 'ई-संजीवनी खोलें', 'ई-संजीवनी उघडा')}</a>
                    <Link href="/referrals" className="btn">{say('Referrals', 'रेफरल', 'संदर्भ सेवा')}</Link>
                </div>
            </Section>
        </Page>
    );
}

interface Medicine {
    name: string;
    dose: string;
    when: string;
}

function WorkedExample() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const createReferral = useReferralStore(s => s.create);
    const staff = useSession();
    // A specialist advises. The referral is raised by the centre the patient is
    // at, by someone who may raise referrals there.
    const facilities = useFacilities();
    const from = staff && can(staff.role, 'referral:create') ? facilityById(staff.facilityId, facilities) : undefined;
    const hospital = facilities.find(f => f.type === 'DH' && !f.retired);

    const [advice, setAdvice] = useState(CONSULT.consultationNotes ?? '');
    const [medicines, setMedicines] = useState<Medicine[]>(
        (CONSULT.prescriptionGenerated ?? []).map(m => ({ name: m.medicine, dose: m.dosage, when: [m.frequency, m.duration].filter(Boolean).join(', ') }))
    );
    const [draft, setDraft] = useState<Medicine>({ name: '', dose: '', when: '' });
    const [raised, setRaised] = useState<ReferralRecord | null>(null);
    const [busy, setBusy] = useState(false);

    // Only what was typed: the app never fills in a dose, a time or a duration.
    const add = (event: FormEvent) => {
        event.preventDefault();
        if (!draft.name.trim()) return;
        setMedicines(list => [...list, { name: draft.name.trim(), dose: draft.dose.trim(), when: draft.when.trim() }]);
        setDraft({ name: '', dose: '', when: '' });
    };

    const refer = async () => {
        if (!staff || !from || !hospital || busy) return;
        setBusy(true);
        const ordered = medicines.map(m => [m.name, m.dose, m.when].filter(Boolean).join(', ')).join('; ');
        const result = await createReferral(
            {
                patient: { id: CONSULT.patientId, name: CONSULT.patientName, age: CONSULT.patientAge, gender: CONSULT.patientGender },
                from: { id: from.id, name: from.name, type: from.type },
                to: { id: hospital.id, name: hospital.name, type: hospital.type },
                reason: `${CONSULT.reasonForConsult} Advised by ${CONSULT.specialistDoctorName} by teleconsultation.`,
                priority: 'EMERGENCY',
                transportMode: 'AMBULANCE_102',
                clinicalSummary: ordered ? `${advice.trim()} Medicines: ${ordered}.` : advice.trim(),
                vitals: CONSULT.currentVitals,
            },
            staff
        );
        setBusy(false);
        if (result.ok) setRaised(result.value);
        else toast.error(result.message);
    };

    const notGiven = <span className="text-ink-2">{say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')}</span>;

    return (
        <Page>
            <PageHead
                title={say('Teleconsultation', 'टेलीकंसल्टेशन', 'टेलिकन्सल्टेशन')}
                note={say('Sample case. Consultations are held on eSanjeevani.', 'नमूना प्रकरण। परामर्श ई-संजीवनी पर होता है।', 'नमुना प्रकरण. सल्लामसलत ई-संजीवनीवर होते.')}
            >
                <a href={ESANJEEVANI} target="_blank" rel="noreferrer" className="btn">{say('Open eSanjeevani', 'ई-संजीवनी खोलें', 'ई-संजीवनी उघडा')}</a>
            </PageHead>

            <div className="space-y-5">
                <Section title={say('Case summary', 'प्रकरण का सारांश', 'प्रकरणाचा सारांश')}>
                    <Facts
                        className="[--facts:10.5rem] max-sm:[--facts:7.5rem] md:grid md:grid-cols-2 md:[&>div:nth-last-child(2)]:border-b-0"
                        items={[
                            [say('Patient', 'मरीज़', 'रुग्ण'), `${CONSULT.patientName}, ${CONSULT.patientAge}`],
                            [say('Specialist', 'विशेषज्ञ', 'तज्ज्ञ'), `${CONSULT.specialistDoctorName}${hospital ? `, ${shortName(hospital, language)}` : ''}`],
                            [say('Requested by', 'अनुरोधकर्ता', 'विनंती करणारे'), `${CONSULT.initiatorName}, ${centreLabel(CONSULT.initiatingFacilityId, CONSULT.initiatingFacilityName, language)}`],
                            [say('Complaint', 'शिकायत', 'तक्रार'), say(
                                'Pregnant, 32 weeks. Severe headache, high blood pressure, urine protein 3+.',
                                'गर्भवती, 32 सप्ताह। तेज़ सिरदर्द, उच्च रक्तचाप, मूत्र में प्रोटीन 3+।',
                                'गरोदर, 32 आठवडे. तीव्र डोकेदुखी, उच्च रक्तदाब, लघवीत प्रथिने 3+.'
                            )],
                        ]}
                    />
                    <Readings vitals={CONSULT.currentVitals} />
                </Section>

                <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
                    <Section main title={say('Specialist advice', 'विशेषज्ञ की सलाह', 'तज्ज्ञांचा सल्ला')}>
                        <div className="space-y-5">
                            <Field label={say('Advice', 'सलाह', 'सल्ला')} htmlFor="consult-advice">
                                <textarea id="consult-advice" rows={4} value={advice} onChange={e => setAdvice(e.target.value)} className="input" />
                            </Field>

                            <div>
                                <h3 className="label">{say('Prescription', 'दवा पर्ची', 'औषध चिठ्ठी')}</h3>
                                <div className="table-scroll">
                                    <table className="table">
                                        <thead>
                                            <tr>
                                                <th scope="col">{say('Medicine', 'दवा', 'औषध')}</th>
                                                <th scope="col">{say('Dose', 'मात्रा', 'मात्रा')}</th>
                                                <th scope="col">{say('Frequency and duration', 'कितनी बार और कब तक', 'किती वेळा व किती दिवस')}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {medicines.map((m, i) => (
                                                <tr key={`${m.name}-${i}`}>
                                                    <th scope="row">{m.name}</th>
                                                    <td>{m.dose || notGiven}</td>
                                                    <td>{m.when || notGiven}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                {!raised && (
                                    <form onSubmit={add} className="mt-3 grid grid-cols-2 items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto]">
                                        <Field label={say('Medicine', 'दवा', 'औषध')} htmlFor="consult-medicine" className="max-sm:col-span-2">
                                            <input id="consult-medicine" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className="input" />
                                        </Field>
                                        <Field label={say('Dose', 'मात्रा', 'मात्रा')} htmlFor="consult-dose">
                                            <input id="consult-dose" value={draft.dose} onChange={e => setDraft({ ...draft, dose: e.target.value })} className="input" />
                                        </Field>
                                        <Field label={say('Frequency', 'कितनी बार', 'किती वेळा')} htmlFor="consult-when">
                                            <input id="consult-when" value={draft.when} onChange={e => setDraft({ ...draft, when: e.target.value })} className="input" />
                                        </Field>
                                        <button type="submit" disabled={!draft.name.trim()} className="btn max-sm:col-span-2">{say('Add', 'जोड़ें', 'जोडा')}</button>
                                    </form>
                                )}
                            </div>

                            {raised ? (
                                <Notice role="status">
                                    <p className="font-semibold">{say(`Emergency referral raised to ${hospital ? shortName(hospital, 'en') : ''}.`, `${hospital ? shortName(hospital, 'hi') : ''} को आपातकालीन रेफरल भेजा गया।`, `${hospital ? shortName(hospital, 'mr') : ''}कडे आपत्कालीन संदर्भ पाठवला.`)}</p>
                                    <p>{say('Advice and prescription attached. Acceptance by the hospital is pending.', 'सलाह और दवा पर्ची संलग्न। अस्पताल की स्वीकृति लंबित है।', 'सल्ला आणि औषध चिठ्ठी जोडली आहे. रुग्णालयाची स्वीकृती प्रलंबित आहे.')}</p>
                                    <Link href={`/referrals?id=${encodeURIComponent(raised.id)}`} className="link mt-1 inline-block">{say('View referral', 'रेफरल देखें', 'संदर्भ पाहा')}</Link>
                                </Notice>
                            ) : from ? (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                    <button type="button" onClick={() => void refer()} disabled={busy} className="btn btn-danger">
                                        {hospital && say(`Emergency referral to ${shortName(hospital, 'en')}`, `${shortName(hospital, 'hi')} को आपातकालीन रेफरल`, `${shortName(hospital, 'mr')}कडे आपत्कालीन संदर्भ`)}
                                    </button>
                                    <p className="text-sm text-ink-2">{say('Transport: 102 ambulance. Advice and prescription are attached.', 'परिवहन: 102 एम्बुलेंस। सलाह और दवा पर्ची संलग्न होगी।', 'वाहतूक: 102 रुग्णवाहिका. सल्ला आणि औषध चिठ्ठी जोडली जाईल.')}</p>
                                </div>
                            ) : (
                                <p className="text-sm text-ink-2">{say('The referral is raised by the patient’s facility.', 'रेफरल मरीज़ का केंद्र बनाता है।', 'संदर्भ रुग्णाची संस्था तयार करते.')}</p>
                            )}
                        </div>
                    </Section>

                    <Section side title={say('Correspondence', 'संवाद', 'संवाद')}>
                        <ul className="rows text-[0.9375rem]">
                            {[
                                {
                                    by: CONSULT.specialistDoctorName,
                                    text: say('Check fetal heart rate with the Doppler. Any blurred vision or upper abdominal pain?', 'डॉप्लर से शिशु की धड़कन जाँचें। धुँधला दिखना या पेट के ऊपरी हिस्से में दर्द?', 'डॉपलरने बाळाचे ठोके तपासा. अंधुक दिसणे किंवा पोटाच्या वरच्या भागात दुखणे आहे का?'),
                                },
                                {
                                    by: CONSULT.initiatorName,
                                    text: say('Fetal heart rate 142 per minute. Frontal headache and blurred vision for 2 hours.', 'शिशु की धड़कन 142 प्रति मिनट। 2 घंटे से माथे में दर्द और धुँधला दिखना।', 'बाळाचे ठोके मिनिटाला 142. 2 तासांपासून कपाळ दुखणे आणि अंधुक दिसणे.'),
                                },
                            ].map(message => (
                                <li key={message.by}>
                                    <p className="text-sm font-semibold text-brand">{message.by}</p>
                                    <p>{message.text}</p>
                                </li>
                            ))}
                        </ul>
                    </Section>
                </div>
            </div>
        </Page>
    );
}
