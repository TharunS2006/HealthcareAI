/**
 * What the worker sees after triage, in place of the form: the token, the
 * priority, what to do, why, and where the clinician records their own triage
 * beside the app's (the pilot's reference standard, lib/pilot/triageReview.ts).
 *
 * The form is gone on purpose. Left on screen, a second press of its button
 * would register the same person twice.
 */

'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { NotSentNotice, SlipButton } from '@/components/referrals/ReferralSlip';
import QRWristband from '@/components/shared/QRWristband';
import Dialog from '@/components/ui/Dialog';
import Icon from '@/components/ui/Icon';
import { Facts, Notice, Section } from '@/components/ui/Page';
import { levelWord } from '@/components/ui/Tag';
import { downloadFHIRRecord } from '@/lib/fhir';
import { useSay } from '@/lib/hooks/useSay';
import type { TriageReview } from '@/lib/pilot/triageReview';
import type { TriageResult } from '@/lib/triage/model';
import { triageAction, triageReasons } from '@/lib/triage/words';
import { centreLabel } from '@/lib/utils/facilityName';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { Facility } from '@/types/facility';
import type { Patient, ReferralRecord, TriageStatus } from '@/types/patient';

const BAND: Record<TriageStatus, string> = {
    RED: 'bg-red text-on-red',
    YELLOW: 'bg-yellow text-on-yellow',
    GREEN: 'bg-green text-on-green',
};

export default function TriageSlip({ result, token, patient, facility, referral: raised, review, onReview, onNext }: {
    result: TriageResult;
    token: string;
    patient: Patient;
    facility: Facility | undefined;
    /** The emergency referral raised with a RED result, if one was. */
    referral: ReferralRecord | null;
    review: TriageReview | null;
    onReview: (level: TriageStatus) => Promise<void>;
    onNext: () => void;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [wristband, setWristband] = useState(false);
    const [saving, setSaving] = useState(false);
    // Where focus goes once the review's buttons are replaced by its result.
    const reviewStatus = useRef<HTMLParagraphElement>(null);

    const urgency: Record<TriageStatus, string> = {
        RED: say('See now', 'तुरंत देखें', 'लगेच तपासा'),
        YELLOW: say('See soon', 'जल्दी देखें', 'लवकर तपासा'),
        GREEN: say('Can wait', 'रुक सकते हैं', 'थांबू शकतात'),
    };
    // As it stands now: raised a moment ago, it is not sent until the network says so.
    const referral = useReferralStore(s => s.referrals.find(r => r.id === raised?.id)) ?? raised;
    const sentTo = referral ? centreLabel(referral.toFacilityId, referral.toFacilityName, language) : '';
    const place = result.status === 'RED'
        ? say('Emergency stabilisation', 'आपातकालीन कक्ष', 'आपत्कालीन कक्ष')
        : facility?.type === 'SC'
          ? say('Sub-Centre nurse (ANM or CHO)', 'उप-केंद्र नर्स (ANM या CHO)', 'उपकेंद्र परिचारिका (ANM किंवा CHO)')
          : say('Medical Officer, OPD', 'चिकित्सा अधिकारी, ओपीडी', 'वैद्यकीय अधिकारी, ओपीडी');
    const sex = patient.gender === 'F' ? say('female', 'महिला', 'स्त्री') : patient.gender === 'M' ? say('male', 'पुरुष', 'पुरुष') : say('other', 'अन्य', 'इतर');

    const ambulance = referral && (
        <>
            {referral.transportMode === 'AMBULANCE_102'
                ? <a href="tel:102" className="link">{say('Ambulance: call 102', 'एम्बुलेंस: 102 पर कॉल करें', 'रुग्णवाहिका: 102 वर कॉल करा')}</a>
                : <a href="tel:108" className="link">{say('Ambulance: call 108', 'एम्बुलेंस: 108 पर कॉल करें', 'रुग्णवाहिका: 108 वर कॉल करा')}</a>}
            {' | '}
            <Link href={`/referrals?id=${encodeURIComponent(referral.id)}`} className="link">{say('View referral', 'रेफरल देखें', 'संदर्भ पहा')}</Link>
        </>
    );

    const check = result.modelCheck;
    const secondOpinion = !check.ran
        ? check.reason === 'NOT_FOR_CHILDREN'
            ? say('On-device model: not used for patients under 18.', 'डिवाइस मॉडल: 18 वर्ष से कम आयु के मरीज़ों के लिए लागू नहीं।', 'उपकरणावरील मॉडेल: 18 वर्षांखालील रुग्णांसाठी लागू नाही.')
            : check.reason === 'INCOMPLETE_VITALS'
              ? say('On-device model: not used, because a vital sign could not be measured.', 'डिवाइस मॉडल: एक माप नहीं लिया जा सका, इसलिए उपयोग नहीं हुआ।', 'उपकरणावरील मॉडेल: एक मोजमाप घेता आले नाही, म्हणून वापरले नाही.')
              : say('On-device model: not available on this device.', 'डिवाइस मॉडल: इस डिवाइस पर उपलब्ध नहीं।', 'उपकरणावरील मॉडेल: या उपकरणावर उपलब्ध नाही.')
        : check.agreement === 'AGREES'
          ? say('On-device model: same level.', 'डिवाइस मॉडल: यही स्तर।', 'उपकरणावरील मॉडेल: हाच स्तर.')
          : check.agreement === 'HIGHER'
            ? say(
                'On-device model: more urgent. Review by the Medical Officer advised. The level has not been changed.',
                'डिवाइस मॉडल: अधिक गंभीर। चिकित्सा अधिकारी दोबारा जाँच करें। स्तर नहीं बदला गया है।',
                'उपकरणावरील मॉडेल: अधिक गंभीर. वैद्यकीय अधिकाऱ्यांनी पुन्हा तपासावे. स्तर बदललेला नाही.'
            )
            : say('On-device model: less urgent. The rules prevail.', 'डिवाइस मॉडल: कम गंभीर। नियम मान्य होंगे।', 'उपकरणावरील मॉडेल: कमी गंभीर. नियम ग्राह्य धरले जातात.');

    const record = async (level: TriageStatus) => {
        setSaving(true);
        await onReview(level);
        setSaving(false);
        requestAnimationFrame(() => reviewStatus.current?.focus());
    };

    return (
        <div className="min-w-0 space-y-5">
            <div className="border border-brand-line bg-page">
                <div className={`flex flex-wrap items-end justify-between gap-x-8 gap-y-2 px-4 py-4 sm:px-5 ${BAND[result.status]}`}>
                    <div>
                        <p className="text-sm">{say('Token', 'टोकन', 'टोकन')}</p>
                        <p className="tnum text-4xl font-bold">{token}</p>
                    </div>
                    <div className="text-right">
                        <p className="text-2xl font-bold">{urgency[result.status]}</p>
                        <p className="text-sm">{levelWord(result.status, say)}</p>
                    </div>
                </div>
                <Facts
                    className="[--facts:7rem]"
                    items={[
                        [say('Patient', 'मरीज़', 'रुग्ण'), `${patient.name}, ${patient.age}, ${sex}, ${patient.village}`],
                        ['ABHA', patient.abhaId || say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')],
                        [say('Room', 'कक्ष', 'कक्ष'), <strong key="place">{place}</strong>],
                    ]}
                />
            </div>

            {referral && (referral.status === 'CREATED' ? (
                <NotSentNotice referral={referral}><p className="mt-3">{ambulance}</p></NotSentNotice>
            ) : (
                <Notice tone="danger" role="status">
                    <p>
                        <strong className="font-semibold">
                            {say(`Emergency referral sent to ${sentTo}.`, `${sentTo} को आपातकालीन रेफरल भेज दिया गया है।`, `${sentTo}कडे आपत्कालीन संदर्भ पाठवला आहे.`)}
                        </strong>{' '}
                        {ambulance}
                    </p>
                    <div className="mt-3"><SlipButton referral={referral} /></div>
                </Notice>
            ))}

            <Section title={say('Action required', 'आवश्यक कार्रवाई', 'आवश्यक कृती')}>
                <p className="max-w-text">{triageAction(result.status, result.flagsDetected, language)}</p>
                <h3 className="mb-1 mt-4 text-brand">{say('Findings', 'निष्कर्ष', 'निष्कर्ष')}</h3>
                <ul className="list-disc space-y-1 pl-5">
                    {triageReasons(patient.vitals, result.flagsDetected, language).map(reason => <li key={reason}>{reason}</li>)}
                </ul>
                <p className="mt-4 max-w-text border-t border-line pt-3 text-sm text-ink-2">
                    {say('Basis: IPHS danger-sign rules.', 'आधार: IPHS ख़तरे के संकेत नियम।', 'आधार: IPHS धोक्याच्या लक्षणांचे नियम.')}{' '}
                    <span className={check.ran && check.agreement === 'HIGHER' ? 'font-semibold text-ink' : ''}>{secondOpinion}</span>{' '}
                    {say(
                        'Decision support only, not a diagnosis. The clinician decides.',
                        'केवल निर्णय में सहायता, निदान नहीं। निर्णय चिकित्सक का है।',
                        'केवळ निर्णयासाठी साहाय्य, निदान नाही. निर्णय वैद्यकीय अधिकाऱ्यांचा आहे.'
                    )}
                </p>
            </Section>

            <Section side id="your-triage" title={say('Your triage', 'आपका ट्राइएज', 'तुमचे ट्राइएज')}>
                {/* Always present, so the result is announced when it appears. */}
                <p ref={reviewStatus} tabIndex={-1} role="status" className="outline-none">
                    {review && say(
                        `Recorded. Your triage: ${levelWord(review.clinician, say)}. App: ${levelWord(review.tool, say)}.`,
                        `दर्ज हुआ। आपका ट्राइएज: ${levelWord(review.clinician, say)}। ऐप: ${levelWord(review.tool, say)}।`,
                        `नोंदवले. तुमचे ट्राइएज: ${levelWord(review.clinician, say)}. ॲप: ${levelWord(review.tool, say)}.`
                    )}
                </p>
                {!review && (
                    <>
                        <p className="max-w-text text-sm">
                            {say(
                                'To be filled after examination. A more urgent level moves the patient up the queue; a less urgent level is only recorded.',
                                'जाँच के बाद भरें। अधिक गंभीर स्तर पर मरीज़ कतार में आगे आता है; कम गंभीर स्तर केवल दर्ज होता है।',
                                'तपासणीनंतर भरा. अधिक गंभीर स्तर दिल्यास रुग्ण रांगेत पुढे जातो; कमी गंभीर स्तराची फक्त नोंद होते.'
                            )}
                        </p>
                        <div className="mt-3 grid grid-cols-3 gap-2 sm:flex" role="group" aria-labelledby="your-triage">
                            {(['RED', 'YELLOW', 'GREEN'] as const).map(level => (
                                <button key={level} type="button" disabled={saving} onClick={() => void record(level)} className="btn !justify-start !text-ink sm:min-w-[7.5rem]">
                                    <span aria-hidden="true" className={`h-4 w-4 ${BAND[level]}`} />
                                    {levelWord(level, say)}
                                </button>
                            ))}
                        </div>
                    </>
                )}
            </Section>

            <div className="flex flex-wrap gap-2">
                <button type="button" onClick={onNext} className="btn btn-primary">{say('Register next patient', 'अगला मरीज़ दर्ज करें', 'पुढील रुग्णाची नोंद करा')}</button>
                <button type="button" onClick={() => setWristband(true)} className="btn"><Icon name="print" />{say('Print wristband', 'रिस्टबैंड छापें', 'मनगटपट्टी छापा')}</button>
                <button
                    type="button"
                    onClick={() => downloadFHIRRecord(patient).catch(() => toast.error(say('The record could not be saved on this device', 'रिकॉर्ड इस डिवाइस पर सहेजा नहीं जा सका', 'नोंद या उपकरणावर जतन झाली नाही')))}
                    className="btn"
                >
                    <Icon name="download" />{say('Download FHIR record', 'FHIR रिकॉर्ड डाउनलोड करें', 'FHIR नोंद डाउनलोड करा')}
                </button>
            </div>

            {wristband && (
                <Dialog title={say('Wristband', 'रिस्टबैंड', 'मनगटपट्टी')} onClose={() => setWristband(false)}>
                    <QRWristband patient={patient} />
                </Dialog>
            )}
        </div>
    );
}
