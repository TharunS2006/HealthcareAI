/**
 * Raise a referral: the patient, their vital signs, why, how urgent, and where
 * to send them.
 *
 * Little of it must be typed. An ABHA card fills the patient's details, a
 * ticked danger sign is a reason and sets the priority, and a reading nobody
 * could take is left blank: the receiving doctor reads that it was not
 * measured, never a normal value.
 *
 * The list of centres is live. Each one is checked against what this patient
 * needs, and checked again as the reason and vital signs are typed, so a nurse
 * does not send a mother with pre-eclampsia to a centre whose blood storage is
 * down. Centres with everything needed come first, nearest first.
 */

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import FacilityAvailabilityList from '@/components/capacity/FacilityAvailabilityList';
import FacilityListStamp from '@/components/facilities/FacilityListStamp';
import DangerSignTicks from '@/components/opd/DangerSignTicks';
import VitalInput from '@/components/opd/VitalInput';
import AlikePatients from '@/components/patients/AlikePatients';
import ScanAbha from '@/components/patients/ScanAbha';
import DataConsentFields from '@/components/shared/DataConsentFields';
import { Segmented } from '@/components/ui/Choice';
import Field, { FieldGroup } from '@/components/ui/Field';
import { Notice } from '@/components/ui/Page';
import { priorityWord } from '@/components/ui/Tag';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability } from '@/lib/capacity/useAvailability';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { buildConsent, consentProblems, EMPTY_CONSENT, type ConsentDraft } from '@/lib/consent/dataConsent';
import { referralChoices, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { newPatientId } from '@/lib/ids';
import { likelyDuplicates, normalisePhone, type DuplicateMatch } from '@/lib/patients/duplicates';
import { REFERRAL_TIMING } from '@/lib/referrals/config';
import { TRANSPORT_MODES, transportWord } from '@/lib/referrals/words';
import { dangerSignsFor, type DangerSignId } from '@/lib/triage/dangerSigns';
import { remarks } from '@/lib/utils/sentences';
import type { StaffSession } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { Patient, ReferralRecord, TriagePriority, Vitals } from '@/types/patient';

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

/** A number within range, or undefined for a blank field; NaN signals invalid input. */
function reading(raw: string, min: number, max: number): number | undefined {
    if (!raw.trim()) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n >= min && n <= max ? n : NaN;
}

const NAMES: Record<string, { en: string; hi: string; mr: string }> = {
    spo2: { en: 'SpO2', hi: 'SpO2', mr: 'SpO2' },
    pulse: { en: 'pulse', hi: 'नाड़ी', mr: 'नाडी' },
    systolic: { en: 'systolic blood pressure', hi: 'सिस्टोलिक रक्तचाप', mr: 'सिस्टोलिक रक्तदाब' },
    diastolic: { en: 'diastolic blood pressure', hi: 'डायस्टोलिक रक्तचाप', mr: 'डायस्टोलिक रक्तदाब' },
    temperature: { en: 'temperature', hi: 'तापमान', mr: 'तापमान' },
    rr: { en: 'respiratory rate', hi: 'श्वसन दर', mr: 'श्वसन दर' },
};

export default function NewReferralForm({ session, onCreated, onCancel, prefill, submitSignal }: Props) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const create = useReferralStore(s => s.create);
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);
    const addPatient = usePatientStore(s => s.addPatient);
    const updatePatient = usePatientStore(s => s.updatePatient);
    // This device's list, which OPD and the emergency screen choose from too.
    const facilities = useFacilities();
    const availabilityOf = useAvailability();

    useEffect(() => {
        if (patients.length === 0) void loadPatients();
    }, [patients.length, loadPatients]);

    const origin = facilities.find(f => f.id === session.facilityId);
    const myPatients = useMemo(
        () => patients.filter(p => p.registeredAtFacilityId === session.facilityId),
        [patients, session.facilityId]
    );

    // Where only referred patients are entered, the next one is new as a rule.
    const [mode, setMode] = useState<'existing' | 'new'>(prefill?.newPatient || (REFERRALS_ONLY && !prefill) ? 'new' : 'existing');
    const [patientId, setPatientId] = useState(prefill?.patientId ?? '');
    const [name, setName] = useState(prefill?.newPatient?.name ?? '');
    const [age, setAge] = useState(prefill?.newPatient?.age ?? '');
    const [gender, setGender] = useState<'M' | 'F' | 'O' | null>(prefill?.newPatient?.gender ?? null);
    const [village, setVillage] = useState(prefill?.newPatient?.village ?? '');
    const [phone, setPhone] = useState('');
    const [abhaId, setAbhaId] = useState('');
    /** Records on this device that may be the person on the form. */
    const [alike, setAlike] = useState<DuplicateMatch[]>([]);
    const [consentDraft, setConsentDraft] = useState<ConsentDraft>({ ...EMPTY_CONSENT, language, ...prefill?.consent });
    const [spo2, setSpo2] = useState(prefill?.spo2 ?? '');
    const [pulse, setPulse] = useState(prefill?.pulse ?? '');
    const [systolic, setSystolic] = useState(prefill?.systolic ?? '');
    const [diastolic, setDiastolic] = useState(prefill?.diastolic ?? '');
    const [temperature, setTemperature] = useState(prefill?.temperature ?? '');
    const [respiratoryRate, setRespiratoryRate] = useState(prefill?.respiratoryRate ?? '');
    const [pregnant, setPregnant] = useState(false);
    const [weeks, setWeeks] = useState('');
    const [delivered, setDelivered] = useState(false);
    const [ticked, setTicked] = useState<DangerSignId[]>([]);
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
    // A blank age is unknown, not zero: Number('') is 0, which would read as a newborn.
    const ageNum = mode === 'new' ? (age.trim() ? Number(age) : undefined) : selected?.age;

    const signs = dangerSignsFor({ pregnant, child: typeof ageNum === 'number' && ageNum < 5, postpartum: delivered && !pregnant });
    // A sign ticked for a mother goes when the box that says so is unticked.
    const found = signs.filter(s => ticked.includes(s.id));

    const vitalsDraft: Vitals = {
        spo2: Number(spo2) || 0,
        heartRate: Number(pulse) || 0,
        ...(systolic && diastolic ? { bloodPressure: { systolic: Number(systolic), diastolic: Number(diastolic) } } : {}),
        ...(temperature ? { temperature: Number(temperature) } : {}),
        ...(respiratoryRate ? { respiratoryRate: Number(respiratoryRate) } : {}),
        ...(pregnant ? { isPregnant: true, ...(weeks ? { gestationalWeeks: Number(weeks) } : {}) } : {}),
        ...(delivered && !pregnant ? { recentDelivery: true } : {}),
        ...(found.length > 0 ? { dangerSigns: found.map(s => s.id) } : {}),
        injuryType: reason,
    };

    const requirements = useMemo(
        () => requirementsFor({ reason, priority, vitals: vitalsDraft, patientAge: typeof ageNum === 'number' && Number.isFinite(ageNum) ? ageNum : undefined }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [reason, priority, spo2, pulse, pregnant, delivered, ticked, ageNum]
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

    /** `others`: records the worker has said belong to someone else. */
    const submit = async (others: readonly string[] = []) => {
        setError(null);
        setAlike([]);
        if (!origin) return setError(say('No facility is assigned to this account.', 'इस खाते को कोई केंद्र नहीं दिया गया है।', 'या खात्यास कोणतीही संस्था नेमून दिलेली नाही.'));
        const target = facilities.find(f => f.id === targetId);
        if (!target) return setError(say('Select the facility to refer to.', 'रेफर करने के लिए केंद्र चुनें।', 'संदर्भित करायची संस्था निवडा.'));
        // The signs as they are named to everyone, in English like the rest of the shared record, then the worker's own words.
        const why = [...found.map(s => s.label.en), reason.trim()].filter(Boolean).join('. ');
        if (why.length < 3) return setError(say('Tick a danger sign or enter the reason for referral.', 'ख़तरे का संकेत चुनें या रेफर का कारण भरें।', 'धोक्याचे लक्षण निवडा किंवा संदर्भाचे कारण भरा.'));

        const readings = {
            spo2: reading(spo2, 50, 100),
            pulse: reading(pulse, 20, 250),
            systolic: reading(systolic, 50, 260),
            diastolic: reading(diastolic, 30, 160),
            temperature: reading(temperature, 90, 110),
            rr: reading(respiratoryRate, 5, 80),
        };
        const bad = Object.entries(readings).find(([, v]) => Number.isNaN(v));
        if (bad) return setError(say(`Check the ${NAMES[bad[0]].en}: that number is not possible.`, `${NAMES[bad[0]].hi} जाँचें: यह संख्या संभव नहीं।`, `${NAMES[bad[0]].mr} तपासा: हा आकडा शक्य नाही.`));
        if ((systolic && !diastolic) || (!systolic && diastolic)) return setError(say('Enter both blood pressure readings, or neither.', 'रक्तचाप की दोनों संख्याएँ भरें, या कोई नहीं।', 'रक्तदाबाचे दोन्ही आकडे भरा, किंवा एकही नको.'));

        const vitals: Vitals = {
            // 0 is "not measured" everywhere these are read.
            spo2: readings.spo2 ?? 0,
            heartRate: readings.pulse ?? 0,
            ...(readings.spo2 === undefined ? { notMeasured: ['spo2' as const] } : {}),
            ...(readings.systolic !== undefined && readings.diastolic !== undefined ? { bloodPressure: { systolic: readings.systolic, diastolic: readings.diastolic } } : {}),
            ...(readings.temperature !== undefined ? { temperature: readings.temperature } : {}),
            ...(readings.rr !== undefined ? { respiratoryRate: readings.rr } : {}),
            ...(pregnant ? { isPregnant: true, ...(weeks ? { gestationalWeeks: Number(weeks) } : {}) } : {}),
            ...(delivered && !pregnant ? { recentDelivery: true } : {}),
            ...(typeof ageNum === 'number' && Number.isInteger(ageNum) ? { ageYears: ageNum } : {}),
            ...(found.length > 0 ? { dangerSigns: found.map(s => s.id) } : {}),
            injuryType: why,
        };
        const colour: Patient['triageStatus'] = priority === 'EMERGENCY' ? 'RED' : priority === 'URGENT' ? 'YELLOW' : 'GREEN';

        setBusy(true);
        let patient: Patient;
        try {
            if (mode === 'new') {
                const n = Number(age);
                if (name.trim().length < 2) throw new Error(say('Enter the patient’s name.', 'मरीज़ का नाम भरें।', 'रुग्णाचे नाव भरा.'));
                if (!Number.isFinite(n) || n < 0 || n > 120) throw new Error(say('Enter an age from 0 to 120.', '0 से 120 तक की आयु भरें।', '0 ते 120 मधील वय भरा.'));
                if (!gender) throw new Error(say('Select the patient’s sex.', 'मरीज़ का लिंग चुनें।', 'रुग्णाचे लिंग निवडा.'));
                const consentGaps = consentProblems(consentDraft, n, true, language);
                if (phone.trim() && !normalisePhone(phone)) throw new Error(say('Enter the phone number, 10 digits.', 'फ़ोन नंबर भरें, 10 अंक।', 'फोन क्रमांक भरा, 10 अंक.'));
                if (consentGaps.length > 0) throw new Error(remarks(consentGaps, language));
                // A second record for one person splits their history.
                const similar = likelyDuplicates({ name, age: n, gender, phone, village, abhaId }, myPatients).filter(match => !others.includes(match.patient.id));
                if (similar.length > 0) {
                    setAlike(similar);
                    setBusy(false);
                    return;
                }
                patient = {
                    id: newPatientId(),
                    name: name.trim(),
                    age: n,
                    gender,
                    phone: phone.trim(),
                    abhaId: abhaId.trim(),
                    village: village.trim(),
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
                if (!selected) throw new Error(say('Select the patient.', 'मरीज़ चुनें।', 'रुग्ण निवडा.'));
                // The vitals taken for the referral are the patient's latest vitals.
                patient = { ...selected, vitals, triageStatus: colour, triagePriority: priority, timestamp: new Date().toISOString() };
                await updatePatient(patient);
            }
        } catch (e) {
            setBusy(false);
            const message = e instanceof Error && !/IndexedDB|Database/i.test(e.message) ? e.message : say('The patient could not be saved on this device.', 'मरीज़ इस डिवाइस पर सहेजा नहीं जा सका।', 'रुग्णाची नोंद या उपकरणावर जतन झाली नाही.');
            setError(message);
            return;
        }

        const result = await create(
            {
                patient: { id: patient.id, name: patient.name, age: patient.age, gender: patient.gender },
                from: { id: origin.id, name: origin.name, type: origin.type },
                to: { id: target.id, name: target.name, type: target.type },
                reason: why,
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
        toast.success(say(`Referral made for ${patient.name}`, `${patient.name} का रेफरल बना`, `${patient.name} यांचा संदर्भ तयार झाला`));
        onCreated(result.value);
    };

    const submitRef = useRef(submit);
    submitRef.current = submit;
    useEffect(() => {
        if (submitSignal) void submitRef.current();
    }, [submitSignal]);

    const optional = say('optional', 'वैकल्पिक', 'ऐच्छिक');

    return (
        <form
            noValidate
            className="form-parts flush"
            onSubmit={e => {
                e.preventDefault();
                void submit();
            }}
        >
            <FieldGroup title={say('Patient', 'मरीज़', 'रुग्ण')}>
                <Segmented
                    label={say('Registration', 'पंजीकरण', 'नोंदणी')}
                    className="mb-4 max-w-md"
                    value={mode}
                    onChange={setMode}
                    options={[
                        { value: 'existing', label: say('Registered patient', 'पंजीकृत मरीज़', 'नोंदणीकृत रुग्ण') },
                        { value: 'new', label: say('New patient', 'नया मरीज़', 'नवीन रुग्ण') },
                    ]}
                />
                {mode === 'new' && (
                    <ScanAbha
                        className="btn mb-4"
                        onCard={card => {
                            if (card.name) setName(card.name);
                            if (card.age !== undefined) setAge(String(card.age));
                            if (card.gender) setGender(card.gender);
                            if (card.abhaNumber) setAbhaId(card.abhaNumber);
                            if (card.phone) setPhone(card.phone);
                        }}
                    />
                )}
                {mode === 'existing' ? (
                    myPatients.length === 0 ? (
                        <p className="text-ink-2">{say('No registered patients at this facility.', 'इस केंद्र पर कोई पंजीकृत मरीज़ नहीं।', 'या संस्थेत नोंदणीकृत रुग्ण नाहीत.')}</p>
                    ) : (
                        <Field label={say('Name', 'नाम', 'नाव')} htmlFor="nr-patient">
                            <select id="nr-patient" value={patientId} onChange={e => setPatientId(e.target.value)} className="input">
                                {myPatients.map(p => <option key={p.id} value={p.id}>{p.name}, {p.age}, {p.village}</option>)}
                            </select>
                        </Field>
                    )
                ) : (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-6 [.stacked_&]:grid-cols-6">
                        <Field className="sm:col-span-6 [.stacked_&]:col-span-6" label={say('Full name', 'पूरा नाम', 'पूर्ण नाव')} htmlFor="nr-name">
                            <input id="nr-name" autoComplete="off" value={name} onChange={e => setName(e.target.value)} className="input" />
                        </Field>
                        <Field className="sm:col-span-2 [.stacked_&]:col-span-2" label={say('Age (years)', 'आयु (वर्ष)', 'वय (वर्षे)')} htmlFor="nr-age">
                            <input id="nr-age" type="number" inputMode="numeric" min={0} max={120} value={age} onChange={e => setAge(e.target.value)} className="input tnum" />
                        </Field>
                        <div className="sm:col-span-4 [.stacked_&]:col-span-4">
                            <p id="nr-sex" className="label">{say('Sex', 'लिंग', 'लिंग')}</p>
                            <Segmented
                                labelledBy="nr-sex"
                                value={gender}
                                onChange={setGender}
                                options={[
                                    { value: 'F', label: say('Female', 'महिला', 'स्त्री') },
                                    { value: 'M', label: say('Male', 'पुरुष', 'पुरुष') },
                                    { value: 'O', label: say('Other', 'अन्य', 'इतर') },
                                ]}
                            />
                        </div>
                        <Field className="sm:col-span-6 [.stacked_&]:col-span-6" label={say('Village', 'गाँव', 'गाव')} htmlFor="nr-village">
                            <input id="nr-village" autoComplete="off" value={village} onChange={e => setVillage(e.target.value)} className="input" />
                        </Field>
                        <Field className="sm:col-span-3 [.stacked_&]:col-span-6" label={say('Phone number of the patient or family', 'मरीज़ या परिवार का फ़ोन नंबर', 'रुग्णाचा किंवा कुटुंबाचा फोन क्रमांक')} optional={optional} htmlFor="nr-phone">
                            <input id="nr-phone" type="tel" autoComplete="off" value={phone} onChange={e => setPhone(e.target.value)} className="input tnum" />
                        </Field>
                        <Field className="sm:col-span-3 [.stacked_&]:col-span-6" label={say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक')} optional={optional} htmlFor="nr-abha">
                            <input id="nr-abha" autoComplete="off" value={abhaId} onChange={e => setAbhaId(e.target.value)} className="input tnum" />
                        </Field>
                    </div>
                )}
            </FieldGroup>

            {mode === 'new' && <DataConsentFields idPrefix="nr" value={consentDraft} onChange={setConsentDraft} lang={language} />}

            <FieldGroup title={say('Vital signs', 'जाँच के आँकड़े', 'तपासणीचे आकडे')} note={say('Leave blank if not measured', 'मापा न गया हो तो ख़ाली छोड़ें', 'मोजले नसल्यास रिकामे सोडा')}>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 [.stacked_&]:grid-cols-2">
                    <VitalInput label="SpO2" unit="%" value={spo2} onChange={setSpo2} min={50} max={100} />
                    <VitalInput label={say('Pulse', 'नाड़ी', 'नाडी')} unit={say('per min', 'प्रति मिनट', 'प्रति मि.')} value={pulse} onChange={setPulse} min={20} max={250} />
                    <VitalInput label={say('Respiratory rate', 'श्वसन दर', 'श्वसन दर')} unit={say('per min', 'प्रति मिनट', 'प्रति मि.')} value={respiratoryRate} onChange={setRespiratoryRate} min={5} max={80} />
                    <VitalInput label={say('BP, systolic', 'बीपी, सिस्टोलिक', 'बीपी, सिस्टोलिक')} unit="mmHg" value={systolic} onChange={setSystolic} min={50} max={260} />
                    <VitalInput label={say('BP, diastolic', 'बीपी, डायस्टोलिक', 'बीपी, डायस्टोलिक')} unit="mmHg" value={diastolic} onChange={setDiastolic} min={30} max={160} />
                    <VitalInput label={say('Temperature', 'तापमान', 'तापमान')} unit="°F" step="0.1" value={temperature} onChange={setTemperature} min={90} max={110} />
                </div>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                    <label className="flex min-h-[2.75rem] cursor-pointer items-center gap-2.5">
                        <input type="checkbox" checked={pregnant} onChange={e => setPregnant(e.target.checked)} className="h-5 w-5" />
                        {say('Pregnant', 'गर्भवती', 'गरोदर')}
                    </label>
                    {pregnant && (
                        <label className="flex items-center gap-2">
                            {say('Weeks', 'सप्ताह', 'आठवडे')}
                            <input type="number" inputMode="numeric" min={4} max={44} value={weeks} onChange={e => setWeeks(e.target.value)} className="input tnum w-20" />
                        </label>
                    )}
                    {!pregnant && (
                        <label className="flex min-h-[2.75rem] cursor-pointer items-center gap-2.5">
                            <input type="checkbox" checked={delivered} onChange={e => setDelivered(e.target.checked)} className="h-5 w-5" />
                            {say('Delivered in the last 42 days', 'पिछले 42 दिनों में प्रसव', 'गेल्या 42 दिवसांत प्रसूती')}
                        </label>
                    )}
                </div>
            </FieldGroup>

            <DangerSignTicks
                signs={signs}
                ticked={ticked}
                onChange={(sign, on) => {
                    setTicked(on ? [...ticked, sign.id] : ticked.filter(id => id !== sign.id));
                    // Raised with the sign; the worker may still change it.
                    if (on && sign.level === 'critical') setPriority('EMERGENCY');
                    else if (on && priority === 'ROUTINE') setPriority('URGENT');
                }}
            />

            <FieldGroup title={say('Reason for referral', 'रेफर का कारण', 'संदर्भाचे कारण')}>
                <Field label={say('Findings and care required', 'निष्कर्ष और आवश्यक इलाज', 'निष्कर्ष व आवश्यक उपचार')} optional={found.length > 0 ? optional : undefined} htmlFor="nr-reason">
                    <textarea id="nr-reason" rows={3} value={reason} onChange={e => setReason(e.target.value)} className="input" />
                </Field>
                <p id="nr-urgency" className="label mt-4">{say('Priority', 'प्राथमिकता', 'प्राधान्य')}</p>
                <Segmented
                    labelledBy="nr-urgency"
                    className="max-w-md"
                    value={priority}
                    onChange={setPriority}
                    options={(['EMERGENCY', 'URGENT', 'ROUTINE'] as const).map(value => ({ value: value as TriagePriority, label: priorityWord(value, say) }))}
                />
                {priority === 'EMERGENCY' && (
                    <p className="mt-1.5 text-sm text-ink-2">{say(
                        `Escalated to the District Health Officer if not acknowledged in ${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} minutes`,
                        `${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} मिनट में पावती न मिलने पर जिला स्वास्थ्य अधिकारी को भेजा जाता है`,
                        `${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} मिनिटांत पोच न मिळाल्यास जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग होतो`
                    )}</p>
                )}
            </FieldGroup>

            <FieldGroup title={say('Refer to', 'कहाँ रेफर करें', 'कोठे संदर्भित')} note={REFERRALS_ONLY ? undefined : say('Availability as per the patient’s requirement', 'मरीज़ की ज़रूरत के अनुसार उपलब्धता', 'रुग्णाच्या गरजेनुसार उपलब्धता')}>
                <FacilityAvailabilityList
                    options={options}
                    availabilityOf={availabilityOf}
                    selectedId={targetId}
                    onSelect={setTargetId}
                    emptyText={say('No higher facility available.', 'उच्च स्तर का कोई केंद्र उपलब्ध नहीं।', 'वरिष्ठ संस्था उपलब्ध नाही.')}
                />
                <FacilityListStamp className="mt-1.5" />
                <Field className="mt-4 max-w-xs" label={say('Transport', 'वाहन', 'वाहतूक')} htmlFor="nr-transport">
                    <select id="nr-transport" value={transport} onChange={e => setTransport(e.target.value as ReferralRecord['transportMode'])} className="input">
                        {TRANSPORT_MODES.map(mode => <option key={mode} value={mode}>{transportWord(mode, language)}{mode === 'AMBULANCE_102' && say(' (mothers and babies)', ' (माँ और बच्चे)', ' (माता व बालके)')}</option>)}
                    </select>
                </Field>
            </FieldGroup>

            <div className="border-t border-brand-line px-4 py-4">
                {error && <Notice tone="danger" role="alert" className="mb-4">{error}</Notice>}
                <AlikePatients
                    matches={alike}
                    busy={busy}
                    onSame={p => { setAlike([]); setMode('existing'); setPatientId(p.id); }}
                    onDifferent={() => void submit(alike.map(match => match.patient.id))}
                />
                <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={busy} className="btn btn-primary btn-lg">{busy ? say('Saving', 'सहेज रहे हैं', 'जतन करत आहे') : say('Send referral', 'रेफरल भेजें', 'संदर्भ पाठवा')}</button>
                    {onCancel && <button type="button" onClick={onCancel} className="btn btn-lg">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>}
                </div>
                <p className="mt-2 max-w-text text-sm text-ink-2">
                    {say('Saved on this device and sent when online.', 'इस डिवाइस पर सहेजा जाता है और ऑनलाइन होने पर भेजा जाता है।', 'या उपकरणावर जतन होतो व ऑनलाइन झाल्यावर पाठवला जातो.')}
                </p>
            </div>
        </form>
    );
}
