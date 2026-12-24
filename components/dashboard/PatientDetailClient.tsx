/**
 * One patient's record: how they were when last registered, everything
 * recorded since, their referrals, and who they are.
 *
 * The id comes from the address: /record?id=… for any patient, or
 * /dashboard/<id> for the few pages made at build time. Only the first works
 * for a patient registered while the app is running, because the site is
 * exported as files (`output: 'export'`).
 */

'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import FromTo from '@/components/referrals/FromTo';
import { stateNote } from '@/components/referrals/ReferralState';
import { consentSummary } from '@/components/shared/DataConsentFields';
import ExportRecord from '@/components/shared/ExportRecord';
import QRWristband from '@/components/shared/QRWristband';
import Readings from '@/components/shared/Readings';
import RecordConsent from '@/components/shared/RecordConsent';
import Dialog from '@/components/ui/Dialog';
import { Empty, Facts, Page, PageHead, Section } from '@/components/ui/Page';
import { Tag, TriageTag } from '@/components/ui/Tag';
import { patientTimeline } from '@/lib/analytics/patientTimeline';
import { can, canAccessRoute, isDistrictWide, ROLE_HOME } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { riskName } from '@/lib/care/riskNames';
import { consentStatus } from '@/lib/consent/dataConsent';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { getPatient } from '@/lib/db';
import { useSay } from '@/lib/hooks/useSay';
import { statusWord } from '@/lib/referrals/words';
import { centreLabel } from '@/lib/utils/facilityName';
import { recordNumber } from '@/lib/utils/recordNumber';
import { clockTime, dateTime, fullDate } from '@/lib/utils/time';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { Patient } from '@/types/patient';

export default function PatientDetailClient() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const params = useParams();
    const searchParams = useSearchParams();
    const session = useSession();
    const { patients, loadPatients } = usePatientStore();
    const referrals = useReferralStore(s => s.referrals);
    const diagnostics = useFacilityStore(s => s.diagnostics);
    const facilities = useFacilities();
    const loadFacilityData = useFacilityStore(s => s.loadAll);
    const [patient, setPatient] = useState<Patient | null>(null);
    const [status, setStatus] = useState<'loading' | 'found' | 'not-found'>('loading');
    const [dialog, setDialog] = useState<'wristband' | 'export' | 'consent' | null>(null);
    const home = session ? ROLE_HOME[session.role] : '/';
    const patientId = (params?.id as string | undefined) || searchParams.get('id') || '';

    // Opened by its address, the page has no records in memory yet.
    useEffect(() => {
        if (patients.length === 0) void loadPatients();
    }, [patients.length, loadPatients]);
    useEffect(() => {
        void loadFacilityData();
    }, [loadFacilityData]);

    useEffect(() => {
        let current = true;
        if (!patientId) {
            setStatus('not-found');
            return;
        }
        const loaded = patients.find(p => p.id === patientId);
        if (loaded) {
            setPatient(loaded);
            setStatus('found');
            return;
        }
        setStatus('loading');
        getPatient(patientId)
            .then(p => {
                if (!current) return;
                if (p) setPatient(p);
                setStatus(p ? 'found' : 'not-found');
            })
            .catch(() => {
                if (current) setStatus('not-found');
            });
        return () => {
            current = false;
        };
    }, [patientId, patients]);

    if (status === 'loading' || (!patient && status !== 'not-found')) {
        return <Page><p role="status" className="text-ink-2">{say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</p></Page>;
    }

    if (!patient) {
        return (
            <Page>
                <PageHead title={say('Record not found', 'रिकॉर्ड नहीं मिला', 'नोंद आढळली नाही')} />
                <div className="box max-w-[48rem] space-y-4 p-5">
                    <p>
                        {patientId
                            ? say(`No record numbered ${patientId} on this device. Records made on other devices are received when both are online.`, `इस डिवाइस पर ${patientId} नंबर का रिकॉर्ड नहीं है। दूसरे डिवाइस के रिकॉर्ड दोनों के ऑनलाइन होने पर मिलते हैं।`, `या उपकरणावर ${patientId} क्रमांकाची नोंद नाही. इतर उपकरणांवरील नोंदी दोन्ही ऑनलाइन असताना मिळतात.`)
                            : say('No patient number in the address.', 'पते में मरीज़ का नंबर नहीं है।', 'पत्त्यात रुग्णाचा क्रमांक नाही.')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Link href={home} className="btn btn-primary">{say('My work', 'मेरा काम', 'माझे काम')}</Link>
                        {canAccessRoute(session?.role ?? null, '/opd') && <Link href="/opd" className="btn">{say('OPD registration', 'ओपीडी पंजीकरण', 'ओपीडी नोंदणी')}</Link>}
                    </div>
                </div>
            </Page>
        );
    }

    // A patient belongs to the centre that registered them, and to any centre a
    // referral has taken them to or from. Everyone else is refused: a link to a
    // record is not a way round that.
    const patientReferrals = referrals
        .filter(r => r.patientId === patient.id)
        .sort((a, b) => new Date(b.referredAt).getTime() - new Date(a.referredAt).getTime());
    const involved = new Set<string>([
        ...(patient.registeredAtFacilityId ? [patient.registeredAtFacilityId] : []),
        ...patientReferrals.flatMap(r => [r.fromFacilityId, r.toFacilityId]),
        ...(patient.visits ?? []).map(v => v.facilityId),
    ]);
    if (!isDistrictWide(session?.role ?? null) && !(session?.facilityId && involved.has(session.facilityId))) {
        const mine = session?.facilityId ? centreLabel(session.facilityId, session.facilityName ?? '', language) : say('this facility', 'इस केंद्र', 'या संस्थे');
        return (
            <Page>
                <PageHead title={say('Access not permitted', 'पहुँच की अनुमति नहीं', 'प्रवेशास परवानगी नाही')} />
                <div className="box max-w-[48rem] space-y-4 p-5">
                    <p>{say(
                        `Records are open to the facilities treating the patient and to district officers. This patient is not registered at ${mine}, or referred to or from it.`,
                        `रिकॉर्ड इलाज करने वाले केंद्रों और जिला अधिकारियों के लिए खुला है। यह मरीज़ ${mine} पर पंजीकृत नहीं है, और न वहाँ से या वहाँ रेफर हुआ है।`,
                        `नोंद उपचार करणाऱ्या संस्था व जिल्हा अधिकाऱ्यांसाठी खुली आहे. हा रुग्ण ${mine} येथे नोंदणीकृत नाही, आणि तेथून किंवा तेथे संदर्भित झालेला नाही.`
                    )}</p>
                    <Link href={home} className="btn btn-primary">{say('My work', 'मेरा काम', 'माझे काम')}</Link>
                </div>
            </Page>
        );
    }

    const sex = patient.gender === 'F' ? say('female', 'महिला', 'स्त्री') : patient.gender === 'M' ? say('male', 'पुरुष', 'पुरुष') : say('other', 'अन्य', 'इतर');
    const timeline = patientTimeline(patient, referrals, diagnostics, language).reverse();
    const days = [...new Set(timeline.map(event => event.at.toDateString()))].map(day => timeline.filter(event => event.at.toDateString() === day));
    const registeredAt = facilityById(patient.registeredAtFacilityId, facilities);
    const risks = patient.highRiskFlags ?? [];
    const consent = consentStatus(patient);
    const due = risks.filter(flag => flag.nextFollowUpDate);
    const complaint = patient.vitals?.injuryType && patient.vitals.injuryType !== 'Not recorded' ? patient.vitals.injuryType : '';

    return (
        <Page>
            <PageHead
                title={<>{patient.name}<span className="font-normal text-ink-2">, {patient.age}, {sex}</span> <TriageTag level={patient.triageStatus} className="ml-1 align-middle" /></>}
            >
                <button type="button" onClick={() => setDialog('wristband')} className="btn">{say('Wristband', 'रिस्टबैंड', 'मनगटपट्टी')}</button>
                <button type="button" onClick={() => setDialog('export')} className="btn">{say('Export', 'निर्यात', 'निर्यात')}</button>
            </PageHead>

            <Section main title={say('Patient details', 'मरीज़ का विवरण', 'रुग्णाचा तपशील')} aside={<span className="tnum">{say('Registration no.', 'पंजीकरण सं.', 'नोंदणी क्र.')} {recordNumber(patient.id)}</span>} className="mb-5">
                <Facts
                    className="[--facts:9.5rem] max-sm:[--facts:7.5rem] md:grid md:grid-cols-2 md:[&>div:nth-last-child(2)]:border-b-0"
                    items={[
                        [say('Village', 'गाँव', 'गाव'), [patient.village, patient.tehsil].filter(Boolean).join(', ') || say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')],
                        [say('Phone number', 'फ़ोन नंबर', 'फोन क्रमांक'), patient.phone ? <a key="phone" href={`tel:${patient.phone.replace(/[^\d+]/g, '')}`} className="link tnum">{patient.phone}</a> : say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')],
                        [say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक'), patient.abhaId ? <span key="abha" className="tnum">{patient.abhaId}</span> : say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')],
                        [say('Risk factors', 'जोखिम कारक', 'जोखीम घटक'), [...new Set(risks.map(flag => riskName(flag.type, language)))].join(', ') || say('Nil', 'शून्य', 'नाही')],
                        [say('Registered by', 'पंजीकरणकर्ता', 'नोंदणी करणारे'), [patient.chw_name, registeredAt && centreLabel(registeredAt.id, registeredAt.name, language)].filter(Boolean).join(', ') || say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')],
                        [say('Consent', 'सहमति', 'संमती'), patient.dataConsent && consent === 'RECORDED' ? consentSummary(patient.dataConsent, language) : (
                            <div key="consent" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                                <span>
                                    <Tag className="tag-yellow mr-2">{say('Pending', 'लंबित', 'प्रलंबित')}</Tag>
                                    {consent === 'PENDING' && say('Emergency registration', 'आपातकालीन पंजीकरण', 'आपत्कालीन नोंदणी')}
                                </span>
                                {session && can(session.role, 'patient:register') && (
                                    <button type="button" onClick={() => setDialog('consent')} className="btn btn-sm">{say('Record consent', 'सहमति दर्ज करें', 'संमती नोंदवा')}</button>
                                )}
                            </div>
                        )],
                    ]}
                />
            </Section>

            <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
                <div className="min-w-0 space-y-5">
                    <Section title={say('Vital signs', 'जाँच के आँकड़े', 'तपासणीचे आकडे')} aside={say(`At registration, ${dateTime(patient.timestamp, language)}`, `पंजीकरण के समय, ${dateTime(patient.timestamp, language)}`, `नोंदणीच्या वेळी, ${dateTime(patient.timestamp, language)}`)}>
                        <Readings vitals={patient.vitals} age={patient.age} />
                        {complaint && <p className="mt-3 max-w-text"><strong className="font-semibold text-brand">{say('Chief complaint:', 'मुख्य शिकायत:', 'मुख्य तक्रार:')}</strong> {complaint}</p>}
                    </Section>
                </div>

                <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 xl:grid-cols-1">
                    <Section side title={say('Referrals', 'रेफरल', 'संदर्भ सेवा')}>
                        {patientReferrals.length === 0 ? <Empty>{say('Nil', 'शून्य', 'नाहीत')}</Empty> : (
                            <ul className="rows text-sm">
                                {patientReferrals.map(r => ({ r, note: stateNote(r, Date.now(), say, language) })).map(({ r, note }) => (
                                    <li key={r.id}>
                                        <FromTo from={centreLabel(r.fromFacilityId, r.fromFacilityName, language)} to={centreLabel(r.toFacilityId, r.toFacilityName, language)} emergency={r.priority === 'EMERGENCY'} />
                                        <p className="mt-1.5">
                                            <Link href={`/referrals?id=${encodeURIComponent(r.id)}`} className="link font-medium">{statusWord(r.status, language)}</Link>
                                            {note.text && <span className={`block ${note.urgent ? 'font-semibold text-red' : ''}`}>{note.text}</span>}
                                            <span className="block text-ink-2">{say('Referred', 'रेफर', 'संदर्भित')}: {dateTime(r.referredAt, language)}</span>
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>

                    {due.length > 0 && (
                        <Section side title={say('Follow-up due', 'फॉलो-अप देय', 'पाठपुरावा देय')}>
                            <dl className="rows text-sm">
                                {due.map((flag, i) => (
                                    <div key={i} className="flex items-baseline justify-between gap-4">
                                        <dt>{riskName(flag.type, language)}</dt>
                                        <dd className="tnum shrink-0 font-semibold">{fullDate(flag.nextFollowUpDate, language)}</dd>
                                    </div>
                                ))}
                            </dl>
                        </Section>
                    )}
                </div>
            </div>

            <Section
                className="mt-5"
                title={say('Case history', 'रोग इतिहास', 'रुग्ण इतिहास')}
                aside={!patient.isSynced && say('Upload to the district service pending', 'जिला सेवा को भेजना बाक़ी', 'जिल्हा सेवेकडे पाठवणे बाकी')}
            >
                {timeline.length === 0 ? <Empty>{say('No entries.', 'कोई प्रविष्टि नहीं।', 'नोंदी नाहीत.')}</Empty> : (
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col">{say('Time', 'समय', 'वेळ')}</th>
                                <th scope="col">{say('Particulars', 'विवरण', 'तपशील')}</th>
                                <th scope="col" className="max-sm:hidden">{say('Staff', 'कर्मचारी', 'कर्मचारी')}</th>
                            </tr>
                        </thead>
                        {days.map(events => (
                            <tbody key={events[0].at.toDateString()}>
                                <tr><th scope="rowgroup" colSpan={3}>{fullDate(events[0].at, language)}</th></tr>
                                {events.map((event, i) => (
                                    <tr key={`${event.kind}-${event.at.getTime()}-${i}`}>
                                        <td className="tnum w-24 whitespace-nowrap text-ink-2">{clockTime(event.at, language)}</td>
                                        <td>
                                            <span className={`block font-semibold ${event.alarm ? 'text-red' : ''}`}>{event.title}</span>
                                            {event.detail && <span className="block text-ink-2">{event.detail}</span>}
                                            {event.actor && <span className="block text-ink-2 sm:hidden">{event.actor}</span>}
                                        </td>
                                        <td className="w-48 text-ink-2 max-sm:hidden">{event.actor}</td>
                                    </tr>
                                ))}
                            </tbody>
                        ))}
                    </table>
                )}
            </Section>

            {dialog === 'wristband' && (
                <Dialog title={say('Wristband', 'रिस्टबैंड', 'मनगटपट्टी')} onClose={() => setDialog(null)}>
                    <QRWristband patient={patient} />
                </Dialog>
            )}
            {dialog === 'export' && <ExportRecord patient={patient} onClose={() => setDialog(null)} />}
            {dialog === 'consent' && session && <RecordConsent patient={patient} session={session} onSaved={setPatient} onClose={() => setDialog(null)} />}
        </Page>
    );
}
