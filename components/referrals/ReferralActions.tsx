/**
 * The next steps this person may take on a referral. The buttons are exactly
 * lib/referrals/workflow availableActions() for the signed-in session, so the
 * screen never offers a step the rules refuse. A step that needs more than a
 * press opens a short form under the buttons.
 */

'use client';

import { useEffect, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import FacilityAvailabilityList from '@/components/capacity/FacilityAvailabilityList';
import { Segmented } from '@/components/ui/Choice';
import Field from '@/components/ui/Field';
import { Notice } from '@/components/ui/Page';
import { priorityWord } from '@/components/ui/Tag';
import { actorOf } from '@/lib/auth/session';
import { resolveWard, type AlternativeFacility, type CapacityCheck, type FacilityAvailability } from '@/lib/capacity/availability';
import type { ResourceRequirements } from '@/lib/capacity/requirements';
import { wardWord } from '@/lib/capacity/words';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import { REFERRAL_TIMING } from '@/lib/referrals/config';
import { reasonWord, REJECT_REASONS } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import type { StaffSession } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore, type StoreResult } from '@/stores/referralStore';
import type { Facility } from '@/types/facility';
import type { ReferralRecord, TriagePriority } from '@/types/patient';
import type { RejectReasonCode } from '@/types/referral';
import { SlipButton } from './ReferralSlip';
import { EMPTY_REPORT, ReportFields, reportReady, saveReport } from './ReportForm';

type Panel = null | 'ACCEPT' | 'REJECT' | 'REROUTE' | 'DISPATCH' | 'DISCHARGE' | 'ESCALATE_ONWARD' | 'TREATMENT_NOTE' | 'REPORT';

interface Props {
    referral: ReferralRecord;
    session: StaffSession;
    now: number;
    requirements: ResourceRequirements;
    /** What the receiving centre has now, checked against what the patient needs. */
    target: FacilityAvailability;
    check: CapacityCheck;
    alternatives: AlternativeFacility[];
    availabilityOf: (facilityId: string) => FacilityAvailability;
    facilities: readonly Facility[];
    onOpenReferral?: (referralId: string) => void;
}

function StepForm({ children, buttons, onCancel }: { children: ReactNode; buttons: ReactNode; onCancel: () => void }) {
    const say = useSay();
    return (
        <div className="mt-3 space-y-4 border border-brand-line bg-page p-4 sm:mt-4">
            {children}
            <div className="flex flex-wrap gap-2">
                {buttons}
                <button type="button" onClick={onCancel} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
            </div>
        </div>
    );
}

export default function ReferralActions({ referral: ref, session, now, requirements, target, check, alternatives, availabilityOf, facilities, onOpenReferral }: Props) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { act, escalateOnward } = useReferralStore.getState();

    const [panel, setPanel] = useState<Panel>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [handover, setHandover] = useState('');
    const [overrideReason, setOverrideReason] = useState('');
    const [rejectCode, setRejectCode] = useState<RejectReasonCode>('NO_BED');
    const [rejectDetail, setRejectDetail] = useState('');
    const [vehicle, setVehicle] = useState('');
    const [eta, setEta] = useState('');
    const [noteText, setNoteText] = useState('');
    const [onwardTarget, setOnwardTarget] = useState('');
    const [onwardReason, setOnwardReason] = useState('');
    const [onwardPriority, setOnwardPriority] = useState<TriagePriority>('URGENT');
    const [report, setReport] = useState(EMPTY_REPORT);

    useEffect(() => {
        setPanel(null);
        setError(null);
        setReport(EMPTY_REPORT);
    }, [ref.id]);

    const actions = wf.availableActions(actorOf(session), ref, now);
    // The slip goes with the patient, whether or not the hospital uses the app.
    const slip = session.facilityId === ref.fromFacilityId && wf.isOpenCase(ref);
    if (actions.length === 0 && !slip) return null;
    const may = (a: (typeof actions)[number]) => actions.includes(a);

    const to = centreLabel(ref.toFacilityId, ref.toFacilityName, language);
    const toFacility = facilities.find(f => f.id === ref.toFacilityId);
    const canReserve = check.bedRequired && check.bedAvailable && Boolean(check.bedWard);
    const needsOverride = check.overall !== 'OK';
    const bedWardName = check.bedWard ? wardWord(check.bedWard, language) : '';
    // The ward admission will fill: the held bed's, else the ward the patient
    // needs as this centre has it (a PHC admits an emergency to General).
    const admitWard = (ref.reservation?.state === 'HELD' ? ref.reservation.ward : undefined)
        ?? (requirements.bed ? resolveWard(requirements.bed.ward, target).ward : 'GENERAL');
    const onward = alternatives.filter(a => a.facility.id !== ref.toFacilityId && ['CHC', 'SDH', 'DH'].includes(a.facility.type));

    const run = async (step: () => Promise<StoreResult>, done: string) => {
        setBusy(true);
        setError(null);
        const result = await step();
        setBusy(false);
        if (!result.ok) {
            setError(result.message);
            toast.error(result.message);
            return false;
        }
        if (result.warning) toast.error(result.warning, { duration: 8000 });
        else toast.success(done);
        setPanel(null);
        return true;
    };

    const defaultHandover = () => {
        const phone = toFacility?.contact;
        const where = check.bedWard ? say(`the ${bedWardName} ward`, `${bedWardName} वार्ड`, `${bedWardName} विभाग`) : say('reception', 'स्वागत कक्ष', 'स्वागत कक्ष');
        return say(
            `Report to ${where} at ${to}. Bring the referral slip, an ID and any reports.${phone ? ` Call ${phone} when you leave.` : ''}`,
            `${to} में ${where} पहुँचें। रेफरल पर्ची, पहचान पत्र और रिपोर्ट साथ लाएँ।${phone ? ` निकलते समय ${phone} पर फ़ोन करें।` : ''}`,
            `${to} येथील ${where} येथे या. संदर्भ चिठ्ठी, ओळखपत्र व अहवाल सोबत आणा.${phone ? ` निघताना ${phone} वर फोन करा.` : ''}`
        );
    };
    const reservation = canReserve && check.bedWard
        ? { ward: check.bedWard, label: `${wardWord(check.bedWard, 'en')} ward bed`, handoverInstructions: handover.trim() || defaultHandover() }
        : undefined;

    const cancel = () => setPanel(null);
    const senderTold = say('The sending facility will be informed.', 'भेजने वाले केंद्र को सूचित किया जाएगा।', 'पाठवणाऱ्या संस्थेला कळवले जाईल.');

    return (
        <section aria-label={say('Action', 'कार्रवाई', 'कृती')} className="border border-brand-line bg-wash p-3 sm:p-4">
            <div className="flex flex-wrap gap-2">
                {may('ACCEPT') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'ACCEPT'} className="btn btn-primary" onClick={() => { setPanel('ACCEPT'); setHandover(defaultHandover()); }}>{say('Accept', 'स्वीकार करें', 'स्वीकारा')}</button>
                )}
                {may('REROUTE') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'REROUTE'} className="btn btn-primary" onClick={() => setPanel('REROUTE')}>{say('Select another facility', 'दूसरा केंद्र चुनें', 'दुसरी संस्था निवडा')}</button>
                )}
                {may('DISPATCH') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'DISPATCH'} className="btn btn-primary" onClick={() => setPanel('DISPATCH')}>{say('Record departure', 'रवानगी दर्ज करें', 'प्रस्थान नोंदवा')}</button>
                )}
                {slip && <SlipButton referral={ref} className="btn" />}
                {may('REPORT') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'REPORT'} className="btn" onClick={() => setPanel('REPORT')}>{say('Record outcome', 'परिणाम दर्ज करें', 'परिणाम नोंदवा')}</button>
                )}
                {may('MARK_ARRIVED') && (
                    <button type="button" disabled={busy} className="btn btn-primary" onClick={() => void run(() => act(ref.id, { action: 'MARK_ARRIVED' }, session), say('Arrival recorded', 'आगमन दर्ज हुआ', 'आगमन नोंदवले'))}>{say('Record arrival', 'आगमन दर्ज करें', 'आगमन नोंदवा')}</button>
                )}
                {may('ADMIT') && (
                    <button type="button" disabled={busy} className="btn btn-primary" onClick={() => void run(() => act(ref.id, { action: 'ADMIT', admitWard }, session), REFERRALS_ONLY ? say('Admission recorded', 'भर्ती दर्ज हुई', 'दाखल केल्याची नोंद झाली') : say('Admitted. Bed count updated.', 'भर्ती हुआ। बिस्तर गिनती अद्यतन।', 'दाखल केले. खाटांची मोजणी अद्ययावत.'))}>
                        {REFERRALS_ONLY ? say('Record admission', 'भर्ती दर्ज करें', 'दाखल केल्याची नोंद करा') : say(`Admit to ${wardWord(admitWard, 'en')} ward`, `${wardWord(admitWard, 'hi')} वार्ड में भर्ती करें`, `${wardWord(admitWard, 'mr')} विभागात दाखल करा`)}
                    </button>
                )}
                {may('ACKNOWLEDGE') && (
                    <button type="button" disabled={busy} className="btn" onClick={() => void run(() => act(ref.id, { action: 'ACKNOWLEDGE' }, session), `${say('Acknowledged.', 'पावती दी।', 'पोच दिली.')} ${senderTold}`)}>{say('Acknowledge', 'पावती दें', 'पोच द्या')}</button>
                )}
                {may('RESERVE_BED') && (
                    <button type="button" disabled={busy || !canReserve} className="btn" onClick={() => void run(() => act(ref.id, { action: 'RESERVE_BED', reservation: reservation ?? undefined }, session), `${say('Bed reserved.', 'बिस्तर आरक्षित किया।', 'खाट राखीव ठेवली.')} ${senderTold}`)}>
                        {canReserve ? say(`Reserve a ${bedWardName} bed`, `${bedWardName} बिस्तर आरक्षित करें`, `${bedWardName} खाट राखीव ठेवा`) : say('No bed available', 'बिस्तर उपलब्ध नहीं', 'खाट उपलब्ध नाही')}
                    </button>
                )}
                {may('TREATMENT_NOTE') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'TREATMENT_NOTE'} className="btn" onClick={() => setPanel('TREATMENT_NOTE')}>{say('Add treatment note', 'उपचार नोट जोड़ें', 'उपचाराची नोंद जोडा')}</button>
                )}
                {may('ESCALATE_ONWARD') && (
                    <button
                        type="button"
                        disabled={busy}
                        aria-expanded={panel === 'ESCALATE_ONWARD'}
                        className="btn"
                        onClick={() => {
                            setPanel('ESCALATE_ONWARD');
                            setOnwardReason(ref.reason);
                            setOnwardPriority(ref.priority === 'ROUTINE' ? 'URGENT' : ref.priority);
                            setOnwardTarget(onward[0]?.facility.id ?? '');
                        }}
                    >
                        {say('Refer onward', 'आगे रेफर करें', 'पुढे संदर्भित करा')}
                    </button>
                )}
                {may('DISCHARGE') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'DISCHARGE'} className="btn" onClick={() => setPanel('DISCHARGE')}>{say('Discharge', 'छुट्टी दें', 'डिस्चार्ज द्या')}</button>
                )}
                {may('REJECT') && (
                    <button type="button" disabled={busy} aria-expanded={panel === 'REJECT'} className="btn" onClick={() => setPanel('REJECT')}>{say('Reject', 'अस्वीकार करें', 'नाकारा')}</button>
                )}
            </div>

            {panel === 'ACCEPT' && (
                <StepForm
                    onCancel={cancel}
                    buttons={
                        <button
                            type="button"
                            disabled={busy || (needsOverride && overrideReason.trim().length < 5)}
                            className="btn btn-primary"
                            onClick={() => void run(
                                () => act(ref.id, {
                                    action: 'ACCEPT',
                                    reservation: canReserve || !check.bedRequired ? (reservation ?? undefined) : undefined,
                                    override: needsOverride ? { reason: overrideReason } : undefined,
                                }, session),
                                `${canReserve ? say('Accepted. Bed reserved.', 'स्वीकार किया। बिस्तर आरक्षित।', 'स्वीकारले. खाट राखीव.') : say('Accepted.', 'स्वीकार किया।', 'स्वीकारले.')} ${senderTold}`
                            )}
                        >
                            {say('Accept patient', 'मरीज़ को स्वीकार करें', 'रुग्णाला स्वीकारा')}
                        </button>
                    }
                >
                    <p className={!canReserve && check.bedRequired ? 'font-semibold text-red' : ''}>
                        {canReserve
                            ? say(
                                  `${bedWardName} bed to be reserved for ${REFERRAL_TIMING.RESERVATION_HOLD_HOURS} hours. Available now: ${target.wards[check.bedWard!]?.available}.`,
                                  `${bedWardName} बिस्तर ${REFERRAL_TIMING.RESERVATION_HOLD_HOURS} घंटे के लिए आरक्षित होगा। अभी उपलब्ध: ${target.wards[check.bedWard!]?.available}।`,
                                  `${bedWardName} खाट ${REFERRAL_TIMING.RESERVATION_HOLD_HOURS} तासांसाठी राखीव राहील. सध्या उपलब्ध: ${target.wards[check.bedWard!]?.available}.`
                              )
                            : check.bedRequired
                              ? say('No suitable bed available. No bed will be reserved.', 'उपयुक्त बिस्तर उपलब्ध नहीं। बिस्तर आरक्षित नहीं होगा।', 'योग्य खाट उपलब्ध नाही. खाट राखीव राहणार नाही.')
                              : REFERRALS_ONLY
                                ? senderTold
                                : say('OPD case. No bed required.', 'ओपीडी मामला। बिस्तर आवश्यक नहीं।', 'ओपीडी रुग्ण. खाट आवश्यक नाही.')}
                    </p>
                    {canReserve && (
                        <Field label={say('Instructions for the ambulance and family', 'एम्बुलेंस और परिवार के लिए निर्देश', 'रुग्णवाहिका व कुटुंबासाठी सूचना')} htmlFor={`handover-${ref.id}`}>
                            <textarea id={`handover-${ref.id}`} rows={3} value={handover} onChange={e => setHandover(e.target.value)} className="input" />
                        </Field>
                    )}
                    {needsOverride && (
                        <Field
                            label={say('Reason for accepting despite the shortfall', 'कमी के बावजूद स्वीकार करने का कारण', 'कमतरता असूनही स्वीकारण्याचे कारण')}
                            hint={say('Recorded on the referral and in the audit trail.', 'रेफरल और ऑडिट ट्रेल में दर्ज होगा।', 'संदर्भात व ऑडिट ट्रेलमध्ये नोंद होईल.')}
                            htmlFor={`override-${ref.id}`}
                        >
                            <textarea id={`override-${ref.id}`} rows={2} value={overrideReason} onChange={e => setOverrideReason(e.target.value)} className="input" />
                        </Field>
                    )}
                </StepForm>
            )}

            {panel === 'REJECT' && (
                <StepForm
                    onCancel={cancel}
                    buttons={
                        <button
                            type="button"
                            disabled={busy || (rejectCode === 'OTHER' && !rejectDetail.trim())}
                            className="btn btn-danger"
                            onClick={() => void run(() => act(ref.id, { action: 'REJECT', reject: { code: rejectCode, detail: rejectDetail } }, session), `${say('Rejected.', 'अस्वीकार किया।', 'नाकारले.')} ${senderTold}`)}
                        >
                            {say('Reject referral', 'रेफरल अस्वीकार करें', 'संदर्भ नाकारा')}
                        </button>
                    }
                >
                    <fieldset>
                        <legend className="label">{say('Reason', 'कारण', 'कारण')}</legend>
                        {REJECT_REASONS.map(code => (
                            <label key={code} className="flex cursor-pointer items-center gap-2.5 py-1">
                                <input type="radio" name={`reject-${ref.id}`} checked={rejectCode === code} onChange={() => setRejectCode(code)} className="h-[1.125rem] w-[1.125rem]" />
                                {reasonWord(code, language)}
                            </label>
                        ))}
                    </fieldset>
                    <Field label={say('Details', 'विवरण', 'तपशील')} optional={rejectCode === 'OTHER' ? undefined : say('optional', 'वैकल्पिक', 'ऐच्छिक')} htmlFor={`reject-detail-${ref.id}`}>
                        <textarea id={`reject-detail-${ref.id}`} rows={2} value={rejectDetail} onChange={e => setRejectDetail(e.target.value)} className="input" />
                    </Field>
                    <div>
                        <p className="label">{say('Alternative facilities (also shown to the sender)', 'वैकल्पिक केंद्र (भेजने वाले को भी दिखेंगे)', 'पर्यायी संस्था (पाठवणाऱ्यालाही दिसतील)')}</p>
                        <FacilityAvailabilityList options={alternatives.slice(0, 4)} availabilityOf={availabilityOf} />
                    </div>
                </StepForm>
            )}

            {panel === 'REROUTE' && (
                <StepForm onCancel={cancel} buttons={null}>
                    <FacilityAvailabilityList
                        options={alternatives}
                        availabilityOf={availabilityOf}
                        actionLabel={say('Refer here', 'यहाँ रेफर करें', 'येथे संदर्भित करा')}
                        onAction={id => {
                            const f = facilities.find(x => x.id === id);
                            if (!f) return;
                            void run(() => act(ref.id, { action: 'REROUTE', reroute: { id: f.id, name: f.name, type: f.type } }, session), say(`Sent to ${shortName(f, 'en')}`, `${shortName(f, 'hi')} को भेजा गया`, `${shortName(f, 'mr')}कडे पाठवले`));
                        }}
                    />
                </StepForm>
            )}

            {panel === 'REPORT' && (
                <StepForm
                    onCancel={cancel}
                    buttons={
                        <button
                            type="button"
                            disabled={busy || !reportReady(report)}
                            className="btn btn-primary"
                            onClick={async () => {
                                setBusy(true);
                                const problem = await saveReport(ref.id, report, session);
                                setBusy(false);
                                setError(problem);
                                if (problem) return;
                                toast.success(say('Outcome recorded', 'परिणाम दर्ज हुआ', 'परिणाम नोंदवला'));
                                setPanel(null);
                                setReport(EMPTY_REPORT);
                            }}
                        >
                            {say('Save outcome', 'परिणाम सहेजें', 'परिणाम जतन करा')}
                        </button>
                    }
                >
                    <ReportFields id={ref.id} draft={report} onChange={setReport} />
                </StepForm>
            )}

            {panel === 'DISPATCH' && (
                <StepForm
                    onCancel={cancel}
                    buttons={
                        <button
                            type="button"
                            disabled={busy}
                            className="btn btn-primary"
                            onClick={() => void run(
                                () => act(ref.id, { action: 'DISPATCH', dispatch: { vehicleNo: vehicle, etaMinutes: eta.trim() ? Number(eta) : undefined } }, session),
                                say(`Departure recorded. ${to} will be informed.`, `रवानगी दर्ज हुई। ${to} को सूचित किया जाएगा।`, `प्रस्थान नोंदवले. ${to}ला कळवले जाईल.`)
                            )}
                        >
                            {say('Save', 'सहेजें', 'जतन करा')}
                        </button>
                    }
                >
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
                        <Field
                            label={say('Vehicle number', 'वाहन नंबर', 'वाहन क्रमांक')}
                            optional={ref.transportMode.startsWith('AMBULANCE') ? undefined : say('optional', 'वैकल्पिक', 'ऐच्छिक')}
                            hint={say('For example MH 17 AB 1081', 'जैसे MH 17 AB 1081', 'उदा. MH 17 AB 1081')}
                            htmlFor={`vehicle-${ref.id}`}
                        >
                            <input id={`vehicle-${ref.id}`} value={vehicle} onChange={e => setVehicle(e.target.value)} className="input uppercase" autoComplete="off" />
                        </Field>
                        <Field label={say('Travel time (minutes)', 'यात्रा समय (मिनट)', 'प्रवासाचा वेळ (मिनिटे)')} hint={say('Approximate', 'लगभग', 'अंदाजे')} htmlFor={`eta-${ref.id}`}>
                            <input id={`eta-${ref.id}`} type="number" inputMode="numeric" min={0} value={eta} onChange={e => setEta(e.target.value)} className="input tnum" />
                        </Field>
                    </div>
                </StepForm>
            )}

            {(panel === 'DISCHARGE' || panel === 'TREATMENT_NOTE') && (
                <StepForm
                    onCancel={cancel}
                    buttons={
                        <button
                            type="button"
                            disabled={busy || (panel === 'TREATMENT_NOTE' && !noteText.trim())}
                            className="btn btn-primary"
                            onClick={async () => {
                                const ok = await run(
                                    () => act(ref.id, { action: panel, note: noteText }, session),
                                    panel === 'DISCHARGE' ? say('Discharged. Bed released.', 'छुट्टी दी। बिस्तर ख़ाली हुआ।', 'डिस्चार्ज दिला. खाट रिकामी झाली.') : say('Note added', 'नोट जोड़ा गया', 'नोंद जोडली')
                                );
                                if (ok) setNoteText('');
                            }}
                        >
                            {panel === 'DISCHARGE' ? say('Discharge patient', 'मरीज़ को छुट्टी दें', 'रुग्णाला डिस्चार्ज द्या') : say('Save note', 'नोट सहेजें', 'नोंद जतन करा')}
                        </button>
                    }
                >
                    <Field
                        label={panel === 'DISCHARGE' ? say('Discharge summary and advice', 'डिस्चार्ज सारांश और सलाह', 'डिस्चार्ज सारांश व सल्ला') : say('Treatment given, response and plan', 'उपचार, प्रतिक्रिया और योजना', 'दिलेले उपचार, प्रतिसाद व योजना')}
                        optional={panel === 'DISCHARGE' ? say('optional', 'वैकल्पिक', 'ऐच्छिक') : undefined}
                        htmlFor={`note-${ref.id}`}
                    >
                        <textarea id={`note-${ref.id}`} rows={3} value={noteText} onChange={e => setNoteText(e.target.value)} className="input" />
                    </Field>
                </StepForm>
            )}

            {panel === 'ESCALATE_ONWARD' && (
                <StepForm
                    onCancel={cancel}
                    buttons={
                        <button
                            type="button"
                            disabled={busy || !onwardTarget || onwardReason.trim().length < 3}
                            className="btn btn-primary"
                            onClick={async () => {
                                const f = facilities.find(x => x.id === onwardTarget);
                                if (!f) return;
                                setBusy(true);
                                const result = await escalateOnward(ref.id, { id: f.id, name: f.name, type: f.type }, onwardReason, onwardPriority, session);
                                setBusy(false);
                                if (!result.ok) {
                                    setError(result.message);
                                    toast.error(result.message);
                                    return;
                                }
                                if (result.warning) toast.error(result.warning);
                                else toast.success(say(`Referred to ${shortName(f, 'en')}`, `${shortName(f, 'hi')} को रेफर किया`, `${shortName(f, 'mr')}कडे संदर्भित केले`));
                                setPanel(null);
                                onOpenReferral?.(result.value.id);
                            }}
                        >
                            {say('Create referral', 'रेफरल बनाएँ', 'संदर्भ तयार करा')}
                        </button>
                    }
                >
                    <p>{say(`New referral from ${to}, linked to this one.`, `${to} से नया रेफरल, इससे जुड़ा हुआ।`, `${to}कडून नवीन संदर्भ, याला जोडलेला.`)}</p>
                    <FacilityAvailabilityList
                        name={`onward-${ref.id}`}
                        options={onward}
                        availabilityOf={availabilityOf}
                        selectedId={onwardTarget}
                        onSelect={setOnwardTarget}
                        emptyText={say('No higher facility available.', 'उच्च स्तर का कोई केंद्र उपलब्ध नहीं।', 'वरिष्ठ संस्था उपलब्ध नाही.')}
                    />
                    <Field label={say('Reason', 'कारण', 'कारण')} htmlFor={`onward-${ref.id}`}>
                        <textarea id={`onward-${ref.id}`} rows={2} value={onwardReason} onChange={e => setOnwardReason(e.target.value)} className="input" />
                    </Field>
                    <div>
                        <p id={`onward-priority-${ref.id}`} className="label">{say('Priority', 'प्राथमिकता', 'प्राधान्य')}</p>
                        <Segmented
                            labelledBy={`onward-priority-${ref.id}`}
                            className="max-w-sm"
                            value={onwardPriority}
                            onChange={setOnwardPriority}
                            options={(['EMERGENCY', 'URGENT', 'ROUTINE'] as const).map(value => ({ value: value as TriagePriority, label: priorityWord(value, say) }))}
                        />
                    </div>
                </StepForm>
            )}

            {error && <Notice tone="danger" role="alert" className="mt-4">{error}</Notice>}
        </section>
    );
}
