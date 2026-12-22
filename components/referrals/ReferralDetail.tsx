/**
 * One referral in full: where it has got to, what this person can do next,
 * the patient, what the receiving centre has for them, the messages between
 * the two centres, and who did what when.
 *
 * Opening the referral as its receiver records that it was seen; that is what
 * tells the sender "Seen, 10:42 am".
 */

'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import CapacityCheckPanel from '@/components/capacity/CapacityCheckPanel';
import TranslatableText from '@/components/shared/TranslatableText';
import Icon from '@/components/ui/Icon';
import { Notice, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { can } from '@/lib/auth/permissions';
import { roleName } from '@/lib/auth/roleNames';
import { capacityCheck, suggestAlternatives } from '@/lib/capacity/availability';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability, useNow } from '@/lib/capacity/useAvailability';
import { wardWord } from '@/lib/capacity/words';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { useSay } from '@/lib/hooks/useSay';
import { actionWord, noteText, reasonWord, referralNumber, transportWord } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { centreFullName, centreLabel } from '@/lib/utils/facilityName';
import { clockTime, dateTime, duration, durationAgo } from '@/lib/utils/time';
import type { StaffSession } from '@/stores/authStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import ReferralActions from './ReferralActions';
import { RouteLine } from './ReferralState';

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
    return (
        <div>
            <dt>{label}</dt>
            <dd>{children}</dd>
        </div>
    );
}

export default function ReferralDetail({ referralId, session, onClose, onOpenReferral, heading: Heading = 'h2' }: {
    referralId: string;
    session: StaffSession;
    onClose?: () => void;
    onOpenReferral?: (referralId: string) => void;
    /** 'h1' where the referral is the whole page, as on a phone; 'h3' inside a pane of the two-user demo. */
    heading?: 'h1' | 'h2' | 'h3';
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const ref = useReferralStore(s => s.referrals.find(r => r.id === referralId));
    const delivery = useReferralStore(s => s.delivery[referralId]);
    const { open, comment, pushPending } = useReferralStore.getState();
    const stored = useFacilityStore(s => s.facilities);
    const facilities = stored.length ? stored : FACILITY_NETWORK;
    const availabilityOf = useAvailability();
    const now = useNow(15_000);
    const [message, setMessage] = useState('');

    // Opening a referral as its receiver is what delivers it.
    useEffect(() => {
        if (ref?.status === 'SENT') void open(ref.id, session);
    }, [ref?.id, ref?.status, session, open]);

    const derived = useMemo(() => {
        if (!ref) return null;
        const requirements = requirementsFor(wf.requirementInputOf(ref));
        const target = availabilityOf(ref.toFacilityId);
        const check = capacityCheck(requirements, target);
        const origin = facilities.find(f => f.id === ref.fromFacilityId) ?? FACILITY_NETWORK.find(f => f.id === ref.fromFacilityId);
        const declined = [ref.toFacilityId, ...(ref.routeHistory ?? []).map(h => h.facilityId)];
        const alternatives = origin ? suggestAlternatives(requirements, origin, facilities, availabilityOf, declined) : [];
        return { requirements, target, check, alternatives };
    }, [ref, facilities, availabilityOf]);

    const closeButton = onClose && (
        <button type="button" onClick={onClose} aria-label={say('Close', 'बंद करें', 'बंद करा')} className="touch-target -my-1 -mr-2 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded hover:bg-bar-dark hover:text-on-bar">
            <Icon name="close" className="h-5 w-5" />
        </button>
    );

    if (!ref || !derived) {
        return (
            <div className="box flex items-start justify-between gap-4 p-4">
                <p>{say('Referral not found on this device.', 'यह रेफरल इस डिवाइस पर नहीं मिला।', 'हा संदर्भ या उपकरणावर आढळला नाही.')}</p>
                {closeButton}
            </div>
        );
    }
    if (!wf.canViewReferral({ role: session.role, facilityId: session.facilityId }, ref)) {
        return (
            <div className="box flex items-start justify-between gap-4 p-4">
                <p>{say('Access not permitted. This referral is between two other facilities.', 'पहुँच की अनुमति नहीं। यह रेफरल दो अन्य केंद्रों के बीच है।', 'प्रवेशास परवानगी नाही. हा संदर्भ इतर दोन संस्थांमधील आहे.')}</p>
                {closeButton}
            </div>
        );
    }

    const { check, alternatives, target, requirements } = derived;
    // The parts under the referral's own heading.
    const level = Heading === 'h1' ? 2 : 3;
    const from = centreLabel(ref.fromFacilityId, ref.fromFacilityName, language);
    const to = centreLabel(ref.toFacilityId, ref.toFacilityName, language);
    const toFacility = facilities.find(f => f.id === ref.toFacilityId);
    const receiverSide = session.facilityId === ref.toFacilityId;
    const senderSide = session.facilityId === ref.fromFacilityId;
    const canReroute = can(session.role, 'referral:create');
    const held = ref.reservation?.state === 'HELD' && (ref.status === 'PATIENT_ARRIVED' || Date.parse(ref.reservation.expiresAt) > now);
    const sex = say(ref.patientGender === 'F' ? 'female' : ref.patientGender === 'M' ? 'male' : 'other', ref.patientGender === 'F' ? 'महिला' : ref.patientGender === 'M' ? 'पुरुष' : 'अन्य', ref.patientGender === 'F' ? 'स्त्री' : ref.patientGender === 'M' ? 'पुरुष' : 'इतर');
    const departed = ref.inTransitAt ? durationAgo(now - Date.parse(String(ref.inTransitAt)), language) : '';
    const tel = (phone: string) => <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="link tnum">{phone}</a>;

    const v = ref.vitalsAtReferral;
    const vitals = v && [
        v.spo2 ? `SpO2 ${v.spo2}%` : '',
        v.heartRate ? say(`pulse ${v.heartRate}`, `नाड़ी ${v.heartRate}`, `नाडी ${v.heartRate}`) : '',
        v.bloodPressure ? say(`BP ${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}`, `बीपी ${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}`, `बीपी ${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}`) : '',
        v.respiratoryRate ? say(`RR ${v.respiratoryRate}/min`, `श्वसन दर ${v.respiratoryRate}/मि.`, `श्वसन दर ${v.respiratoryRate}/मि.`) : '',
        v.temperature ? say(`temp. ${v.temperature}°F`, `तापमान ${v.temperature}°F`, `तापमान ${v.temperature}°F`) : '',
        v.isPregnant ? (v.gestationalWeeks ? say(`${v.gestationalWeeks} weeks pregnant`, `${v.gestationalWeeks} सप्ताह गर्भवती`, `${v.gestationalWeeks} आठवडे गरोदर`) : say('pregnant', 'गर्भवती', 'गरोदर')) : '',
    ].filter(Boolean).join(', ');

    const bed = ref.reservation;
    const bedName = bed && say(`${wardWord(bed.ward, 'en')} bed`, `${wardWord(bed.ward, 'hi')} बिस्तर`, `${wardWord(bed.ward, 'mr')} खाट`);
    const bedLine = bed && (
        bed.state === 'HELD' && held && ref.status === 'ACCEPTED'
            ? say(`${bedName} reserved until ${clockTime(bed.expiresAt, language)} (${duration(Date.parse(bed.expiresAt) - now, language)} remaining)`, `${bedName} ${clockTime(bed.expiresAt, language)} तक आरक्षित (${duration(Date.parse(bed.expiresAt) - now, language)} शेष)`, `${bedName} ${clockTime(bed.expiresAt, language)} पर्यंत राखीव (${duration(Date.parse(bed.expiresAt) - now, language)} शिल्लक)`)
            : bed.state === 'HELD' && held
              ? say(`${bedName} reserved`, `${bedName} आरक्षित`, `${bedName} राखीव`)
              : bed.state === 'HELD'
                ? say('Reservation expired', 'आरक्षण समाप्त', 'राखीव मुदत संपली')
                : bed.state === 'OCCUPIED'
                  ? say(`${bedName}, occupied`, `${bedName}, भरा`, `${bedName}, भरलेली`)
                  : bed.releaseReason === 'EXPIRED'
                    ? say(`Released at ${clockTime(bed.releasedAt, language)}, patient not arrived`, `${clockTime(bed.releasedAt, language)} बजे छोड़ा गया, मरीज़ नहीं पहुँचा`, `${clockTime(bed.releasedAt, language)} वाजता सोडली, रुग्ण पोहोचला नाही`)
                    : say(`Released at ${clockTime(bed.releasedAt, language)}`, `${clockTime(bed.releasedAt, language)} बजे छोड़ा गया`, `${clockTime(bed.releasedAt, language)} वाजता सोडली`)
    );

    return (
        <article aria-label={say(`Referral for ${ref.patientName}`, `${ref.patientName} का रेफरल`, `${ref.patientName} यांचा संदर्भ`)} className="space-y-5 [.stacked_&]:space-y-3">
            <section className="box">
                <div className="box-head !flex-nowrap">
                    <Heading className="!text-lg !leading-snug">
                        {ref.patientName}<span className="font-normal">, {ref.patientAge}, {sex}</span>
                    </Heading>
                    {closeButton}
                </div>
                <div className="box-body space-y-4">
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <PriorityTag priority={ref.priority} />
                        {say(`${from} to ${to}`, `${from} से ${to}`, `${from} ते ${to}`)}
                    </p>

                    <RouteLine referral={ref} />

                    {ref.status === 'CREATED' && (
                        <Notice tone="attention" role="status">
                            <p className="font-semibold">{say('Not sent. Saved on this device only.', 'भेजा नहीं गया। केवल इस डिवाइस पर सहेजा है।', 'पाठवले नाही. फक्त या उपकरणावर जतन केले आहे.')}</p>
                            <p>
                                {delivery?.status === 'REFUSED'
                                    ? say(`Refused by the network: ${delivery.reason}.`, `नेटवर्क ने अस्वीकार किया: ${delivery.reason}।`, `नेटवर्कने नाकारले: ${delivery.reason}.`)
                                    : say('Will be sent automatically when online.', 'ऑनलाइन होने पर अपने आप भेजा जाएगा।', 'ऑनलाइन झाल्यावर आपोआप पाठवले जाईल.')}
                                {ref.priority === 'EMERGENCY' && ` ${say('Emergency: inform by phone now.', 'आपातकाल: अभी फ़ोन से सूचित करें।', 'आणीबाणी: आत्ताच फोनवर कळवा.')}`}
                            </p>
                            <div className="mt-3 flex flex-wrap gap-2">
                                {toFacility?.contact && (
                                    <a href={`tel:${toFacility.contact.replace(/[^\d+]/g, '')}`} className="btn btn-primary btn-sm">
                                        <Icon name="phone" className="h-4 w-4" />
                                        {say(`Call ${to}`, `${to} को कॉल करें`, `${to}ला कॉल करा`)}
                                    </a>
                                )}
                                <button type="button" className="btn btn-sm" onClick={() => void pushPending()}>{say('Send again', 'फिर भेजें', 'पुन्हा पाठवा')}</button>
                            </div>
                        </Notice>
                    )}
                    {ref.escalation && (ref.status === 'SENT' || ref.status === 'DELIVERED') && (
                        <Notice tone="danger" role="alert">
                            <p className="font-semibold">
                                {say(`Emergency not acknowledged. Escalated to the District Health Officer at ${clockTime(ref.escalation.firstAt, language)}.`, `आपातकालीन रेफरल की पावती नहीं मिली। ${clockTime(ref.escalation.firstAt, language)} बजे जिला स्वास्थ्य अधिकारी को भेजा गया।`, `आपत्कालीन संदर्भाची पोच नाही. ${clockTime(ref.escalation.firstAt, language)} वाजता जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग.`)}
                            </p>
                        </Notice>
                    )}
                    {ref.rejection && ref.status === 'REJECTED' && (
                        <Notice tone="danger">
                            <p className="font-semibold">{centreLabel(ref.rejection.facilityId, ref.rejection.facilityName, language)}: {reasonWord(ref.rejection.code, language)}</p>
                            {ref.rejection.detail && <p>{ref.rejection.detail}</p>}
                            <p>{ref.rejection.byName}, {clockTime(ref.rejection.at, language)}</p>
                            {!canReroute && senderSide && <p className="mt-1">{say('Another facility is to be selected by staff authorised to refer.', 'रेफर करने के लिए अधिकृत कर्मचारी दूसरा केंद्र चुनें।', 'संदर्भित करण्यास अधिकृत कर्मचाऱ्यांनी दुसरी संस्था निवडावी.')}</p>}
                            {receiverSide && <p className="mt-1">{say(`${from} will select another facility.`, `${from} दूसरा केंद्र चुनेगा।`, `${from} दुसरी संस्था निवडेल.`)}</p>}
                        </Notice>
                    )}

                    <ReferralActions
                        referral={ref}
                        session={session}
                        now={now}
                        requirements={requirements}
                        target={target}
                        check={check}
                        alternatives={alternatives}
                        availabilityOf={availabilityOf}
                        facilities={facilities}
                        onOpenReferral={onOpenReferral}
                    />

                    <dl className="facts [.stacked_&]:[--facts:6.5rem]">
                        <Fact label={say('Reason', 'कारण', 'कारण')}>
                            <TranslatableText text={ref.reason} />
                            {ref.clinicalSummary && <TranslatableText text={ref.clinicalSummary} className="mt-1 text-ink-2" />}
                        </Fact>
                        {vitals && <Fact label={say('Vital signs', 'जाँच के आँकड़े', 'तपासणीचे आकडे')}><span className="tnum">{vitals}</span></Fact>}
                        <Fact label={say('From', 'कहाँ से', 'कोठून')}>{centreFullName(ref.fromFacilityId, ref.fromFacilityName, language)}<span className="block text-sm text-ink-2">{ref.referredBy}, {dateTime(ref.referredAt, language)}</span></Fact>
                        <Fact label={say('To', 'कहाँ', 'कोठे')}>
                            {centreFullName(ref.toFacilityId, ref.toFacilityName, language)}{toFacility?.contact && <>, {tel(toFacility.contact)}</>}
                            {(ref.routeHistory?.length ?? 0) > 0 && (
                                <span className="block text-sm text-ink-2">
                                    {say('Declined by', 'अस्वीकार', 'नाकारले')}: {ref.routeHistory!.map(h => `${centreLabel(h.facilityId, h.facilityName, language)} (${reasonWord(h.code, language)}${h.detail ? `, ${h.detail}` : ''})`).join('; ')}
                                </span>
                            )}
                        </Fact>
                        <Fact label={say('Transport', 'वाहन', 'वाहतूक')}>
                            {transportWord(ref.transportMode, language)}{ref.ambulanceVehicleNo && <span className="tnum">, {ref.ambulanceVehicleNo}</span>}
                            {ref.inTransitAt && ref.status === 'ACCEPTED' && (
                                <span className="block text-sm text-ink-2">
                                    {say(`Departed ${departed}`, `${departed} रवाना`, `${departed} निघाले`)}
                                    {typeof ref.etaMinutes === 'number' && say(`, estimated ${ref.etaMinutes} min`, `, अनुमानित ${ref.etaMinutes} मिनट`, `, अंदाजे ${ref.etaMinutes} मिनिटे`)}
                                </span>
                            )}
                        </Fact>
                        {bed && (
                            <Fact label={say('Bed', 'बिस्तर', 'खाट')}>
                                {bedLine}
                                {(bed.state === 'HELD' || bed.state === 'OCCUPIED') && bed.handoverInstructions && <span className="block text-sm text-ink-2">{bed.handoverInstructions}</span>}
                            </Fact>
                        )}
                        {ref.capacityOverride && (
                            <Fact label={say('Override', 'विशेष स्वीकृति', 'विशेष स्वीकृती')}>{ref.capacityOverride.reason}<span className="block text-sm text-ink-2">{ref.capacityOverride.byName}</span></Fact>
                        )}
                        {ref.parentReferralId && (
                            <Fact label={say('Earlier referral', 'पिछला रेफरल', 'आधीचा संदर्भ')}><button type="button" className="btn-text" onClick={() => onOpenReferral?.(ref.parentReferralId!)}>{say('View', 'देखें', 'पहा')}</button></Fact>
                        )}
                        {ref.onwardReferralId && (
                            <Fact label={say('Onward referral', 'आगे का रेफरल', 'पुढील संदर्भ')}><button type="button" className="btn-text" onClick={() => onOpenReferral?.(ref.onwardReferralId!)}>{say('View', 'देखें', 'पहा')}</button></Fact>
                        )}
                        <Fact label={say('Referral No.', 'रेफरल क्र.', 'संदर्भ क्र.')}><span className="tnum">{referralNumber(ref.id)}</span></Fact>
                    </dl>
                </div>
            </section>

            {(wf.phaseOf(ref.status) === 'AWAITING' || (ref.status === 'ACCEPTED' && !held)) && ref.status !== 'CREATED' && (
                <CapacityCheckPanel check={check} at={target} facilityName={to} level={level} />
            )}

            {(ref.treatmentNotes?.length ?? 0) > 0 && (
                <Section side level={level} title={say('Treatment notes', 'उपचार नोट', 'उपचाराच्या नोंदी')}>
                    <ul className="rows">
                        {ref.treatmentNotes!.map(n => (
                            <li key={n.id}>
                                <p>{n.text}</p>
                                <p className="text-sm text-ink-2">{n.actor.name}, {dateTime(n.at, language)}</p>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}

            <Section side level={level} title={say('Messages', 'संदेश', 'संदेश')}>
                {ref.comments.length > 0 && (
                    <ul className={`rows ${can(session.role, 'referral:comment') ? 'mb-4' : ''}`}>
                        {ref.comments.map(c => (
                            <li key={c.id}>
                                <TranslatableText text={c.text} />
                                <p className="text-sm text-ink-2">
                                    {c.actor.userId === session.userId ? say('You', 'आप', 'तुम्ही') : c.actor.name}
                                    {c.actor.facilityId && c.actor.facilityName && `, ${centreLabel(c.actor.facilityId, c.actor.facilityName, language)}`}, {dateTime(c.at, language)}
                                </p>
                            </li>
                        ))}
                    </ul>
                )}
                {can(session.role, 'referral:comment') ? (
                    <form
                        className="flex"
                        onSubmit={async e => {
                            e.preventDefault();
                            if (!message.trim()) return;
                            const result = await comment(ref.id, message, session);
                            if (!result.ok) toast.error(result.message);
                            else setMessage('');
                        }}
                    >
                        <input
                            value={message}
                            onChange={e => setMessage(e.target.value)}
                            className="input rounded-r-none"
                            aria-label={say('Message', 'संदेश', 'संदेश')}
                            placeholder={receiverSide ? say(`Message to ${from}`, `${from} को संदेश`, `${from}ला संदेश`) : say(`Message to ${to}`, `${to} को संदेश`, `${to}ला संदेश`)}
                        />
                        <button type="submit" className="btn -ml-px rounded-l-none" disabled={!message.trim()}>{say('Send', 'भेजें', 'पाठवा')}</button>
                    </form>
                ) : ref.comments.length === 0 && <p className="text-ink-2">{say('No messages.', 'कोई संदेश नहीं।', 'संदेश नाहीत.')}</p>}
            </Section>

            <Section side level={level} title={say('Referral history', 'रेफरल इतिहास', 'संदर्भाचा इतिहास')}>
                <table className="table">
                    <thead>
                        <tr>
                            <th scope="col" className="w-24 sm:w-40 [.stacked_&]:w-24">{say('Time', 'समय', 'वेळ')}</th>
                            <th scope="col">{say('Particulars', 'विवरण', 'तपशील')}</th>
                            <th scope="col" className="w-2/5 max-sm:hidden [.stacked_&]:hidden">{say('Staff', 'कर्मचारी', 'कर्मचारी')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {ref.timeline.map(e => {
                            const alarm = e.action === 'EMERGENCY_ESCALATION' || e.action === 'REJECT';
                            const by = e.actor.role === 'SYSTEM' ? '' : `${e.actor.name}, ${roleName(e.actor.role, language)}${e.actor.facilityName ? `, ${centreLabel(e.actor.facilityId, e.actor.facilityName, language)}` : ''}`;
                            return (
                                <tr key={e.id}>
                                    <td className="tnum">{dateTime(e.at, language)}</td>
                                    <td>
                                        <span className={`font-semibold ${alarm ? 'text-red' : ''}`}>{actionWord(e.action, language)}</span>
                                        {noteText(e, language) && <span className="block">{noteText(e, language)}</span>}
                                        {by && <span className="block text-ink-2 sm:hidden [.stacked_&]:block">{by}</span>}
                                    </td>
                                    <td className="max-sm:hidden [.stacked_&]:hidden">{by || say('System', 'सिस्टम', 'प्रणाली')}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </Section>
        </article>
    );
}
