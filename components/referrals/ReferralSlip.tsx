/**
 * The slip that travels with a referred patient: the referral itself in a QR
 * code (lib/referrals/slip.ts), so the receiving facility can open it with no
 * network at either end, and the same facts in print for whoever has no app.
 *
 * And, for a referral still waiting to be sent, what the sender can do about
 * it now: phone, text, or hand over the slip.
 */

'use client';

import { useMemo, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import Dialog from '@/components/ui/Dialog';
import Icon from '@/components/ui/Icon';
import { Facts, Notice } from '@/components/ui/Page';
import { priorityWord } from '@/components/ui/Tag';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { printHtmlDocument } from '@/lib/native/print';
import { qrSvg } from '@/lib/qr';
import { slipCode, slipSms } from '@/lib/referrals/slip';
import { referralNumber, transportWord } from '@/lib/referrals/words';
import { openSmsComposer, smsNumber } from '@/lib/sms/fallback';
import { centreLabel } from '@/lib/utils/facilityName';
import { shortFacilityName } from '@/lib/utils/shortFacilityName';
import { dateTime } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import type { ReferralRecord } from '@/types/patient';

/** The network answers, or fails to, well within this (lib/referrals/transport.ts). */
const SENDING_MS = 10_000;

const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** The printed slip. In English, like the wristband: other centres read it. */
function slipHtml(ref: ReferralRecord, svg: string, phone: string | undefined): string {
    const v = ref.vitalsAtReferral;
    const readings = v && [
        v.bloodPressure ? `BP ${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}` : '',
        v.spo2 ? `SpO2 ${v.spo2}%` : '',
        v.heartRate ? `pulse ${v.heartRate}` : '',
        v.respiratoryRate ? `RR ${v.respiratoryRate}/min` : '',
        v.temperature ? `temp. ${v.temperature} F` : '',
        v.isPregnant ? (v.gestationalWeeks ? `${v.gestationalWeeks} weeks pregnant` : 'pregnant') : '',
        v.recentDelivery ? 'delivered in the last 42 days' : '',
    ].filter(Boolean).join(', ');
    const rows: [string, string | undefined][] = [
        ['Patient', `${ref.patientName}, ${ref.patientAge} years, ${ref.patientGender}`],
        ['From', shortFacilityName(ref.fromFacilityName)],
        ['To', `${shortFacilityName(ref.toFacilityName)}${phone ? `, ${phone}` : ''}`],
        ['Reason', ref.reason],
        ['Summary', ref.clinicalSummary],
        ['Vital signs', readings],
        ['Transport', transportWord(ref.transportMode, 'en')],
        ['Referred by', `${ref.referredBy}, ${dateTime(ref.referredAt)}`],
    ];
    // Every value is escaped: names and reasons are typed by a person. The
    // title names no patient: a shared printer's queue shows it to anyone.
    return `<!doctype html><html><head><meta charset="utf-8">
        <title>NalamMesh referral slip</title>
        <style>
            body { font-family: Arial, 'Noto Sans Devanagari', sans-serif; margin: 0; padding: 16px; color: #000; font-size: 14px; }
            .slip { border: 1px solid #000; padding: 16px; max-width: 640px; }
            h1 { font-size: 20px; margin: 0; }
            .level { display: inline-block; border: 2px solid #000; padding: 2px 10px; font-size: 17px; font-weight: bold; margin: 8px 0; }
            table { border-collapse: collapse; width: 100%; margin-top: 8px; }
            th, td { text-align: left; vertical-align: top; padding: 4px 8px 4px 0; border-top: 1px solid #999; }
            th { width: 96px; font-weight: normal; }
            .code { margin-top: 12px; }
            .code p { margin: 6px 0 0; }
        </style></head><body>
        <div class="slip">
            <h1>Referral slip</h1>
            <div class="level">${escapeHtml(priorityWord(ref.priority, en => en))}</div>
            <div>Referral No. ${escapeHtml(referralNumber(ref.id))}</div>
            <table>${rows.filter(([, value]) => value).map(([label, value]) => `<tr><th>${label}</th><td>${escapeHtml(value!)}</td></tr>`).join('')}</table>
            <div class="code">${svg}<p>Receiving facility: in NalamMesh open Referrals, then Scan referral slip. Works without a network.</p></div>
        </div></body></html>`;
}

function SlipDialog({ referral, onClose }: { referral: ReferralRecord; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const facilities = useFacilities();
    const code = useMemo(() => slipCode(referral), [referral]);
    const to = centreLabel(referral.toFacilityId, referral.toFacilityName, language);

    const print = async () => {
        try {
            await printHtmlDocument(slipHtml(referral, qrSvg(code, 300), facilityById(referral.toFacilityId, facilities)?.contact), 'NalamMesh referral slip');
        } catch {
            toast.error(say(
                'The slip could not be printed. In a browser, allow pop-ups for this site. In the app, check that a printer is set up.',
                'पर्ची नहीं छपी। ब्राउज़र में इस साइट के लिए पॉप-अप चालू करें। ऐप में देखें कि प्रिंटर जुड़ा है।',
                'चिठ्ठी छापता आली नाही. ब्राउझरमध्ये या साइटसाठी पॉप-अप सुरू करा. ॲपमध्ये प्रिंटर जोडलेला आहे का ते पहा.'
            ));
        }
    };

    return (
        <Dialog
            title={say('Referral slip', 'रेफरल पर्ची', 'संदर्भ चिठ्ठी')}
            onClose={onClose}
            footer={<button type="button" onClick={() => void print()} className="btn btn-primary"><Icon name="print" />{say('Print slip', 'पर्ची छापें', 'चिठ्ठी छापा')}</button>}
        >
            {/* Built from the module grid only (lib/qr.ts): no patient text in this markup. */}
            <div className="mx-auto w-full max-w-[22rem] bg-[#fff] [&>svg]:block [&>svg]:h-auto [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: qrSvg(code, 352) }} />
            <p className="mx-auto mb-4 mt-2 max-w-[22rem] text-sm text-ink-2">
                {say(
                    `${to} can open the referral from this code without a network. Print it, or have the patient’s family take a photo of it.`,
                    `${to} इस कोड से बिना नेटवर्क के रेफरल खोल सकता है। इसे छापें, या मरीज़ के परिजन इसका फ़ोटो ले लें।`,
                    `${to} या कोडवरून नेटवर्कशिवाय संदर्भ उघडू शकते. तो छापा, किंवा रुग्णाच्या नातेवाइकांना त्याचा फोटो घेऊ द्या.`
                )}
            </p>
            <Facts
                className="[--facts:7rem]"
                items={[
                    [say('Patient', 'मरीज़', 'रुग्ण'), `${referral.patientName}, ${referral.patientAge}`],
                    [say('Priority', 'प्राथमिकता', 'प्राधान्य'), priorityWord(referral.priority, say)],
                    [say('Referral No.', 'रेफरल क्र.', 'संदर्भ क्र.'), <span key="no" className="tnum">{referralNumber(referral.id)}</span>],
                ]}
            />
        </Dialog>
    );
}

/** Opens the slip of a referral. */
export function SlipButton({ referral, className = 'btn btn-sm', children }: { referral: ReferralRecord; className?: string; children?: ReactNode }) {
    const say = useSay();
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)} className={className}>{children ?? say('Referral slip (QR code)', 'रेफरल पर्ची (QR कोड)', 'संदर्भ चिठ्ठी (QR कोड)')}</button>
            {open && <SlipDialog referral={referral} onClose={() => setOpen(false)} />}
        </>
    );
}

/**
 * A referral saved on this device that the receiving facility does not know of
 * yet, and the ways to tell them that need no data: a phone call, an SMS, the
 * slip. Shown wherever the sender looks until the referral has been sent.
 */
export function NotSentNotice({ referral, children }: { referral: ReferralRecord; children?: ReactNode }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const facilities = useFacilities();
    const delivery = useReferralStore(s => s.delivery[referral.id]);
    const { pushPending } = useReferralStore.getState();
    const to = centreLabel(referral.toFacilityId, referral.toFacilityName, language);
    const phone = facilityById(referral.toFacilityId, facilities)?.contact;
    const emergency = referral.priority === 'EMERGENCY';

    // Just raised, and the network has not answered yet: too soon to say either way.
    if (!delivery && Date.now() - Date.parse(String(referral.referredAt)) < SENDING_MS) {
        return (
            <Notice tone="attention" role="status">
                <p className="font-semibold">{say(`Sending the referral to ${to}`, `${to} को रेफरल भेजा जा रहा है`, `${to}कडे संदर्भ पाठवला जात आहे`)}</p>
                {children}
            </Notice>
        );
    }

    const text = async () => {
        const message = slipSms(referral);
        const number = smsNumber(phone);
        if (openSmsComposer(number, message)) {
            if (!number) toast(say(`Enter a mobile number of ${to}. The listed number is a landline.`, `${to} का मोबाइल नंबर भरें। सूची का नंबर लैंडलाइन है।`, `${to} चा मोबाइल क्रमांक भरा. यादीतील क्रमांक लँडलाइन आहे.`), { duration: 8000 });
            return;
        }
        // A computer has no SMS app: hand the words over for a phone to send.
        try {
            await navigator.clipboard.writeText(message);
            toast.success(say('SMS text copied. Send it from a phone.', 'SMS का पाठ कॉपी हुआ। इसे फ़ोन से भेजें।', 'SMS चा मजकूर कॉपी झाला. तो फोनवरून पाठवा.'));
        } catch {
            toast.error(say('This device cannot send an SMS. Phone the facility.', 'यह डिवाइस SMS नहीं भेज सकता। केंद्र को फ़ोन करें।', 'हे उपकरण SMS पाठवू शकत नाही. संस्थेला फोन करा.'));
        }
    };

    return (
        <Notice tone={emergency ? 'danger' : 'attention'} role="status">
            <p className="font-semibold">
                {emergency
                    ? say(`Not sent yet. ${to} does not know of this patient. Phone them now.`, `अभी भेजा नहीं गया। ${to} को इस मरीज़ की जानकारी नहीं है। अभी फ़ोन करें।`, `अद्याप पाठवले नाही. ${to}ला या रुग्णाची माहिती नाही. आत्ताच फोन करा.`)
                    : say(`Not sent yet. ${to} does not know of this patient.`, `अभी भेजा नहीं गया। ${to} को इस मरीज़ की जानकारी नहीं है।`, `अद्याप पाठवले नाही. ${to}ला या रुग्णाची माहिती नाही.`)}
            </p>
            <p>
                {delivery?.status === 'REFUSED'
                    ? say(`Refused by the network: ${delivery.reason}.`, `नेटवर्क ने अस्वीकार किया: ${delivery.reason}।`, `नेटवर्कने नाकारले: ${delivery.reason}.`)
                    : say('Saved on this device. It will be sent when the network returns. Send the slip with the patient.', 'इस डिवाइस पर सहेजा है। नेटवर्क आने पर भेजा जाएगा। पर्ची मरीज़ के साथ भेजें।', 'या उपकरणावर जतन केले आहे. नेटवर्क आल्यावर पाठवले जाईल. चिठ्ठी रुग्णासोबत पाठवा.')}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
                {phone && (
                    <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="btn btn-primary btn-sm">
                        <Icon name="phone" className="h-4 w-4" />
                        {say(`Call ${to}`, `${to} को कॉल करें`, `${to}ला कॉल करा`)}
                    </a>
                )}
                <SlipButton referral={referral} />
                <button type="button" className="btn btn-sm" onClick={() => void text()}>{say('Send by SMS', 'SMS से भेजें', 'SMS ने पाठवा')}</button>
                <button type="button" className="btn btn-sm" onClick={() => void pushPending()}>{say('Send again', 'फिर भेजें', 'पुन्हा पाठवा')}</button>
            </div>
            {children}
        </Notice>
    );
}
