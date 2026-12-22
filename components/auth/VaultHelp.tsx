/**
 * Shown on the lock screen (SessionLock.tsx) when the PIN was right but opened
 * nothing. Two other ways in: the relay's recovery copy (with signal and a
 * token), or a colleague who has opened the records on this device. Once in,
 * this user gets a copy of their own, where the device may keep one. A PIN
 * that changed adds a third, the previous PIN. When nobody here can open the
 * records and nothing is waiting to upload, the device can be started over.
 */

'use client';

import type { ReactNode } from 'react';
import type { StartOverRefusal } from '@/lib/db';
import { useSay, type Say } from '@/lib/hooks/useSay';
import type { VaultHelpReason } from '@/lib/security/vault';

/** May this user start the device over (lib/db.ts startOverCheck)? */
export type StartOverState = { state: 'allowed' } | { state: 'refused'; refusal: StartOverRefusal } | { state: 'unchecked' };

/** Why starting over is refused, and what to do instead. */
function refusalText(refusal: StartOverRefusal, owner: string, say: Say): string {
    switch (refusal.kind) {
        case 'waiting':
            return [
                refusal.waiting > 0 && say(
                    `Records on this device not yet sent to the district service: ${refusal.waiting}.`,
                    `इस डिवाइस के रिकॉर्ड, जो जिला सेवा को अभी नहीं भेजे गए: ${refusal.waiting}।`,
                    `या उपकरणावरील, जिल्हा सेवेला अजून न पाठवलेल्या नोंदी: ${refusal.waiting}.`
                ),
                refusal.labOrders > 0 && say(
                    `Laboratory orders on this device only: ${refusal.labOrders}.`,
                    `केवल इस डिवाइस पर लैब जाँच के आदेश: ${refusal.labOrders}।`,
                    `फक्त या उपकरणावरील लॅब तपासणीचे आदेश: ${refusal.labOrders}.`
                ),
                say(
                    `A staff member of ${owner} has to open the records on this device with a network connection, so that they are sent. The device can be reset after that.`,
                    `${owner} के किसी कर्मचारी को नेटवर्क रहते इस डिवाइस पर रिकॉर्ड खोलने होंगे, ताकि वे भेजे जा सकें। इसके बाद डिवाइस रीसेट किया जा सकता है।`,
                    `${owner}च्या कर्मचाऱ्याने नेटवर्क असताना या उपकरणावर नोंदी उघडणे आवश्यक आहे, म्हणजे त्या पाठवल्या जातील. त्यानंतर उपकरण रीसेट करता येईल.`
                ),
            ].filter(Boolean).join(' ');
        case 'other-facility':
            return say(
                `This device belongs to ${owner}. Only a district officer can reset it for another facility.`,
                `यह डिवाइस ${owner} का है। दूसरे केंद्र के लिए इसे केवल जिला अधिकारी रीसेट कर सकते हैं।`,
                `हे उपकरण ${owner}चे आहे. दुसऱ्या संस्थेसाठी ते फक्त जिल्हा अधिकारी रीसेट करू शकतात.`
            );
        case 'colleague': {
            const names = refusal.names.join(', ');
            return say(
                `Staff who can open the records on this device: ${names}. Use “Open with a colleague’s PIN” above.`,
                `इस डिवाइस के रिकॉर्ड खोल सकने वाले कर्मचारी: ${names}। ऊपर “सहकर्मी के पिन से खोलें” का उपयोग करें।`,
                `या उपकरणावरील नोंदी उघडू शकणारे कर्मचारी: ${names}. वरील “सहकाऱ्याच्या पिनने उघडा” वापरा.`
            );
        }
        case 'open-elsewhere':
            return say(
                'Records are open in another tab of this app. Close that tab or sign out there, and try again.',
                'रिकॉर्ड इस ऐप के दूसरे टैब में खुले हैं। वह टैब बंद करें या वहाँ साइन आउट करें, और फिर कोशिश करें।',
                'नोंदी या ॲपच्या दुसऱ्या टॅबमध्ये उघड्या आहेत. तो टॅब बंद करा किंवा तेथे साइन आउट करा, आणि पुन्हा प्रयत्न करा.'
            );
    }
}

function Pin({ id, label, value, onChange, busy }: { id: string; label: string; value: string; onChange: (v: string) => void; busy: boolean }) {
    return (
        <>
            <label htmlFor={id} className="label mt-3">{label}</label>
            <input
                id={id}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={value}
                readOnly={busy}
                onChange={e => onChange(e.target.value.replace(/\D/g, ''))}
                className="input tracking-[0.3em]"
            />
        </>
    );
}

function Way({ id, title, children }: { id: string; title: string; children: ReactNode }) {
    return (
        <section aria-labelledby={id} className="border-t border-brand-line pt-4 text-sm">
            <h3 id={id} className="text-base text-brand">{title}</h3>
            {children}
        </section>
    );
}

export default function VaultHelp(props: {
    reason: VaultHelpReason;
    hasToken: boolean;
    busy: boolean;
    error: string | null;
    onRelay: () => void;
    colleagueId: string;
    colleaguePin: string;
    setColleagueId: (v: string) => void;
    setColleaguePin: (v: string) => void;
    previousPin: string;
    setPreviousPin: (v: string) => void;
    onPreviousPin: () => void;
    /** Whose records these are: "your centre", a centre's name, or the district office. */
    ownerName: string;
    /** Whether this user may start the device over; null while it is being checked. */
    startOver: StartOverState | null;
    freshPin: string;
    setFreshPin: (v: string) => void;
    onStartOver: () => void;
    onSignOut: () => void;
    signOutLabel: string;
}) {
    const say = useSay();
    const { busy, startOver } = props;

    const setUpForMe = (
        <>
            <Pin
                id="vault-fresh-pin"
                label={say('Your PIN', 'आपका पिन', 'तुमचा पिन')}
                value={props.freshPin}
                onChange={props.setFreshPin}
                busy={busy}
            />
            <button type="button" onClick={props.onStartOver} disabled={busy || props.freshPin.length < 4} className="btn mt-3 w-full !text-red">
                {say('Reset this device', 'यह डिवाइस रीसेट करें', 'हे उपकरण रीसेट करा')}
            </button>
        </>
    );
    const ending = (
        <>
            {props.error && <p role="alert" className="text-sm font-medium text-red">{props.error}</p>}
            <button type="button" onClick={props.onSignOut} className="btn-text min-h-[2.75rem]">{props.signOutLabel}</button>
        </>
    );

    // A production build, on a device the evaluation build used: nothing on it
    // is real and nothing opens it; starting over is the only way on.
    if (props.reason === 'demonstration') {
        return (
            <div className="mt-4 space-y-4">
                <Way id="vault-demonstration" title={say('Device used with the evaluation version', 'मूल्यांकन संस्करण में उपयोग किया गया डिवाइस', 'मूल्यमापन आवृत्तीसह वापरलेले उपकरण')}>
                    <p className="mt-1 text-ink-2">
                        {say(
                            'The device holds demonstration records, which cannot be opened here. Resetting removes them and sets the device up for you. A network connection is required. Recorded in the audit trail.',
                            'इस डिवाइस पर प्रदर्शन रिकॉर्ड हैं, जो यहाँ नहीं खुलते। रीसेट करने पर वे हट जाते हैं और डिवाइस आपके लिए तैयार होता है। नेटवर्क आवश्यक है। ऑडिट ट्रेल में दर्ज होता है।',
                            'या उपकरणावर प्रात्यक्षिक नोंदी आहेत, त्या येथे उघडत नाहीत. रीसेट केल्यावर त्या काढल्या जातात आणि उपकरण तुमच्यासाठी तयार होते. नेटवर्क आवश्यक आहे. ऑडिट ट्रेलमध्ये नोंद होते.'
                        )}
                    </p>
                    {setUpForMe}
                </Way>
                {ending}
            </div>
        );
    }

    return (
        <div className="mt-4 space-y-4">
            <p className="text-sm">
                {props.reason === 'pin-changed'
                    ? say(
                        'Your PIN was changed after you last used this device.',
                        'इस डिवाइस के आपके पिछले उपयोग के बाद आपका पिन बदला गया है।',
                        'या उपकरणाच्या तुमच्या मागील वापरानंतर तुमचा पिन बदलला आहे.'
                    )
                    : say(
                        'Your staff ID has not been used on this device before.',
                        'आपकी स्टाफ़ आईडी का इस डिवाइस पर पहले उपयोग नहीं हुआ है।',
                        'तुमचा स्टाफ आयडी या उपकरणावर यापूर्वी वापरलेला नाही.'
                    )}{' '}
                {say('Open the records once by one of the methods below. Your PIN can be used after that.', 'नीचे दिए किसी एक तरीक़े से रिकॉर्ड एक बार खोलें। इसके बाद आपका पिन काम करेगा।', 'खालीलपैकी एका पद्धतीने नोंदी एकदा उघडा. त्यानंतर तुमचा पिन वापरता येईल.')}
            </p>

            <Way id="vault-relay" title={say('Recovery key (network required)', 'रिकवरी कुंजी (नेटवर्क आवश्यक)', 'रिकव्हरी किल्ली (नेटवर्क आवश्यक)')}>
                <p className="mt-1 text-ink-2">
                    {props.hasToken
                        ? say(
                            'Held by the district relay for the staff of this facility. Each request is recorded.',
                            'इस केंद्र के कर्मचारियों के लिए जिला रिले में सुरक्षित। प्रत्येक अनुरोध दर्ज होता है।',
                            'या संस्थेच्या कर्मचाऱ्यांसाठी जिल्हा रिलेमध्ये सुरक्षित. प्रत्येक विनंतीची नोंद होते.'
                        )
                        : say(
                            'Sign out, and sign in again with a network connection.',
                            'साइन आउट करें, और नेटवर्क रहते फिर साइन इन करें।',
                            'साइन आउट करा, आणि नेटवर्क असताना पुन्हा साइन इन करा.'
                        )}
                </p>
                {props.hasToken && (
                    <button type="button" onClick={props.onRelay} disabled={busy} className="btn btn-primary mt-3 w-full">
                        {busy ? say('Requesting', 'अनुरोध भेजा जा रहा है', 'विनंती पाठवत आहे') : say('Open with the recovery key', 'रिकवरी कुंजी से खोलें', 'रिकव्हरी किल्लीने उघडा')}
                    </button>
                )}
            </Way>

            <Way id="vault-colleague" title={say('Colleague who has used this device', 'इस डिवाइस का उपयोग कर चुके सहकर्मी', 'हे उपकरण वापरलेले सहकारी')}>
                <p className="mt-1 text-ink-2">{say('To be entered by the colleague. Recorded in the audit trail.', 'सहकर्मी स्वयं भरें। ऑडिट ट्रेल में दर्ज होता है।', 'सहकाऱ्याने स्वतः भरावे. ऑडिट ट्रेलमध्ये नोंद होते.')}</p>
                <label htmlFor="vault-colleague-id" className="label mt-3">{say('Colleague’s staff ID', 'सहकर्मी की स्टाफ़ आईडी', 'सहकाऱ्याचा स्टाफ आयडी')}</label>
                <input id="vault-colleague-id" autoComplete="off" autoCapitalize="characters" value={props.colleagueId} onChange={e => props.setColleagueId(e.target.value)} className="input" />
                <Pin id="vault-colleague-pin" label={say('Colleague’s PIN', 'सहकर्मी का पिन', 'सहकाऱ्याचा पिन')} value={props.colleaguePin} onChange={props.setColleaguePin} busy={busy} />
                <button type="submit" disabled={busy || props.colleaguePin.length < 4 || !props.colleagueId.trim()} className="btn mt-3 w-full">
                    {say('Open with a colleague’s PIN', 'सहकर्मी के पिन से खोलें', 'सहकाऱ्याच्या पिनने उघडा')}
                </button>
            </Way>

            {props.reason === 'pin-changed' && (
                <Way id="vault-previous" title={say('Previous PIN', 'पिछला पिन', 'आधीचा पिन')}>
                    <p className="mt-1 text-ink-2">{say('PIN last used by you on this device.', 'इस डिवाइस पर आपका पिछली बार उपयोग किया गया पिन।', 'या उपकरणावर तुम्ही शेवटचा वापरलेला पिन.')}</p>
                    <Pin id="vault-previous-pin" label={say('Previous PIN', 'पिछला पिन', 'आधीचा पिन')} value={props.previousPin} onChange={props.setPreviousPin} busy={busy} />
                    <button type="button" onClick={props.onPreviousPin} disabled={busy || props.previousPin.length < 4} className="btn mt-3 w-full">
                        {say('Open with the previous PIN', 'पिछले पिन से खोलें', 'आधीच्या पिनने उघडा')}
                    </button>
                </Way>
            )}

            <details className="border-t border-brand-line pt-4 text-sm">
                <summary className="cursor-pointer font-semibold text-brand">{say('If none of these is possible', 'यदि इनमें से कोई संभव न हो', 'यांपैकी काहीही शक्य नसल्यास')}</summary>
                <p className="mt-2 text-ink-2">
                    {startOver === null
                        ? say('Checking the records on this device.', 'इस डिवाइस के रिकॉर्ड की जाँच जारी है।', 'या उपकरणावरील नोंदींची तपासणी सुरू आहे.')
                        : startOver.state === 'unchecked'
                          ? say('The device cannot be reset. Its storage could not be checked.', 'डिवाइस रीसेट नहीं किया जा सकता। इसके स्टोरेज की जाँच नहीं हो सकी।', 'उपकरण रीसेट करता येत नाही. त्याची साठवण तपासता आली नाही.')
                          : startOver.state === 'refused'
                            ? refusalText(startOver.refusal, props.ownerName, say)
                            : say(
                                `All records on this device have reached the district service. Resetting removes the records of ${props.ownerName} from this device and sets it up for you. The records of your facility can then be restored. Recorded in the audit trail.`,
                                `इस डिवाइस के सभी रिकॉर्ड जिला सेवा तक पहुँच चुके हैं। रीसेट करने पर ${props.ownerName} के रिकॉर्ड इस डिवाइस से हटते हैं और यह आपके लिए तैयार होता है। इसके बाद आपके केंद्र के रिकॉर्ड वापस लाए जा सकते हैं। ऑडिट ट्रेल में दर्ज होता है।`,
                                `या उपकरणावरील सर्व नोंदी जिल्हा सेवेपर्यंत पोहोचल्या आहेत. रीसेट केल्यावर ${props.ownerName}च्या नोंदी या उपकरणावरून काढल्या जातात आणि ते तुमच्यासाठी तयार होते. त्यानंतर तुमच्या संस्थेच्या नोंदी परत आणता येतात. ऑडिट ट्रेलमध्ये नोंद होते.`
                            )}
                </p>
                {startOver?.state === 'allowed' && setUpForMe}
            </details>
            {ending}
        </div>
    );
}
