/**
 * The OPD queue at the signed-in officer's own centre: who is with the doctor,
 * who is next, and who has been seen. The waiting-room screen shows the same
 * queue without anyone's surname or priority.
 */

'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import WaitingRoomScreen from '@/components/opd/WaitingRoomScreen';
import { Empty, Page, PageHead, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { clinicWord, slotWord } from '@/lib/appointments/words';
import { can, canAccessRoute } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { shortName } from '@/lib/data/levels';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { minutesWaiting, queueStats } from '@/lib/queue/stats';
import { onePress } from '@/lib/utils/onePress';
import { clockTime } from '@/lib/utils/time';
import { useAppointmentStore } from '@/stores/appointmentStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useQueueStore } from '@/stores/queueStore';
import type { Appointment } from '@/types/appointment';

const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const RANK = { EMERGENCY: 0, URGENT: 1, SEMI_URGENT: 2, ROUTINE: 3 } as const;
const press = onePress();

export default function QueuePage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { queue, currentServing, isLoading, loadQueue, callNext, prioritizeEntry, updateEntryStatus, selectedFacilityId, setSelectedFacilityId } = useQueueStore();
    const { appointments, loadAppointments, convertToToken } = useAppointmentStore();
    const { patients, loadPatients } = usePatientStore();

    const session = useSession();
    useEffect(() => {
        if (session?.facilityId && session.facilityId !== selectedFacilityId) setSelectedFacilityId(session.facilityId);
    }, [session?.facilityId, selectedFacilityId, setSelectedFacilityId]);
    const facility = facilityById(selectedFacilityId, useFacilities());
    // The doctor a called token is recorded against: the signed-in officer when
    // they are a doctor, otherwise nobody. Never a name made up for the record.
    const callingDoctor = session && (session.role === 'MO' || session.role === 'SPECIALIST') ? session.name : undefined;
    const seesRecords = session !== null && can(session.role, 'patient:view');
    const nameOf = (entry: { patientId: string; patientName: string }) =>
        seesRecords ? <Link href={`/record?id=${encodeURIComponent(entry.patientId)}`} className="link">{entry.patientName}</Link> : entry.patientName;

    const [now, setNow] = useState(() => new Date());
    const [onScreen, setOnScreen] = useState(false);

    useEffect(() => {
        void loadQueue();
        void loadAppointments();
        void loadPatients();
        const timer = setInterval(() => setNow(new Date()), 20_000);
        return () => clearInterval(timer);
    }, [loadQueue, loadAppointments, loadPatients]);

    const showOnScreen = () => {
        setOnScreen(true);
        // Full screen needs the click's own permission, so it is asked for here.
        // Refused (an iframe, a kiosk browser) the display still fills the window.
        void document.documentElement.requestFullscreen?.().catch(() => {});
    };

    const waiting = queue
        .filter(q => q.status === 'WAITING')
        .sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.sequence - b.sequence);
    const seen = queue
        .filter(q => q.status === 'COMPLETED')
        .sort((a, b) => Date.parse(String(b.completedAt ?? 0)) - Date.parse(String(a.completedAt ?? 0)));
    const stats = queueStats(queue, now);

    // Confirmed appointments due today: each becomes a token when the patient arrives.
    const booked = appointments.filter(a => a.facilityId === selectedFacilityId && a.status === 'CONFIRMED' && a.requestedDate <= todayISO());
    const checkIn = async (a: Appointment) => {
        const p = patients.find(x => x.id === a.patientId);
        if (await convertToToken(a, { age: p?.age, gender: p?.gender })) await loadQueue();
    };

    const minutes = (m: number | null) => (m === null ? say('Nil', 'शून्य', 'नाही') : say(`${m} min`, `${m} मिनट`, `${m} मिनिटे`));

    if (onScreen && facility) {
        return <WaitingRoomScreen facility={facility} serving={currentServing} waiting={waiting} onClose={() => setOnScreen(false)} />;
    }

    return (
        <Page>
            <PageHead title={say('OPD queue', 'ओपीडी कतार', 'ओपीडी रांग')} note={facility && shortName(facility, language)}>
                <button type="button" onClick={showOnScreen} className="btn">{say('Waiting room display', 'प्रतीक्षालय डिस्प्ले', 'प्रतीक्षालय फलक')}</button>
            </PageHead>

            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
                <div className="min-w-0 space-y-6">
                    <Section main id="with-doctor" title={say('In consultation', 'परामर्श जारी', 'तपासणी सुरू')}>
                        {currentServing ? (
                            <div className="flex flex-wrap items-center gap-x-7 gap-y-1">
                                <p className="tnum text-4xl font-bold text-brand">{currentServing.tokenNumber}</p>
                                <div className="min-w-0 flex-1 basis-60">
                                    <p className="text-lg font-semibold">
                                        {nameOf(currentServing)}
                                        {currentServing.patientAge > 0 && <span className="font-normal text-ink-2">, {currentServing.patientAge}</span>}
                                    </p>
                                    <p className="text-sm text-ink-2">{currentServing.chiefComplaint}</p>
                                </div>
                            </div>
                        ) : (
                            <p>{say('No patient in consultation.', 'परामर्श में कोई मरीज़ नहीं।', 'तपासणीत रुग्ण नाही.')}</p>
                        )}
                        <div className="mt-4 grid gap-2 sm:flex sm:flex-wrap">
                            <button type="button" disabled={waiting.length === 0} onClick={() => press(() => callNext(callingDoctor))} className="btn btn-primary btn-lg">
                                {waiting.length > 0
                                    ? say(`Call next token: ${waiting[0].tokenNumber}`, `अगला टोकन बुलाएँ: ${waiting[0].tokenNumber}`, `पुढील टोकन बोलवा: ${waiting[0].tokenNumber}`)
                                    : say('Call next token', 'अगला टोकन बुलाएँ', 'पुढील टोकन बोलवा')}
                            </button>
                            {currentServing && (
                                <button type="button" onClick={() => press(() => updateEntryStatus(currentServing.id, 'COMPLETED'))} className="btn btn-lg">{say('Complete consultation', 'परामर्श पूर्ण', 'तपासणी पूर्ण')}</button>
                            )}
                        </div>
                    </Section>

                    <Section id="waiting" title={say('Waiting list', 'प्रतीक्षा सूची', 'प्रतीक्षा यादी')} aside={say(`Total: ${waiting.length}`, `कुल: ${waiting.length}`, `एकूण: ${waiting.length}`)}>
                        {waiting.length === 0 ? (
                            <Empty>{isLoading ? say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.') : say('No patients waiting.', 'प्रतीक्षा में कोई मरीज़ नहीं।', 'प्रतीक्षेत रुग्ण नाहीत.')}</Empty>
                        ) : (
                            <table className="table">
                                <thead>
                                    <tr>
                                        <th scope="col" className="w-20">{say('Token', 'टोकन', 'टोकन')}</th>
                                        <th scope="col">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                        <th scope="col" className="w-28 max-sm:hidden">{say('Priority', 'प्राथमिकता', 'प्राधान्य')}</th>
                                        <th scope="col" className="num w-32 max-sm:hidden">{say('Waiting time', 'प्रतीक्षा समय', 'प्रतीक्षा वेळ')}</th>
                                        <th scope="col" className="w-36 max-sm:hidden">{say('Action', 'कार्रवाई', 'कृती')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {waiting.map(entry => {
                                        const change = (
                                            <>
                                                <button type="button" onClick={() => press(() => updateEntryStatus(entry.id, 'NO_SHOW'))} aria-label={say(`Absent: ${entry.patientName}`, `अनुपस्थित: ${entry.patientName}`, `अनुपस्थित: ${entry.patientName}`)} className="btn-text">{say('Absent', 'अनुपस्थित', 'अनुपस्थित')}</button>
                                                {entry.priority !== 'EMERGENCY' && (
                                                    <button type="button" onClick={() => press(() => prioritizeEntry(entry.id))} aria-label={say(`Mark emergency: ${entry.patientName}`, `आपातकालीन करें: ${entry.patientName}`, `आपत्कालीन करा: ${entry.patientName}`)} className="btn-text">{say('Mark emergency', 'आपातकालीन करें', 'आपत्कालीन करा')}</button>
                                                )}
                                            </>
                                        );
                                        return (
                                            <tr key={entry.id}>
                                                <th scope="row" className="tnum">{entry.tokenNumber}</th>
                                                <td>
                                                    <p className="flex flex-wrap items-center gap-x-2 font-semibold">{nameOf(entry)}<PriorityTag priority={entry.priority} className="sm:hidden" /></p>
                                                    <p className="text-ink-2">{entry.chiefComplaint}</p>
                                                    <p className="tnum text-ink-2 sm:hidden">{say(`Waiting ${minutes(minutesWaiting(entry, now))}`, `प्रतीक्षा ${minutes(minutesWaiting(entry, now))}`, `प्रतीक्षा ${minutes(minutesWaiting(entry, now))}`)}</p>
                                                    <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 sm:hidden">{change}</div>
                                                </td>
                                                <td className="max-sm:hidden"><PriorityTag priority={entry.priority} /></td>
                                                <td className="num max-sm:hidden">{minutes(minutesWaiting(entry, now))}</td>
                                                <td className="max-sm:hidden"><div className="flex flex-col items-start gap-y-1.5">{change}</div></td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        )}
                    </Section>
                </div>

                <div className="grid grid-cols-1 items-start gap-5 md:grid-cols-2 xl:grid-cols-1">
                    <Section side title={say('OPD summary, today', 'आज का ओपीडी सारांश', 'आजचा ओपीडी सारांश')}>
                        <dl className="rows text-sm">
                            {([
                                [say('Patients seen', 'देखे गए मरीज़', 'तपासलेले रुग्ण'), stats.consultedToday],
                                [say('Average waiting time', 'औसत प्रतीक्षा समय', 'सरासरी प्रतीक्षा वेळ'), minutes(stats.averageWaitMinutes)],
                                [say('Longest waiting time', 'अधिकतम प्रतीक्षा समय', 'कमाल प्रतीक्षा वेळ'), minutes(stats.longestWaitMinutes)],
                                [say('Doctors in OPD', 'ओपीडी में डॉक्टर', 'ओपीडीतील डॉक्टर'), stats.doctorsToday ?? say('Nil', 'शून्य', 'नाही')],
                            ] as const).map(([label, value]) => (
                                <div key={label} className="flex items-baseline justify-between gap-4">
                                    <dt>{label}</dt>
                                    <dd className="tnum font-semibold">{value}</dd>
                                </div>
                            ))}
                        </dl>
                    </Section>

                    {booked.length > 0 && (
                        <Section
                            side
                            title={say('Appointments today', 'आज की अपॉइंटमेंट', 'आजच्या भेटीच्या वेळा')}
                            aside={canAccessRoute(session?.role ?? null, '/appointments') && <Link href="/appointments" className="link">{say('All', 'सभी', 'सर्व')}</Link>}
                        >
                            <ul className="rows text-sm">
                                {booked.map(a => (
                                    <li key={a.id} className="flex items-center justify-between gap-3">
                                        <span className="min-w-0">
                                            <span className="block font-semibold">{a.patientName}</span>
                                            <span className="text-ink-2">{slotWord(a.slot, language)}, {clinicWord(a.department, language)}</span>
                                        </span>
                                        <button type="button" onClick={() => press(() => checkIn(a))} className="btn btn-sm shrink-0 whitespace-nowrap">{say('Check in', 'उपस्थित', 'उपस्थित')}</button>
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    )}

                    <Section side title={say('Completed', 'पूर्ण', 'पूर्ण')}>
                        {seen.length === 0 ? (
                            <Empty>{say('None.', 'कोई नहीं।', 'नाही.')}</Empty>
                        ) : (
                            <ul className="rows max-h-80 overflow-y-auto text-sm" tabIndex={0} aria-label={say('Patients seen', 'देखे गए मरीज़', 'तपासलेले रुग्ण')}>
                                {seen.map(entry => (
                                    <li key={entry.id} className="flex items-baseline justify-between gap-3">
                                        <span className="min-w-0 truncate"><span className="tnum mr-2 text-ink-2">{entry.tokenNumber}</span>{entry.patientName}</span>
                                        <span className="tnum shrink-0 text-ink-2">{clockTime(entry.completedAt, language)}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>
                </div>
            </div>
        </Page>
    );
}
