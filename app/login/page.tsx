/**
 * For patients: check an ABHA number.
 *
 * The check is real. The ABDM sandbox texts a code to the mobile number linked
 * to the ABHA number and checks it (lib/abha/client.ts, server/relay/abha.ts).
 * There is no SMS gateway for a plain mobile number, so that way in exists on
 * evaluation builds only and is labelled a demo; a production build offers ABHA
 * alone.
 *
 * What the page does with the number is stated beside the form. It asks for no
 * consent, because it stores nothing: a ticked box that is kept nowhere binds
 * nobody under the DPDP Act.
 */

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';
import { Tabs } from '@/components/ui/Choice';
import Field from '@/components/ui/Field';
import { Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { requestAbhaOtp, verifyAbhaOtp } from '@/lib/abha/client';
import { PRODUCTION } from '@/lib/config/mode';
import { useSay } from '@/lib/hooks/useSay';

/** The demo has no SMS gateway, so it says which code to type. */
const DEMO_CODE = '4821';

export default function LoginPage() {
    const router = useRouter();
    const say = useSay();
    const [method, setMethod] = useState<'ABHA' | 'PHONE'>('ABHA');

    const [phone, setPhone] = useState('');
    const [codeSent, setCodeSent] = useState(false);
    const [code, setCode] = useState('');

    const [abhaId, setAbhaId] = useState('');
    const [txn, setTxn] = useState<string | null>(null);
    const [abhaCode, setAbhaCode] = useState('');
    const [note, setNote] = useState<{ error: boolean; text: string } | null>(null);
    const [busy, setBusy] = useState(false);

    const sendAbhaCode = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setNote(null);
        const answer = await requestAbhaOtp(abhaId);
        setBusy(false);
        if (!answer.ok) {
            setNote({ error: true, text: answer.message });
            return;
        }
        setTxn(answer.value.txnId);
        setAbhaCode('');
        setNote({ error: false, text: answer.value.message });
    };

    const checkAbhaCode = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!txn) return;
        setBusy(true);
        setNote(null);
        const answer = await verifyAbhaOtp(txn, abhaCode);
        setBusy(false);
        if (!answer.ok) {
            setNote({ error: true, text: answer.message });
            return;
        }
        toast.success(say(
            `This ABHA number belongs to ${answer.value.name} (${answer.value.abhaNumber})`,
            `यह ABHA नंबर ${answer.value.name} (${answer.value.abhaNumber}) का है`,
            `हा ABHA क्रमांक ${answer.value.name} (${answer.value.abhaNumber}) यांचा आहे`
        ), { duration: 6000 });
        router.push('/');
    };

    const demoSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (!codeSent) {
            setCodeSent(true);
            return;
        }
        toast.success(say('Checked, as a demonstration only', 'जाँच हुई, केवल प्रदर्शन के लिए', 'तपासणी झाली, फक्त प्रात्यक्षिकासाठी'));
        router.push('/');
    };

    return (
        <Page>
            <PageHead
                title={say('ABHA number verification', 'ABHA नंबर सत्यापन', 'ABHA क्रमांक पडताळणी')}
                note={say('Ayushman Bharat Health Account, Ayushman Bharat Digital Mission (ABDM)', 'आयुष्मान भारत स्वास्थ्य खाता, आयुष्मान भारत डिजिटल मिशन (ABDM)', 'आयुष्मान भारत आरोग्य खाते, आयुष्मान भारत डिजिटल मिशन (ABDM)')}
            />

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-6">
                <Section main id="check" title={say('Verify by OTP', 'OTP से सत्यापन', 'OTP द्वारे पडताळणी')}>
                    {!PRODUCTION && (
                        <Tabs
                            className="mb-5"
                            label={say('Verify using', 'सत्यापन का माध्यम', 'पडताळणीचे माध्यम')}
                            value={method}
                            onChange={value => { setMethod(value); setCodeSent(false); }}
                            options={[
                                { value: 'ABHA', label: say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक') },
                                { value: 'PHONE', label: say('Mobile number (demo)', 'मोबाइल नंबर (डेमो)', 'मोबाइल क्रमांक (डेमो)') },
                            ]}
                        />
                    )}

                    <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-6">
                        {method === 'ABHA' || PRODUCTION ? (
                            <form onSubmit={txn ? checkAbhaCode : sendAbhaCode} className="min-w-0 max-w-[26rem] flex-1 basis-72 space-y-4">
                                <Field
                                    label={say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक')}
                                    hint={say('14 digits, e.g. 91-1234-5678-9012', '14 अंक, जैसे 91-1234-5678-9012', '14 अंक, उदा. 91-1234-5678-9012')}
                                    htmlFor="abha"
                                >
                                    <input
                                        id="abha"
                                        type="text"
                                        inputMode="numeric"
                                        value={abhaId}
                                        onChange={e => { setAbhaId(e.target.value.replace(/[^\d-]/g, '')); setTxn(null); }}
                                        maxLength={17}
                                        className="input tnum"
                                        required
                                    />
                                </Field>
                                {txn && (
                                    <Field label={say('OTP (6 digits)', 'OTP (6 अंक)', 'OTP (6 अंक)')} htmlFor="abha-otp">
                                        <input
                                            id="abha-otp"
                                            type="text"
                                            inputMode="numeric"
                                            autoComplete="one-time-code"
                                            maxLength={6}
                                            value={abhaCode}
                                            onChange={e => setAbhaCode(e.target.value.replace(/\D/g, ''))}
                                            className="input tnum max-w-[12rem]"
                                            required
                                        />
                                    </Field>
                                )}
                                {note && <Notice tone={note.error ? 'danger' : 'plain'} role={note.error ? 'alert' : 'status'}>{note.text}</Notice>}
                                <button type="submit" disabled={busy} className="btn btn-primary btn-lg">
                                    {busy
                                        ? say('Contacting ABDM', 'ABDM से संपर्क', 'ABDM शी संपर्क')
                                        : txn
                                            ? say('Verify', 'सत्यापित करें', 'पडताळणी करा')
                                            : say('Send OTP', 'OTP भेजें', 'OTP पाठवा')}
                                </button>
                                <p className="text-sm text-ink-2">
                                    {say('The OTP is sent to the mobile number linked to this ABHA.', 'OTP इस ABHA से जुड़े मोबाइल नंबर पर भेजा जाता है।', 'OTP या ABHA शी जोडलेल्या मोबाइल क्रमांकावर पाठवला जातो.')}
                                </p>
                            </form>
                        ) : (
                            <form onSubmit={demoSubmit} className="min-w-0 max-w-[26rem] flex-1 basis-72 space-y-4">
                                <Field label={say('Mobile number', 'मोबाइल नंबर', 'मोबाइल क्रमांक')} hint={say('10 digits, without +91', '10 अंक, +91 के बिना', '10 अंक, +91 शिवाय')} htmlFor="phone">
                                    <input id="phone" type="tel" pattern="\d{10}" maxLength={10} value={phone} onChange={e => setPhone(e.target.value.replace(/\D/g, ''))} className="input tnum" required />
                                </Field>
                                {codeSent && (
                                    <Field
                                        label={say('OTP (4 digits)', 'OTP (4 अंक)', 'OTP (4 अंक)')}
                                        hint={say(`Demonstration: enter ${DEMO_CODE}`, `प्रदर्शन: ${DEMO_CODE} लिखें`, `प्रात्यक्षिक: ${DEMO_CODE} लिहा`)}
                                        htmlFor="otp"
                                    >
                                        <input id="otp" type="text" inputMode="numeric" pattern={DEMO_CODE} maxLength={4} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} className="input tnum max-w-[12rem]" required />
                                    </Field>
                                )}
                                <button type="submit" className="btn btn-primary btn-lg">
                                    {codeSent ? say('Verify', 'सत्यापित करें', 'पडताळणी करा') : say('Send OTP', 'OTP भेजें', 'OTP पाठवा')}
                                </button>
                            </form>
                        )}
                        {(method === 'ABHA' || PRODUCTION) && <WhereOnTheCard />}
                    </div>
                </Section>

                <Section side id="use" title={say('Use of your information', 'आपकी जानकारी का उपयोग', 'तुमच्या माहितीचा वापर')}>
                    <ul className="rows text-sm">
                        {[
                            say(
                                'The number and OTP are verified by ABDM. They are not stored on this portal, and no account is created.',
                                'नंबर और OTP का सत्यापन ABDM करता है। ये इस पोर्टल पर नहीं रखे जाते, और कोई खाता नहीं बनता।',
                                'क्रमांक व OTP ची पडताळणी ABDM करते. ते या पोर्टलवर ठेवले जात नाहीत, आणि खाते तयार होत नाही.'
                            ),
                            say(
                                'Your health record is seen by the staff treating you, the hospital you are referred to, and the district health officers.',
                                'आपका स्वास्थ्य रिकॉर्ड आपका इलाज करने वाले कर्मचारी, रेफर किया गया अस्पताल और जिला स्वास्थ्य अधिकारी देखते हैं।',
                                'तुमची आरोग्य नोंद उपचार करणारे कर्मचारी, संदर्भित रुग्णालय आणि जिल्हा आरोग्य अधिकारी पाहतात.'
                            ),
                            say('This portal does not send SMS.', 'यह पोर्टल SMS नहीं भेजता।', 'हे पोर्टल SMS पाठवत नाही.'),
                        ].map(line => <li key={line}>{line}</li>)}
                    </ul>
                    <p className="mt-3 text-sm">
                        <Link href="/privacy" className="link">{say('Privacy policy', 'गोपनीयता नीति', 'गोपनीयता धोरण')}</Link>
                    </p>
                </Section>
            </div>
        </Page>
    );
}

/** Which of the things printed on an ABHA card is the number. */
function WhereOnTheCard() {
    const say = useSay();
    return (
        <figure className="w-[15rem] shrink-0 max-sm:hidden">
            <svg viewBox="0 0 240 150" className="block w-full text-brand" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
                <rect x="1" y="1" width="238" height="148" rx="6" fill="rgb(var(--c-page))" />
                <path d="M1 27h238" />
                <rect x="14" y="40" width="42" height="50" />
                <circle cx="35" cy="58" r="8" />
                <path d="M21 90c0-11 6-17 14-17s14 6 14 17M70 46h84M70 58h58M70 70h70" />
                <path d="M184 40h16v16h-16zM210 40h16v16h-16zM184 66h16v16h-16zM210 66h5v5h-5zM221 71h5v11h-5zM210 77h5v5h-5z" />
                <rect x="12" y="104" width="216" height="32" fill="rgb(var(--c-yellow-tint))" stroke="rgb(var(--c-saffron))" strokeWidth="2.5" />
                <text x="120" y="126" textAnchor="middle" fill="currentColor" stroke="none" fontSize="17" fontWeight="700" letterSpacing="0.5">91-1234-5678-9012</text>
            </svg>
            <figcaption className="mt-2 text-sm text-ink-2">{say('14-digit number on the ABHA card', 'ABHA कार्ड पर 14 अंकों का नंबर', 'ABHA कार्डवरील 14 अंकी क्रमांक')}</figcaption>
        </figure>
    );
}
