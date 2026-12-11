/**
 * Raise a referral — patient, vitals, reason, urgency, and where to send it.
 *
 * The destination list is live: every candidate facility's capacity for
 * *this* patient, recomputed as the reason and vitals are typed, so an ANM does
 * not send a mother in pre-eclampsia to a CHC whose blood storage is down.
 * Facilities meeting every need are listed first, nearest first.
 */

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useReferralStore } from '@/stores/referralStore';
import { usePatientStore } from '@/stores/patientStore';
import type { StaffSession } from '@/stores/authStore';
import { referralChoices, useFacilities } from '@/lib/facilities/directory';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability } from '@/lib/capacity/useAvailability';
import FacilityAvailabilityList from '@/components/capacity/FacilityAvailabilityList';
import FacilityListStamp from '@/components/facilities/FacilityListStamp';
import type { Patient, ReferralRecord, TriagePriority, Vitals } from '@/types/patient';
import DataConsentFields from '@/components/shared/DataConsentFields';
import { buildConsent, consentProblems, EMPTY_CONSENT, type ConsentDraft } from '@/lib/consent/dataConsent';
import { useStaffText } from '@/components/shared/useStaffText';


export interface ReferralFormPrefill {
    patientId?: string;
    newPatient?: { name: string; age: string; gender: 'M' | 'F' | 'O'; village: string };
    /** The data notice and consent for a new patient (lib/consent/dataConsent.ts). */
    consent?: Partial<ConsentDraft>;
    spo2?: string;
    pulse?: string;
    systolic?: string;
    diastolic?: string;
    temperature?: string;
    respiratoryRate?: string;
    reason?: string;
    priority?: TriagePriority;
    transport?: ReferralRecord['transportMode'];
    targetId?: string;
}

interface Props {
    session: StaffSession;
    onCreated: (referral: ReferralRecord) => void;
    onCancel?: () => void;
    prefill?: ReferralFormPrefill;
    /** Increment to submit programmatically (the simulation's scripted demo). */
    submitSignal?: number;
}

const field = 'w-full px-2.5 py-1.5 text-[12px] bg-white border border-slate-300 rounded focus:ring-2 focus:ring-[#1F3A6E] focus:outline-none';
const label = 'block text-[11px] font-bold text-slate-600 mb-0.5';

/** A number within range, or undefined for a blank field; NaN signals invalid input. */
function reading(raw: string, min: number, max: number): number | undefined {
    if (!raw.trim()) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n >= min && n <= max ? n : NaN;
}

export default function NewReferralForm({ session, onCreated, onCancel, prefill, submitSignal }: Props) {
    const create = useReferralStore(s => s.create);
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);
    const addPatient = usePatientStore(s => s.addPatient);
    const updatePatient = usePatientStore(s => s.updatePatient);
    // The device's facility list — the one OPD and /emergency route against too.
    const facilities = useFacilities();
    const availabilityOf = useAvailability();
    const tx = useStaffText();

    useEffect(() => {
        if (patients.length === 0) void loadPatients();
    }, [patients.length, loadPatients]);

    const origin = facilities.find(f => f.id === session.facilityId);
    const myPatients = useMemo(
        () => patients.filter(p => p.registeredAtFacilityId === session.facilityId),
        [patients, session.facilityId]
    );

    const [mode, setMode] = useState<'existing' | 'new'>(prefill?.newPatient ? 'new' : 'existing');
    const [patientId, setPatientId] = useState(prefill?.patientId ?? '');
    const [name, setName] = useState(prefill?.newPatient?.name ?? '');
    const [age, setAge] = useState(prefill?.newPatient?.age ?? '');
    const [gender, setGender] = useState<'M' | 'F' | 'O'>(prefill?.newPatient?.gender ?? 'F');
    const [village, setVillage] = useState(prefill?.newPatient?.village ?? '');
    const [consentDraft, setConsentDraft] = useState<ConsentDraft>({ ...EMPTY_CONSENT, language: 'en', ...prefill?.consent });
    const [spo2, setSpo2] = useState(prefill?.spo2 ?? '');
    const [pulse, setPulse] = useState(prefill?.pulse ?? '');
    const [systolic, setSystolic] = useState(prefill?.systolic ?? '');
    const [diastolic, setDiastolic] = useState(prefill?.diastolic ?? '');
    const [temperature, setTemperature] = useState(prefill?.temperature ?? '');
    const [respiratoryRate, setRespiratoryRate] = useState(prefill?.respiratoryRate ?? '');
    const [pregnant, setPregnant] = useState(false);
    const [weeks, setWeeks] = useState('');
    const [reason, setReason] = useState(prefill?.reason ?? '');
    const [priority, setPriority] = useState<TriagePriority>(prefill?.priority ?? 'URGENT');
    const [transport, setTransport] = useState<ReferralRecord['transportMode']>(prefill?.transport ?? 'AMBULANCE_108');
    const [targetId, setTargetId] = useState(prefill?.targetId ?? '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (mode === 'existing' && !myPatients.some(p => p.id === patientId)) setPatientId(myPatients[0]?.id ?? '');
    }, [mode, myPatients, patientId]);

    const selected = mode === 'existing' ? myPatients.find(p => p.id === patientId) : undefined;
    // A blank age is unknown, not zero — Number('') is 0, which would read as a newborn.
    const ageNum = mode === 'new' ? (age.trim() ? Number(age) : undefined) : selected?.age;

    const vitalsDraft: Vitals = {
        spo2: Number(spo2) || 0,
        heartRate: Number(pulse) || 0,
        ...(systolic && diastolic ? { bloodPressure: { systolic: Number(systolic), diastolic: Number(diastolic) } } : {}),
        ...(temperature ? { temperature: Number(temperature) } : {}),
        ...(respiratoryRate ? { respiratoryRate: Number(respiratoryRate) } : {}),
        ...(pregnant ? { isPregnant: true, ...(weeks ? { gestationalWeeks: Number(weeks) } : {}) } : {}),
        injuryType: reason,
    };

    const requirements = useMemo(
        () => requirementsFor({ reason, priority, vitals: vitalsDraft, patientAge: typeof ageNum === 'number' && Number.isFinite(ageNum) ? ageNum : undefined }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [reason, priority, spo2, pulse, pregnant, ageNum]
    );

    const { options, suggested } = useMemo(
        () => referralChoices(requirements, origin, availabilityOf, facilities),
        [origin, facilities, requirements, availabilityOf]
    );

    // Default to the parent facility unless it cannot take this patient.
    useEffect(() => {
        if (targetId && options.some(o => o.facility.id === targetId)) return;
        setTargetId(suggested?.facility.id ?? '');
    }, [options, suggested, targetId]);

    const submit = async () => {
        setError(null);
        if (!origin) return setError(tx('nref.errNoFacility'));
        const target = facilities.find(f => f.id === targetId);
        if (!target) return setError(tx('nref.errChooseTarget'));
        if (reason.trim().length < 3) return setError(tx('nref.errReason'));

        const readings = {
            spo2: reading(spo2, 50, 100),
            pulse: reading(pulse, 20, 250),
            systolic: reading(systolic, 50, 260),
            diastolic: reading(diastolic, 30, 160),
            temperature: reading(temperature, 90, 110),
            rr: reading(respiratoryRate, 5, 80),
        };
        if (readings.spo2 === undefined || readings.pulse === undefined) return setError(tx('nref.errSpo2Pulse'));
        const bad = Object.entries(readings).find(([, v]) => Number.isNaN(v));
        if (bad) return setError(tx('nref.errRange', { field: bad[0] }));
        if ((systolic && !diastolic) || (!systolic && diastolic)) return setError(tx('nref.errBp'));

        const vitals: Vitals = {
            spo2: readings.spo2,
            heartRate: readings.pulse!,
            ...(readings.systolic !== undefined && readings.diastolic !== undefined ? { bloodPressure: { systolic: readings.systolic, diastolic: readings.diastolic } } : {}),
            ...(readings.temperature !== undefined ? { temperature: readings.temperature } : {}),
            ...(readings.rr !== undefined ? { respiratoryRate: readings.rr } : {}),
            ...(pregnant ? { isPregnant: true, ...(weeks ? { gestationalWeeks: Number(weeks) } : {}) } : {}),
            injuryType: reason.trim(),
        };
        const colour: Patient['triageStatus'] = priority === 'EMERGENCY' ? 'RED' : priority === 'URGENT' ? 'YELLOW' : 'GREEN';

        setBusy(true);
        let patient: Patient;
        try {
            if (mode === 'new') {
                const n = Number(age);
                if (name.trim().length < 2) throw new Error(tx('nref.errName'));
                if (!Number.isFinite(n) || n < 0 || n > 120) throw new Error(tx('nref.errAge'));
                const consentGaps = consentProblems(consentDraft, n);
                if (consentGaps.length > 0) throw new Error(consentGaps.join('; '));
                patient = {
                    id: `p-${session.facilityId}-${Date.now().toString(36)}`,
                    name: name.trim(),
                    age: n,
                    gender,
                    village: village.trim() || origin.tehsil,
                    tehsil: origin.tehsil,
                    district: origin.district,
                    vitals,
                    triageStatus: colour,
                    triagePriority: priority,
                    gps: { lat: origin.location.lat, lng: origin.location.lng },
                    isSynced: false,
                    timestamp: new Date().toISOString(),
                    chw_id: session.staffId,
                    chw_name: session.name,
                    registeredAtFacilityId: origin.id,
                    dataConsent: buildConsent(consentDraft, { staffId: session.staffId, name: session.name }),
                };
                await addPatient(patient);
            } else {
                if (!selected) throw new Error(tx('nref.errChoosePatient'));
                // The vitals taken for the referral are the patient's latest vitals.
                patient = { ...selected, vitals, triageStatus: colour, triagePriority: priority, timestamp: new Date().toISOString() };
                await updatePatient(patient);
            }
        } catch (e) {
            setBusy(false);
            const message = e instanceof Error && !/IndexedDB|Database/i.test(e.message) ? e.message : tx('nref.errSavePatient');
            setError(message);
            return;
        }

        const result = await create(
            {
                patient: { id: patient.id, name: patient.name, age: patient.age, gender: patient.gender },
                from: { id: origin.id, name: origin.name, type: origin.type },
                to: { id: target.id, name: target.name, type: target.type },
                reason: reason.trim(),
                priority,
                transportMode: transport,
                vitals,
            },
            session
        );
        setBusy(false);
        if (!result.ok) {
            setError(result.message);
            toast.error(result.message);
            return;
        }
        toast.success(tx('nref.toastCreated', { id: result.value.id, name: patient.name }));
        onCreated(result.value);
    };

    const submitRef = useRef(submit);
    submitRef.current = submit;
    useEffect(() => {
        if (submitSignal) void submitRef.current();
    }, [submitSignal]);

    return (
        <form
            className="border border-[#B9C5D6] bg-white"
            onSubmit={e => {
                e.preventDefault();
                void submit();
            }}
        >
            <div className="bg-[#1F3A6E] text-white px-3 py-2 flex items-center justify-between">
                <h2 className="text-[13px] font-bold">{tx('nref.title', { facility: origin?.name ?? session.facilityName })}</h2>
                {onCancel && (
                    <button type="button" onClick={onCancel} className="text-white/90 hover:text-white text-lg leading-none" aria-label={tx('common.cancel')}>×</button>
                )}
            </div>

            <div className="p-3 space-y-3">
                <fieldset className="space-y-2">
                    <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-600">{tx('nref.patient')}</legend>
                    <div className="flex gap-3 text-[12px]">
                        <label className="flex items-center gap-1.5"><input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} /> {tx('nref.registeredHere')}</label>
                        <label className="flex items-center gap-1.5"><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> {tx('nref.registerNew')}</label>
                    </div>
                    {mode === 'existing' ? (
                        myPatients.length === 0 ? (
                            <p className="text-[11px] text-slate-600">{tx('nref.noPatients')}</p>
                        ) : (
                            <select value={patientId} onChange={e => setPatientId(e.target.value)} className={field} aria-label={tx('nref.patient')}>
                                {myPatients.map(p => (
                                    <option key={p.id} value={p.id}>{p.name} — {tx('common.yearsShort', { age: p.age })} / {p.gender} · {p.village}</option>
                                ))}
                            </select>
                        )
                    ) : (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <label className="col-span-2"><span className={label}>{tx('nref.name')}</span><input value={name} onChange={e => setName(e.target.value)} className={field} /></label>
                            <label><span className={label}>{tx('nref.age')}</span><input type="number" min={0} max={120} value={age} onChange={e => setAge(e.target.value)} className={field} /></label>
                            <label>
                                <span className={label}>{tx('nref.sex')}</span>
                                <select value={gender} onChange={e => setGender(e.target.value as 'M' | 'F' | 'O')} className={field}>
                                    <option value="F">{tx('common.female')}</option>
                                    <option value="M">{tx('common.male')}</option>
                                    <option value="O">{tx('common.other')}</option>
                                </select>
                            </label>
                            <label className="col-span-2 sm:col-span-4"><span className={label}>{tx('nref.village')}</span><input value={village} onChange={e => setVillage(e.target.value)} className={field} /></label>
                            <div className="col-span-2 sm:col-span-4">
                                <DataConsentFields idPrefix="nr" value={consentDraft} onChange={setConsentDraft} lang="en" />
                            </div>
                        </div>
                    )}
                </fieldset>

                <fieldset className="space-y-2">
                    <legend className="text-[11px] font-bold uppercase tracking-wider text-slate-600">{tx('nref.vitalsNow')}</legend>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        <label><span className={label}>SpO2 % *</span><input inputMode="numeric" value={spo2} onChange={e => setSpo2(e.target.value)} className={field} /></label>
                        <label><span className={label}>Pulse *</span><input inputMode="numeric" value={pulse} onChange={e => setPulse(e.target.value)} className={field} /></label>
                        <label><span className={label}>BP sys</span><input inputMode="numeric" value={systolic} onChange={e => setSystolic(e.target.value)} className={field} /></label>
                        <label><span className={label}>BP dia</span><input inputMode="numeric" value={diastolic} onChange={e => setDiastolic(e.target.value)} className={field} /></label>
                        <label><span className={label}>Temp °F</span><input inputMode="decimal" value={temperature} onChange={e => setTemperature(e.target.value)} className={field} /></label>
                        <label><span className={label}>Resp/min</span><input inputMode="numeric" value={respiratoryRate} onChange={e => setRespiratoryRate(e.target.value)} className={field} /></label>
                    </div>
                    <div className="flex items-center gap-3 text-[12px]">
                        <label className="flex items-center gap-1.5"><input type="checkbox" checked={pregnant} onChange={e => setPregnant(e.target.checked)} /> Pregnant</label>
                        {pregnant && (
                            <label className="flex items-center gap-1.5">weeks <input inputMode="numeric" value={weeks} onChange={e => setWeeks(e.target.value)} className={`${field} w-16`} /></label>
                        )}
                    </div>
                </fieldset>

                <label className="block">
                    <span className={label}>{tx('nref.reasonLabel')}</span>
                    <textarea rows={3} value={reason} onChange={e => setReason(e.target.value)} className={field} placeholder={tx('nref.reasonPlaceholder')} />
                </label>

                <fieldset>
                    <legend className={label}>{tx('nref.urgency')}</legend>
                    <div className="grid grid-cols-3 gap-2">
                        {(['ROUTINE', 'URGENT', 'EMERGENCY'] as const).map(p => (
                            <label
                                key={p}
                                className={`flex items-center justify-center gap-1.5 border rounded px-2 py-2 text-[12px] font-bold cursor-pointer ${
                                    priority === p
                                        ? p === 'EMERGENCY' ? 'bg-red-600 text-white border-red-700' : p === 'URGENT' ? 'bg-amber-100 text-amber-900 border-amber-500' : 'bg-green-100 text-green-900 border-green-500'
                                        : 'bg-white text-slate-700 border-slate-300'
                                }`}
                            >
                                <input type="radio" className="sr-only" checked={priority === p} onChange={() => setPriority(p)} />
                                {p === 'ROUTINE' ? 'Routine' : p === 'URGENT' ? 'Urgent' : 'Emergency'}
                            </label>
                        ))}
                    </div>
                </fieldset>

                <label className="block">
                    <span className={label}>{tx('nref.transport')}</span>
                    <select value={transport} onChange={e => setTransport(e.target.value as ReferralRecord['transportMode'])} className={field}>
                        <option value="AMBULANCE_108">{tx('transport.AMBULANCE_108')}</option>
                        <option value="AMBULANCE_102">{tx('transport.AMBULANCE_102')}</option>
                        <option value="SELF">{tx('transport.SELF')}</option>
                        <option value="PUBLIC_TRANSPORT">{tx('transport.PUBLIC_TRANSPORT')}</option>
                    </select>
                </label>

                <div>
                    <span className={label}>{tx('nref.referTo')}</span>
                    <FacilityAvailabilityList
                        options={options}
                        availabilityOf={availabilityOf}
                        selectedId={targetId}
                        onSelect={setTargetId}
                        emptyText={tx('nref.noHigher')}
                    />
                    <FacilityListStamp className="mt-1" />
                </div>

                {error && <p className="text-[12px] text-red-800 bg-red-50 border border-red-300 px-2 py-1" role="alert">{error}</p>}

                <div className="flex gap-2">
                    <button type="submit" disabled={busy} className="gov-btn gov-btn-primary text-[12px] font-bold disabled:opacity-50">
                        {busy ? tx('common.saving') : tx('nref.submit')}
                    </button>
                    {onCancel && <button type="button" onClick={onCancel} className="gov-btn gov-btn-secondary text-[12px]">{tx('common.cancel')}</button>}
                </div>
                <p className="text-[11px] text-slate-600">
                    {tx('nref.savedFirst')}
                </p>
            </div>
        </form>
    );
}
