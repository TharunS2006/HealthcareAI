/**
 * Appointments at one centre: a register of who is booked for which day, and a
 * form over it to book the next one. On the day, checking a patient in gives
 * them a token in the OPD queue. Everything is on this device, so it works
 * without a network.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { v4 as uuidv4 } from 'uuid';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import { Empty, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { appointmentWord, clinicWord, slotWord } from '@/lib/appointments/words';
import { can, canAccessRoute, isDistrictWide } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { shortName } from '@/lib/data/levels';
import { facilitiesInUse, firstFacilityId, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { onePress } from '@/lib/utils/onePress';
import { weekday } from '@/lib/utils/time';
import { useAppointmentStore } from '@/stores/appointmentStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { APPOINTMENT_DEPARTMENTS, APPOINTMENT_SLOTS, type Appointment, type AppointmentSource } from '@/types/appointment';
import type { Facility } from '@/types/facility';

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const inDays = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return isoDay(d);
};

const press = onePress();

/** How many can still be booked at a centre for one hour of one day. */
function useFreePlaces(facilityId: string) {
    const appointments = useAppointmentStore(s => s.appointments);
    const facilities = useFacilities();
    const facility = facilities.find(f => f.id === facilityId) ?? facilities[0];
    // Two patients an hour for each doctor posted there, and never fewer than two.
    const places = Math.max(2, facility.staff.doctors * 2);
    const left = (date: string, slot: string) =>
        places - appointments.filter(a => a.facilityId === facilityId && a.requestedDate === date && a.slot === slot && (a.status === 'REQUESTED' || a.status === 'CONFIRMED')).length;
    return { places, left };
}

export default function AppointmentsPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { patients, loadPatients } = usePatientStore();
    const { appointments, loadAppointments, changeStatus, convertToToken } = useAppointmentStore();

    // Bookings are made against the officer's own centre.
    const session = useSession();
    const pinned = session?.facilityId && !isDistrictWide(session.role) ? session.facilityId : null;
    const seesRecords = session !== null && can(session.role, 'patient:view');
    const facilities = useFacilities();
    // District roles start on the first PHC, where most bookings are made.
    const [facilityId, setFacilityId] = useState(() => pinned ?? firstFacilityId('PHC', facilities));
    useEffect(() => {
        if (pinned) setFacilityId(pinned);
    }, [pinned]);
    const [booking, setBooking] = useState(false);

    useEffect(() => {
        void loadPatients();
        void loadAppointments();
    }, [loadPatients, loadAppointments]);

    const today = isoDay(new Date());
    const facility = facilities.find(f => f.id === facilityId) ?? facilities[0];

    const days = useMemo(() => {
        const list = appointments
            .filter(a => a.facilityId === facilityId && a.status !== 'CANCELLED')
            .sort((a, b) => a.requestedDate.localeCompare(b.requestedDate) || a.slot.localeCompare(b.slot));
        const byDay = new Map<string, Appointment[]>();
        for (const a of list) byDay.set(a.requestedDate, [...(byDay.get(a.requestedDate) ?? []), a]);
        const all = [...byDay.entries()];
        // Today and later first; days gone by after them, latest first.
        return [...all.filter(([day]) => day >= today), ...all.filter(([day]) => day < today).reverse()];
    }, [appointments, facilityId, today]);

    const dayName = (day: string) => {
        const date = weekday(`${day}T00:00`, language);
        if (day === today) return say(`Today, ${date}`, `आज, ${date}`, `आज, ${date}`);
        if (day === inDays(1)) return say(`Tomorrow, ${date}`, `कल, ${date}`, `उद्या, ${date}`);
        return date;
    };

    const checkIn = async (a: Appointment) => {
        const p = patients.find(x => x.id === a.patientId);
        await convertToToken(a, { age: p?.age, gender: p?.gender });
    };

    const total = days.reduce((sum, [, list]) => sum + list.length, 0);

    return (
        <Page>
            <PageHead title={say('Appointments', 'अपॉइंटमेंट', 'भेटीच्या वेळा')} note={pinned ? shortName(facility, language) : undefined}>
                {!pinned && (
                    <select value={facilityId} onChange={e => setFacilityId(e.target.value)} aria-label={say('Facility', 'केंद्र', 'संस्था')} className="input w-auto">
                        {facilitiesInUse(facilities).map(f => <option key={f.id} value={f.id}>{shortName(f, language)}</option>)}
                    </select>
                )}
                {canAccessRoute(session?.role ?? null, '/queue') && <Link href="/queue" className="btn">{say('OPD queue', 'ओपीडी कतार', 'ओपीडी रांग')}</Link>}
                <button type="button" onClick={() => setBooking(true)} className="btn btn-primary">{say('New appointment', 'नई अपॉइंटमेंट', 'नवीन भेट')}</button>
            </PageHead>

            <Section main title={say('Appointment register', 'अपॉइंटमेंट रजिस्टर', 'भेटींची नोंदवही')} aside={say(`Total: ${total}`, `कुल: ${total}`, `एकूण: ${total}`)}>
                {total === 0 ? <Empty>{say('No appointments booked.', 'कोई अपॉइंटमेंट दर्ज नहीं।', 'भेटींची नोंद नाही.')}</Empty> : (
                    <table className="table table-stack">
                        <thead>
                            <tr>
                                <th scope="col" className="w-36">{say('Time', 'समय', 'वेळ')}</th>
                                <th scope="col">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                <th scope="col">{say('Clinic', 'क्लिनिक', 'विभाग')}</th>
                                <th scope="col" className="w-40">{say('Status', 'स्थिति', 'स्थिती')}</th>
                                <th scope="col" className="w-52">{say('Action', 'कार्रवाई', 'कृती')}</th>
                            </tr>
                        </thead>
                        {days.map(([day, list]) => (
                            <tbody key={day}>
                                <tr><th scope="rowgroup" colSpan={5}>{dayName(day)} <span className="tnum font-normal">({list.length})</span></th></tr>
                                {list.map(a => (
                                    <tr key={a.id}>
                                        <td className="tnum">{slotWord(a.slot, language)}</td>
                                        <th scope="row">
                                            {seesRecords ? <Link href={`/record?id=${encodeURIComponent(a.patientId)}`} className="link">{a.patientName}</Link> : a.patientName}
                                            {a.notes && <span className="block font-normal text-ink-2">{a.notes}</span>}
                                        </th>
                                        <td>{clinicWord(a.department, language)}</td>
                                        <td>{appointmentWord(a.status, language)}</td>
                                        <td className="max-sm:mt-1.5">
                                            {(a.status === 'REQUESTED' || a.status === 'CONFIRMED') && (
                                                <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
                                                    {a.status === 'REQUESTED' && (
                                                        <button type="button" onClick={() => press(() => changeStatus(a.id, 'CONFIRMED'))} className="btn btn-sm">{say('Confirm', 'पुष्टि करें', 'निश्चित करा')}</button>
                                                    )}
                                                    {a.status === 'CONFIRMED' && a.requestedDate <= today && (
                                                        <button type="button" onClick={() => press(() => checkIn(a))} className="btn btn-sm">{say('Check in', 'आगमन दर्ज करें', 'आगमन नोंदवा')}</button>
                                                    )}
                                                    <button type="button" onClick={() => press(() => changeStatus(a.id, 'CANCELLED'))} aria-label={say(`Cancel appointment: ${a.patientName}`, `अपॉइंटमेंट रद्द करें: ${a.patientName}`, `भेट रद्द करा: ${a.patientName}`)} className="btn-text">
                                                        {say('Cancel', 'रद्द करें', 'रद्द करा')}
                                                    </button>
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        ))}
                    </table>
                )}
            </Section>

            {booking && <BookingDialog facility={facility} onClose={() => setBooking(false)} />}
        </Page>
    );
}

function BookingDialog({ facility, onClose }: { facility: Facility; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const patients = usePatientStore(s => s.patients);
    const addAppointment = useAppointmentStore(s => s.addAppointment);
    const { places, left } = useFreePlaces(facility.id);

    const today = isoDay(new Date());
    const [patientId, setPatientId] = useState('');
    const [department, setDepartment] = useState<string>(APPOINTMENT_DEPARTMENTS[0]);
    const [date, setDate] = useState(today);
    const [slot, setSlot] = useState<string>(APPOINTMENT_SLOTS[0]);
    const [createdVia, setCreatedVia] = useState<AppointmentSource>('ASHA_BOOKED');
    const [notes, setNotes] = useState('');
    const [problem, setProblem] = useState('');

    const book = (e: React.FormEvent) => {
        e.preventDefault();
        const patient = patients.find(p => p.id === patientId);
        if (!patient) return setProblem(say('Select the patient.', 'मरीज़ चुनें।', 'रुग्ण निवडा.'));
        if (date < today) return setProblem(say('Select today or a later date.', 'आज या आगे की तिथि चुनें।', 'आजची किंवा पुढील तारीख निवडा.'));
        if (left(date, slot) <= 0) return setProblem(say('This time slot is full. Select another.', 'यह समय भर गया है। दूसरा चुनें।', 'ही वेळ भरली आहे. दुसरी निवडा.'));
        void addAppointment({
            id: uuidv4(),
            patientId: patient.id,
            patientName: patient.name,
            facilityId: facility.id,
            facilityName: facility.name,
            department,
            requestedDate: date,
            slot,
            status: 'REQUESTED',
            createdVia,
            notes: notes.trim() || undefined,
            createdAt: new Date().toISOString(),
        });
        onClose();
    };

    return (
        <Dialog
            title={say('New appointment', 'नई अपॉइंटमेंट', 'नवीन भेट')}
            note={shortName(facility, language)}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="submit" form="book" className="btn btn-primary">{say('Book appointment', 'अपॉइंटमेंट बुक करें', 'भेट नोंदवा')}</button>
            </>}
        >
            <form id="book" onSubmit={book} noValidate className="space-y-4">
                {problem && <Notice tone="danger" role="alert">{problem}</Notice>}
                <Field label={say('Patient', 'मरीज़', 'रुग्ण')} htmlFor="appt-patient" hint={say('New patients: register at the OPD first.', 'नए मरीज़: पहले ओपीडी में पंजीकरण करें।', 'नवीन रुग्ण: आधी ओपीडीत नोंदणी करा.')}>
                    <select id="appt-patient" value={patientId} onChange={e => { setPatientId(e.target.value); setProblem(''); }} className="input">
                        <option value="">{say('Select patient', 'मरीज़ चुनें', 'रुग्ण निवडा')}</option>
                        {patients.map(p => <option key={p.id} value={p.id}>{p.name}, {p.age}, {p.village}</option>)}
                    </select>
                </Field>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label={say('Clinic', 'क्लिनिक', 'विभाग')} htmlFor="appt-clinic">
                        <select id="appt-clinic" value={department} onChange={e => setDepartment(e.target.value)} className="input">
                            {APPOINTMENT_DEPARTMENTS.map(d => <option key={d} value={d}>{clinicWord(d, language)}</option>)}
                        </select>
                    </Field>
                    <Field label={say('Date', 'तिथि', 'तारीख')} htmlFor="appt-day">
                        <input id="appt-day" type="date" value={date} min={today} onChange={e => { setDate(e.target.value); setProblem(''); }} className="input" />
                    </Field>
                </div>
                <fieldset>
                    <legend className="label">{say('Time slot', 'समय', 'वेळ')}</legend>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {APPOINTMENT_SLOTS.map(s => {
                            const free = left(date, s);
                            return (
                                <label key={s} className={`block rounded border px-3 py-1.5 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${free <= 0 ? 'cursor-not-allowed bg-wash text-ink-3' : slot === s ? 'cursor-pointer border-brand bg-brand text-on-brand' : 'cursor-pointer border-line-strong hover:bg-brand-tint'}`}>
                                    <input type="radio" name="slot" value={s} checked={slot === s} disabled={free <= 0} onChange={() => { setSlot(s); setProblem(''); }} className="sr-only" />
                                    <span className="block font-medium leading-snug">{slotWord(s, language)}</span>
                                    <span className="block text-xs">{free > 0 ? say(`${free} of ${places} available`, `${places} में ${free} उपलब्ध`, `${places} पैकी ${free} उपलब्ध`) : say('Full', 'भरा', 'भरले')}</span>
                                </label>
                            );
                        })}
                    </div>
                </fieldset>
                <fieldset>
                    <legend className="label">{say('Requested by', 'अनुरोधकर्ता', 'विनंती करणारे')}</legend>
                    <div className="flex flex-wrap gap-x-6">
                        {([['ASHA_BOOKED', say('ASHA / nurse', 'आशा / नर्स', 'आशा / परिचारिका')], ['SELF_REQUESTED', say('Patient', 'मरीज़', 'रुग्ण')]] as const).map(([value, label]) => (
                            <label key={value} className="flex min-h-[2.5rem] cursor-pointer items-center gap-2">
                                <input type="radio" name="asked" checked={createdVia === value} onChange={() => setCreatedVia(value)} className="h-[1.125rem] w-[1.125rem]" />
                                {label}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <Field label={say('Remarks', 'टिप्पणी', 'शेरा')} optional={say('optional', 'वैकल्पिक', 'ऐच्छिक')} htmlFor="appt-note">
                    <textarea id="appt-note" value={notes} onChange={e => setNotes(e.target.value)} rows={2} className="input" />
                </Field>
            </form>
        </Dialog>
    );
}
