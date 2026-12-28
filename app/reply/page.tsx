/**
 * What a hospital without NalamMesh opens: the QR code on a patient's referral
 * slip, or the address in the SMS (lib/referrals/replyLink.ts). It reads the
 * referral and answers the sending centre, with no app and no account.
 *
 * The slip's code holds the whole referral, so it is shown even where the
 * relay cannot be reached; only the answer needs the relay. The SMS holds the
 * number and the key alone, and the relay leaves the patient's name out.
 */

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import Field from '@/components/ui/Field';
import Icon from '@/components/ui/Icon';
import { Empty, Facts, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { facilityById } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { readSmsReply } from '@/lib/referrals/replyLink';
import { readSlipCode } from '@/lib/referrals/slip';
import { sendSlipReply, viewSlip, type SlipView } from '@/lib/referrals/slipApi';
import { reasonWord, referralNumber, REJECT_REASONS, reportLine, reportWord, transportWord, vitalsLine } from '@/lib/referrals/words';
import { REPORT_TEXT_MAX } from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { dateTime } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import type { ReferralRecord } from '@/types/patient';
import type { RejectReasonCode, ReportCode } from '@/types/referral';

/** Kept for this tab only, so that a refresh does not lose the slip. */
const KEPT = 'nalammesh-reply';

type Shown = Pick<ReferralRecord, 'id' | 'priority' | 'reason'> & {
    key: string;
    name?: string;
    age: number;
    gender: ReferralRecord['patientGender'];
    from: { id: string; name: string; phone?: string };
    to: { id: string; name: string };
    summary?: string;
    vitals: ReferralRecord['vitalsAtReferral'];
    transport: ReferralRecord['transportMode'];
    referredBy: string;
    referredAt: string;
    last?: SlipView['last'];
};
type State =
    | { kind: 'LOADING' | 'NOTHING' | 'DAMAGED' | 'NEWER' | 'UNKNOWN' | 'UNREACHABLE' }
    | { kind: 'MOVED'; to: string }
    | { kind: 'SHOWN'; referral: Shown };

const fromView = (v: SlipView, key: string): Shown => ({
    id: v.id, key, priority: v.priority, reason: v.reason ?? '', age: v.age, gender: v.gender, from: v.from, to: v.to, summary: v.summary,
    vitals: v.vitals, transport: v.transport, referredBy: v.referredBy, referredAt: String(v.referredAt), last: v.last,
});

function fromSlip(text: string): State {
    const read = readSlipCode(text, id => {
        const f = facilityById(id);
        return f && { id: f.id, name: f.name, type: f.type };
    });
    if (!read.ok) return { kind: read.problem === 'NEWER_VERSION' ? 'NEWER' : 'DAMAGED' };
    const r = read.referral;
    if (!r.replyKey) return { kind: 'DAMAGED' };
    return {
        kind: 'SHOWN',
        referral: {
            id: r.id, key: r.replyKey, priority: r.priority, reason: r.reason, name: r.patientName, age: r.patientAge, gender: r.patientGender,
            from: { id: r.fromFacilityId, name: r.fromFacilityName, phone: facilityById(r.fromFacilityId)?.contact }, to: { id: r.toFacilityId, name: r.toFacilityName },
            summary: r.clinicalSummary, vitals: r.vitalsAtReferral, transport: r.transportMode, referredBy: r.referredBy, referredAt: String(r.referredAt),
        },
    };
}

const REPLIES: ReportCode[] = ['WILL_TAKE', 'CANNOT_TAKE', 'ARRIVED', 'ADMITTED', 'TREATED', 'ELSEWHERE', 'DIED'];

function ReplyForm({ referral, onMoved }: { referral: Shown; onMoved: (reason: string) => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [code, setCode] = useState<ReportCode | null>(null);
    const [reason, setReason] = useState<RejectReasonCode>('NO_BED');
    const [text, setText] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [sent, setSent] = useState<{ held: boolean; code: ReportCode; reason?: RejectReasonCode } | null>(null);
    const replyId = useRef('');

    const from = centreLabel(referral.from.id, referral.from.name, language);
    const needsText = code === 'ELSEWHERE' || (code === 'CANNOT_TAKE' && reason === 'OTHER');
    const call = referral.from.phone && (
        <a href={`tel:${referral.from.phone.replace(/[^\d+]/g, '')}`} className="btn">
            <Icon name="phone" className="h-4 w-4" />{say(`Call ${from}`, `${from} को कॉल करें`, `${from}ला कॉल करा`)}
        </a>
    );
    const word = (c: ReportCode) =>
        c === 'ARRIVED' ? say('Patient arrived', 'मरीज़ पहुँच गए', 'रुग्ण पोहोचले') : c === 'ELSEWHERE' ? say('Referred to another hospital', 'दूसरे अस्पताल को रेफर किया', 'दुसऱ्या रुग्णालयात संदर्भित केले') : reportWord(c, language);
    const details: Partial<Record<ReportCode, string>> = {
        WILL_TAKE: say('Ward or doctor to report to', 'किस वार्ड या डॉक्टर के पास आएँ', 'कोणत्या विभागात किंवा डॉक्टरांकडे यावे'),
        ADMITTED: say('Ward, diagnosis, treatment', 'वार्ड, निदान, इलाज', 'विभाग, निदान, उपचार'),
        TREATED: say('Diagnosis, medicines, advice at home, next visit', 'निदान, दवाएँ, घर पर सलाह, अगली मुलाक़ात', 'निदान, औषधे, घरी सल्ला, पुढील भेट'),
        ELSEWHERE: say('Name of the hospital', 'अस्पताल का नाम', 'रुग्णालयाचे नाव'),
    };

    const send = async () => {
        if (!code) return;
        replyId.current ||= uuidv4();
        setBusy(true);
        setError(null);
        const answer = await sendSlipReply({
            id: referral.id, key: referral.key, to: referral.to.id, replyId: replyId.current, code, name,
            ...(code === 'CANNOT_TAKE' ? { reason } : {}), ...(text.trim() ? { text } : {}),
        });
        setBusy(false);
        if (answer.ok) {
            replyId.current = '';
            setSent({ held: answer.value.held, code, ...(code === 'CANNOT_TAKE' ? { reason } : {}) });
            setCode(null);
            setText('');
            return;
        }
        if (answer.status === 409) return onMoved(answer.reason ?? '');
        setError(answer.unreachable
            ? say(`Not sent. There is no connection. Try again, or call ${from}.`, `नहीं भेजा गया। कनेक्शन नहीं है। फिर प्रयास करें, या ${from} को कॉल करें।`, `पाठवले नाही. कनेक्शन नाही. पुन्हा प्रयत्न करा, किंवा ${from}ला कॉल करा.`)
            : answer.status === 429
              ? say(`Not sent. Too many replies in the last hour. Call ${from}.`, `नहीं भेजा गया। पिछले एक घंटे में बहुत अधिक उत्तर। ${from} को कॉल करें।`, `पाठवले नाही. गेल्या तासात खूप जास्त उत्तरे. ${from}ला कॉल करा.`)
              : say(`Not sent. Call ${from}.`, `नहीं भेजा गया। ${from} को कॉल करें।`, `पाठवले नाही. ${from}ला कॉल करा.`));
    };

    if (sent) {
        return (
            <div className="space-y-4">
                <Notice role="status">
                    <p className="font-semibold">{say(`Reply sent: ${reportLine(sent, 'en')}`, `उत्तर भेजा गया: ${reportLine(sent, 'hi')}`, `उत्तर पाठवले: ${reportLine(sent, 'mr')}`)}</p>
                    {sent.held && <p>{say(`${from} will receive it when their phone finds a network. If it is urgent, call them.`, `${from} के फ़ोन को नेटवर्क मिलने पर उन्हें यह मिलेगा। अत्यावश्यक हो तो उन्हें कॉल करें।`, `${from}च्या फोनला नेटवर्क मिळाल्यावर त्यांना हे मिळेल. तातडीचे असल्यास त्यांना कॉल करा.`)}</p>}
                </Notice>
                <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn" onClick={() => setSent(null)}>{say('Send another reply', 'एक और उत्तर भेजें', 'आणखी उत्तर पाठवा')}</button>
                    {sent.held && call}
                </div>
            </div>
        );
    }

    return (
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); void send(); }}>
            <fieldset>
                <legend className="label">{say('Reply', 'उत्तर', 'उत्तर')}</legend>
                {REPLIES.map(c => (
                    <label key={c} className="flex min-h-[2.5rem] cursor-pointer items-center gap-2.5 py-1">
                        <input type="radio" name="reply" checked={code === c} onChange={() => setCode(c)} className="h-[1.125rem] w-[1.125rem] shrink-0" />
                        {word(c)}
                    </label>
                ))}
            </fieldset>
            {code === 'CANNOT_TAKE' && (
                <Field label={say('Reason', 'कारण', 'कारण')} htmlFor="reply-reason">
                    <select id="reply-reason" value={reason} onChange={e => setReason(e.target.value as RejectReasonCode)} className="input">
                        {REJECT_REASONS.map(r => <option key={r} value={r}>{reasonWord(r, language)}</option>)}
                    </select>
                </Field>
            )}
            <Field label={say('Details', 'विवरण', 'तपशील')} optional={needsText ? undefined : say('optional', 'वैकल्पिक', 'ऐच्छिक')} hint={code ? details[code] : undefined} htmlFor="reply-text">
                <textarea id="reply-text" rows={3} maxLength={REPORT_TEXT_MAX} value={text} onChange={e => setText(e.target.value)} className="input" />
            </Field>
            <Field label={say('Your name and designation', 'आपका नाम और पदनाम', 'आपले नाव व पदनाम')} htmlFor="reply-name">
                <input id="reply-name" value={name} maxLength={80} onChange={e => setName(e.target.value)} className="input" autoComplete="name" />
            </Field>
            {error && <Notice tone="danger" role="alert">{error}</Notice>}
            <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn btn-primary" disabled={busy || !code || name.trim().length < 2 || (needsText && !text.trim())}>{say('Send reply', 'उत्तर भेजें', 'उत्तर पाठवा')}</button>
                {call}
            </div>
        </form>
    );
}

export default function ReplyPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [state, setState] = useState<State>({ kind: 'LOADING' });

    const open = useCallback(async () => {
        // The part after # names a patient: out of the address bar and the
        // browser's history as soon as it is read.
        const given = window.location.hash.slice(1);
        let slip = given;
        try {
            if (given) {
                sessionStorage.setItem(KEPT, given);
                window.history.replaceState(null, '', window.location.pathname);
            } else slip = sessionStorage.getItem(KEPT) ?? '';
        } catch {
            // No storage (private window): the page works until it is refreshed.
        }
        if (!slip) return setState({ kind: 'NOTHING' });

        const sms = readSmsReply(slip);
        if (sms) {
            setState({ kind: 'LOADING' });
            const answer = await viewSlip(sms);
            if (answer.ok) setState('movedTo' in answer.value ? { kind: 'MOVED', to: answer.value.movedTo } : { kind: 'SHOWN', referral: fromView(answer.value, sms.key) });
            else setState({ kind: answer.unreachable || answer.status === 429 ? 'UNREACHABLE' : 'UNKNOWN' });
            return;
        }

        const read = fromSlip(`https://slip/reply#${slip}`);
        setState(read);
        if (read.kind !== 'SHOWN') return;
        // The slip may be older than what has happened since.
        const answer = await viewSlip(read.referral);
        if (!answer.ok || 'movedTo' in answer.value) return;
        const now = answer.value;
        if (now.to.id !== read.referral.to.id) setState({ kind: 'MOVED', to: now.to.name });
        else setState({ kind: 'SHOWN', referral: { ...read.referral, from: now.from, to: now.to, last: now.last } });
    }, []);

    useEffect(() => {
        void open();
        const again = () => { if (window.location.hash.length > 1) void open(); };
        window.addEventListener('hashchange', again);
        return () => window.removeEventListener('hashchange', again);
    }, [open]);

    if (state.kind !== 'SHOWN') {
        const words = {
            LOADING: say('Loading the referral.', 'रेफरल लोड हो रहा है।', 'संदर्भ लोड होत आहे.'),
            NOTHING: say('Scan the QR code on a referral slip with this phone’s camera, or open the link in the SMS.', 'इस फ़ोन के कैमरे से रेफरल पर्ची का QR कोड स्कैन करें, या SMS का लिंक खोलें।', 'या फोनच्या कॅमेऱ्याने संदर्भ चिठ्ठीवरील QR कोड स्कॅन करा, किंवा SMS मधील दुवा उघडा.'),
            DAMAGED: say('This code could not be read. Scan the slip again, or read the printed details.', 'यह कोड पढ़ा नहीं जा सका। पर्ची फिर स्कैन करें, या छपा विवरण पढ़ें।', 'हा कोड वाचता आला नाही. चिठ्ठी पुन्हा स्कॅन करा, किंवा छापील तपशील वाचा.'),
            NEWER: say('This slip is from a newer version. Reload the page and scan it again.', 'यह पर्ची नए संस्करण की है। पृष्ठ फिर लोड करें और दोबारा स्कैन करें।', 'ही चिठ्ठी नवीन आवृत्तीची आहे. पान पुन्हा लोड करा व पुन्हा स्कॅन करा.'),
            UNKNOWN: say('The network does not have this referral. Phone the centre that sent the SMS.', 'नेटवर्क पर यह रेफरल नहीं है। SMS भेजने वाले केंद्र को फ़ोन करें।', 'नेटवर्कवर हा संदर्भ नाही. SMS पाठवणाऱ्या केंद्राला फोन करा.'),
            UNREACHABLE: say('The referral could not be loaded. Check the connection and open the link again, or phone the centre that sent the SMS.', 'रेफरल लोड नहीं हो सका। कनेक्शन जाँचें और लिंक फिर खोलें, या SMS भेजने वाले केंद्र को फ़ोन करें।', 'संदर्भ लोड होऊ शकला नाही. कनेक्शन तपासा व दुवा पुन्हा उघडा, किंवा SMS पाठवणाऱ्या केंद्राला फोन करा.'),
            MOVED: state.kind === 'MOVED' ? say(`This patient has since been referred to ${state.to}. No reply is needed.`, `यह मरीज़ अब ${state.to} को रेफर किए गए हैं। उत्तर की आवश्यकता नहीं।`, `या रुग्णाला आता ${state.to} येथे संदर्भित केले आहे. उत्तराची आवश्यकता नाही.`) : '',
        };
        return (
            <Page>
                <PageHead title={say('Reply to a referral', 'रेफरल का उत्तर', 'संदर्भाला उत्तर')} />
                <div role="status"><Empty>{words[state.kind]}</Empty></div>
            </Page>
        );
    }

    const r = state.referral;
    const from = centreLabel(r.from.id, r.from.name, language);
    const to = centreLabel(r.to.id, r.to.name, language);
    const sex = r.gender === 'F' ? say('female', 'महिला', 'स्त्री') : r.gender === 'M' ? say('male', 'पुरुष', 'पुरुष') : say('other', 'अन्य', 'इतर');
    const vitals = vitalsLine(r.vitals, language);
    return (
        <Page>
            <PageHead title={say('Reply to a referral', 'रेफरल का उत्तर', 'संदर्भाला उत्तर')} note={say(`${from} to ${to}`, `${from} से ${to}`, `${from} ते ${to}`)} />
            <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
                <Section main title={say('Referral', 'रेफरल', 'संदर्भ')} aside={<span className="tnum">{referralNumber(r.id)}</span>}>
                    <Facts
                        items={[
                            [say('Priority', 'प्राथमिकता', 'प्राधान्य'), <PriorityTag key="p" priority={r.priority} />],
                            [say('Patient', 'मरीज़', 'रुग्ण'), [r.name ?? say('Name on the slip', 'नाम पर्ची पर है', 'नाव चिठ्ठीवर आहे'), r.age, sex].join(', ')],
                            [say('Reason', 'कारण', 'कारण'), <span key="r">{r.reason}{r.summary && <span className="mt-1 block text-ink-2">{r.summary}</span>}</span>],
                            ...(vitals ? [[say('Vital signs', 'जाँच के आँकड़े', 'तपासणीचे आकडे'), <span key="v" className="tnum">{vitals}</span>] as const] : []),
                            [say('Transport', 'वाहन', 'वाहतूक'), transportWord(r.transport, language)],
                            [say('Referred by', 'रेफर किया', 'संदर्भित करणारे'), `${r.referredBy}, ${dateTime(r.referredAt, language)}`],
                            ...(r.last ? [[say('Last reply', 'पिछला उत्तर', 'मागील उत्तर'), `${reportLine(r.last, language)}. ${r.last.name}, ${dateTime(r.last.at, language)}`] as const] : []),
                        ]}
                    />
                </Section>
                <Section title={say(`Reply to ${from}`, `${from} को उत्तर`, `${from}ला उत्तर`)}>
                    <ReplyForm key={r.id} referral={r} onMoved={() => void open()} />
                </Section>
            </div>
        </Page>
    );
}
