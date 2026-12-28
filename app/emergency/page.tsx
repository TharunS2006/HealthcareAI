/**
 * Emergency: the numbers to call, and for staff, a referral that reaches the
 * hospital before the patient does.
 *
 * This app does not send ambulances. 108 and 102 are run by their own control
 * rooms, reached by phone. What it can do is put the patient's record and a
 * referral in front of the centre that will treat them. So staff raise an
 * emergency referral here and phone 108 or 102; the vehicle number goes on the
 * referral when the control room gives one. Anyone not signed in as staff sees
 * the numbers, and nothing pretends that a request went anywhere.
 */

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Segmented } from '@/components/ui/Choice';
import Field, { FieldGroup } from '@/components/ui/Field';
import Icon from '@/components/ui/Icon';
import { Facts, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { travelMinutes } from '@/lib/analytics/facilityMetrics';
import { can } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability } from '@/lib/capacity/useAvailability';
import { needLine } from '@/lib/capacity/words';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { emergencyConsent } from '@/lib/consent/dataConsent';
import { levelOf, levelRank, placeOf, shortName } from '@/lib/data/levels';
import { facilitiesInUse, facilityById, referralChoices, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { newPatientId } from '@/lib/ids';
import { referralNumber, standingWord } from '@/lib/referrals/words';
import { flushOutbox, uploadStatusOf, type UploadStatus } from '@/lib/sync/outbox';
import { centreLabel } from '@/lib/utils/facilityName';
import { dateTime } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { Patient, ReferralRecord, Vitals } from '@/types/patient';

type EmergencyKind = '108_TRAUMA' | '102_MATERNAL' | 'PEDIATRIC_EMERGENCY';

/** What each kind of emergency needs, in the words the capacity rules read (lib/capacity/requirements.ts). */
const KIND: Record<EmergencyKind, { reason: string; transport: ReferralRecord['transportMode']; call: '108' | '102' }> = {
    '108_TRAUMA': { reason: 'Life-threatening emergency: trauma, stroke, shock or cardiac', transport: 'AMBULANCE_108', call: '108' },
    '102_MATERNAL': { reason: 'Obstetric emergency: pregnancy complication (eclampsia, bleeding, obstructed labour)', transport: 'AMBULANCE_102', call: '102' },
    PEDIATRIC_EMERGENCY: { reason: 'Paediatric emergency: child in danger (newborn asphyxia, severe malnutrition with shock)', transport: 'AMBULANCE_108', call: '108' },
};

const UNIDENTIFIED = '__unidentified__';

export default function EmergencyPage() {
    const session = useSession();
    const facilities = useFacilities();
    const origin = session && can(session.role, 'referral:create') ? facilityById(session.facilityId, facilities) : undefined;
    return origin ? <EmergencyReferral /> : <CallForHelp staff={Boolean(session)} />;
}

/* ─── For anyone: who to call ─────────────────────────────────────────────── */

function CallForHelp({ staff }: { staff: boolean }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    const lines = [
        {
            number: '108',
            who: say('Ambulance', 'एम्बुलेंस', 'रुग्णवाहिका'),
            when: say(
                'Accident, chest pain, stroke, snakebite, severe bleeding, breathing difficulty or any other medical emergency',
                'दुर्घटना, सीने में दर्द, लकवा, सर्पदंश, अत्यधिक रक्तस्राव, साँस की तकलीफ़ या कोई अन्य चिकित्सा आपातकाल',
                'अपघात, छातीत दुखणे, पक्षाघात, सर्पदंश, अतिरक्तस्राव, श्वासाचा त्रास किंवा इतर कोणतीही वैद्यकीय आपत्कालीन स्थिती'
            ),
        },
        {
            number: '102',
            who: say('Mother and child transport', 'जननी-शिशु वाहन', 'माता व बालक वाहन'),
            when: say(
                'Free transport to and from government hospitals for pregnant women, new mothers and sick infants',
                'गर्भवती महिलाओं, प्रसूता माताओं और बीमार शिशुओं के लिए सरकारी अस्पताल आने-जाने का नि:शुल्क वाहन',
                'गरोदर महिला, प्रसूत माता व आजारी अर्भकांसाठी शासकीय रुग्णालयात ये-जा करण्यास मोफत वाहन'
            ),
        },
        {
            number: '104',
            who: say('Health advice', 'स्वास्थ्य सलाह', 'आरोग्य सल्ला'),
            when: say(
                'Medical advice and information in non-emergency cases',
                'गैर-आपातकालीन मामलों में स्वास्थ्य सलाह व जानकारी',
                'आपत्कालीन नसलेल्या प्रकरणांत आरोग्य सल्ला व माहिती'
            ),
        },
    ];

    // Which centres take an emergency at any hour, by their own records.
    const open = facilitiesInUse(useFacilities())
        .filter(f => /24/.test(f.operatingHours))
        .sort((a, b) => levelRank(b.type) - levelRank(a.type));

    return (
        <Page>
            <PageHead
                title={say('Emergency services', 'आपातकालीन सेवाएँ', 'आपत्कालीन सेवा')}
                note={say('Toll-free from any phone, 24×7', 'किसी भी फ़ोन से टोल-फ्री, 24×7', 'कोणत्याही फोनवरून टोल-फ्री, 24×7')}
            />

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-6">
                <div className="min-w-0 space-y-5 lg:space-y-6">
                    <Section urgent id="numbers" title={say('Emergency helpline numbers', 'आपातकालीन हेल्पलाइन नंबर', 'आपत्कालीन हेल्पलाइन क्रमांक')}>
                        <ul className="flush divide-y divide-line">
                            {lines.map((line, i) => (
                                <li key={line.number}>
                                    <a href={`tel:${line.number}`} className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-center gap-x-4 px-4 py-4 hover:bg-red-tint sm:grid-cols-[6rem_minmax(0,1fr)_auto] sm:gap-x-6 lg:py-5">
                                        <span className={`tnum text-4xl font-bold ${i === 0 ? 'text-red' : 'text-brand'}`}>{line.number}</span>
                                        <span>
                                            <span className="block text-lg font-semibold leading-snug">{line.who}</span>
                                            <span className="block max-w-[34rem] text-ink-2">{line.when}</span>
                                        </span>
                                        <span className={`btn mt-3 max-sm:col-start-2 max-sm:justify-self-start sm:mt-0 ${i === 0 ? 'btn-danger' : ''}`}>
                                            <Icon name="phone" className="h-[1.125rem] w-[1.125rem]" />
                                            {say(`Call ${line.number}`, `${line.number} पर कॉल`, `${line.number} वर कॉल`)}
                                        </span>
                                    </a>
                                </li>
                            ))}
                        </ul>
                    </Section>

                    <Section id="tell" title={say('Information to give the operator', 'ऑपरेटर को दी जाने वाली जानकारी', 'ऑपरेटरला द्यावयाची माहिती')}>
                        <ol className="list-decimal space-y-1.5 pl-5">
                            <li>{say('Location: village, and the nearest school, temple or main road', 'स्थान: गाँव, और नज़दीकी स्कूल, मंदिर या मुख्य सड़क', 'ठिकाण: गाव, आणि जवळची शाळा, मंदिर किंवा मुख्य रस्ता')}</li>
                            <li>{say('Nature of the emergency and number of persons affected', 'आपात स्थिति का प्रकार और प्रभावित व्यक्तियों की संख्या', 'आपत्कालीन स्थितीचे स्वरूप व बाधित व्यक्तींची संख्या')}</li>
                            <li>{say('Contact number. Keep the line free for the ambulance driver.', 'संपर्क नंबर। एम्बुलेंस चालक के लिए फ़ोन खाली रखें।', 'संपर्क क्रमांक. रुग्णवाहिका चालकासाठी फोन मोकळा ठेवा.')}</li>
                        </ol>
                    </Section>
                </div>

                <div className="space-y-5 lg:space-y-6">
                    <Section side id="open" title={say('Emergency open 24 hours', '24 घंटे आपातकालीन सेवा', '24 तास आपत्कालीन सेवा')}>
                        <ul className="rows text-sm">
                            {open.map(f => (
                                <li key={f.id}>
                                    <Link href={`/facilities?id=${encodeURIComponent(f.id)}`} className="link font-semibold">{placeOf(f, language)}</Link>
                                    <span className="block text-ink-2">{levelOf(f.type).name[language]}</span>
                                </li>
                            ))}
                        </ul>
                    </Section>

                    {!staff && (
                        <Section side id="for-staff" title={say('Health staff', 'स्वास्थ्य कर्मी', 'आरोग्य कर्मचारी')}>
                            <p className="text-sm">
                                <Link href="/staff/login?next=/emergency" className="link">{say('Raise an emergency referral', 'आपातकालीन रेफरल बनाएँ', 'आपत्कालीन संदर्भ तयार करा')}</Link>{' '}
                                {say('(staff login)', '(कर्मचारी लॉगिन)', '(कर्मचारी लॉगिन)')}
                            </p>
                        </Section>
                    )}
                </div>
            </div>
        </Page>
    );
}

/* ─── For staff: the referral that goes ahead of the patient ──────────────── */

const reading = (text: string) => {
    const n = Number(text);
    return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : undefined;
};

function EmergencyReferral() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [kind, setKind] = useState<EmergencyKind>('108_TRAUMA');
    const [selectedPatientId, setSelectedPatientId] = useState('');
    const [unknownAge, setUnknownAge] = useState('');
    const [unknownGender, setUnknownGender] = useState<'M' | 'F' | 'O' | null>(null);
    const [unknownSpo2, setUnknownSpo2] = useState('');
    const [unknownPulse, setUnknownPulse] = useState('');
    const [unknownSys, setUnknownSys] = useState('');
    const [unknownDia, setUnknownDia] = useState('');
    const [targetId, setTargetId] = useState('');
    const [raising, setRaising] = useState(false);
    const [raised, setRaised] = useState<ReferralRecord | null>(null);
    const { patients, addPatient, loadPatients } = usePatientStore();
    const createReferral = useReferralStore(s => s.create);
    const session = useSession();
    const availabilityOf = useAvailability();

    useEffect(() => {
        void loadPatients();
    }, [loadPatients]);

    // This device's list, which OPD and the referral form choose from too.
    const facilities = useFacilities();
    const origin = facilityById(session?.facilityId, facilities);
    const call = KIND[kind].call;

    // This centre's patients first, newest first; then anyone else on the device.
    const choices = useMemo(() => {
        const newest = (a: Patient, b: Patient) => String(b.timestamp).localeCompare(String(a.timestamp));
        const here = patients.filter(p => p.registeredAtFacilityId === origin?.id).sort(newest);
        const elsewhere = patients.filter(p => p.registeredAtFacilityId !== origin?.id).sort(newest);
        return { here, elsewhere };
    }, [patients, origin?.id]);
    const unidentified = selectedPatientId === UNIDENTIFIED;
    const chosen = selectedPatientId && !unidentified ? patients.find(p => p.id === selectedPatientId) : undefined;

    const unknownVitals: Vitals = {
        spo2: reading(unknownSpo2) ?? 0,
        heartRate: reading(unknownPulse) ?? 0,
        ...(reading(unknownSys) && reading(unknownDia) ? { bloodPressure: { systolic: reading(unknownSys)!, diastolic: reading(unknownDia)! } } : {}),
        injuryType: KIND[kind].reason,
        ...(kind === '102_MATERNAL' ? { isPregnant: true } : {}),
    };
    const vitals: Vitals | undefined = chosen?.vitals ?? (unidentified ? unknownVitals : undefined);
    const age = chosen?.age ?? reading(unknownAge);

    // Where the patient can be treated: the same rule and list as every other referral.
    const { options, suggested } = useMemo(
        () => referralChoices(requirementsFor({ reason: KIND[kind].reason, priority: 'EMERGENCY', vitals, patientAge: age }), origin, availabilityOf, facilities),
        [origin, kind, vitals, age, availabilityOf, facilities]
    );
    const target = options.find(o => o.facility.id === targetId) ?? suggested;
    const short = target?.check.items
        .filter(i => i.state === 'SHORT')
        .map(i => needLine(i, availabilityOf(target.facility.id), language).need)
        .join(', ');

    const raise = async () => {
        if (!origin || !session || options.length === 0) return;
        const problems: string[] = [];
        if (!selectedPatientId) problems.push(say('patient', 'मरीज़', 'रुग्ण'));
        if (unidentified) {
            const a = Number(unknownAge);
            if (unknownAge.trim() === '' || !Number.isInteger(a) || a < 0 || a > 120) problems.push(say('approximate age', 'लगभग आयु', 'अंदाजे वय'));
            if (!unknownGender) problems.push(say('sex', 'लिंग', 'लिंग'));
        }
        if (!target) problems.push(say('receiving facility', 'प्राप्तकर्ता केंद्र', 'स्वीकारणारी संस्था'));
        if (problems.length > 0 || !target) {
            toast.error(say(`Required: ${problems.join(', ')}.`, `आवश्यक: ${problems.join(', ')}।`, `आवश्यक: ${problems.join(', ')}.`));
            return;
        }
        setRaising(true);
        try {
            // An unidentified patient gets a record of their own, never a shared
            // placeholder that the next emergency would overwrite.
            const patient: Patient = chosen
                ? { ...chosen, transportStatus: 'IN_TRANSIT', isSynced: false, timestamp: new Date().toISOString(), registeredAtFacilityId: chosen.registeredAtFacilityId ?? origin.id }
                : {
                      id: newPatientId('EMERGENCY'),
                      name: 'Unidentified emergency patient',
                      age: Number(unknownAge),
                      gender: unknownGender as 'M' | 'F' | 'O',
                      village: '',
                      tehsil: origin.tehsil,
                      district: origin.district,
                      vitals: unknownVitals,
                      triageStatus: 'RED',
                      triagePriority: 'EMERGENCY',
                      gps: { lat: origin.location.lat, lng: origin.location.lng },
                      isSynced: false,
                      transportStatus: 'IN_TRANSIT',
                      timestamp: new Date().toISOString(),
                      registeredAtFacilityId: origin.id,
                      chw_id: session.staffId,
                      chw_name: session.name,
                      // Recorded as an emergency, consent pending: care is never
                      // held up for the notice (lib/consent/dataConsent.ts).
                      dataConsent: emergencyConsent({ staffId: session.staffId, name: session.name }),
                  };
            try {
                await addPatient(patient);
            } catch {
                toast.error(say(
                    `Record not saved on this device. Call ${call}, and inform ${shortName(target.facility, language)} by phone.`,
                    `रिकॉर्ड इस डिवाइस पर सहेजा नहीं गया। ${call} पर कॉल करें, और ${shortName(target.facility, language)} को फ़ोन से सूचित करें।`,
                    `नोंद या उपकरणावर जतन झाली नाही. ${call} वर कॉल करा, आणि ${shortName(target.facility, language)} यांना फोनवरून कळवा.`
                ));
                return;
            }
            const v = patient.vitals;
            const measured = [
                v.spo2 ? `SpO2 ${v.spo2}%` : 'SpO2 not measured',
                v.heartRate ? `pulse ${v.heartRate}/min` : 'pulse not measured',
                v.bloodPressure ? `BP ${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}` : 'BP not measured',
            ].join(', ');
            const result = await createReferral(
                {
                    patient: { id: patient.id, name: patient.name, age: patient.age, gender: patient.gender },
                    from: { id: origin.id, name: origin.name, type: origin.type },
                    to: { id: target.facility.id, name: target.facility.name, type: target.facility.type },
                    reason: KIND[kind].reason,
                    priority: 'EMERGENCY',
                    transportMode: KIND[kind].transport,
                    clinicalSummary: `${measured}. ${chosen ? (v.injuryType || '') : 'Unidentified patient, not yet registered.'}`.trim(),
                    vitals: v,
                },
                session
            );
            if (!result.ok) {
                toast.error(say(
                    `${result.message}. Call ${call}, and inform the receiving facility by phone.`,
                    `${result.message}। ${call} पर कॉल करें, और केंद्र को फ़ोन से सूचित करें।`,
                    `${result.message}. ${call} वर कॉल करा, आणि संस्थेला फोनवरून कळवा.`
                ));
                return;
            }
            setRaised(result.value);
            window.scrollTo({ top: 0 });
        } finally {
            setRaising(false);
        }
    };

    const startOver = () => {
        setRaised(null); setSelectedPatientId(''); setUnknownAge(''); setUnknownGender(null);
        setUnknownSpo2(''); setUnknownPulse(''); setUnknownSys(''); setUnknownDia(''); setTargetId('');
    };

    if (!origin) return null;
    if (raised) return <Raised referral={raised} call={call} onAnother={startOver} />;

    const patientOption = (p: Patient) => (
        <option key={p.id} value={p.id}>{p.name}, {p.age}{p.village ? `, ${p.village}` : ''}</option>
    );
    const optional = say('optional', 'वैकल्पिक', 'ऐच्छिक');

    return (
        <Page>
            <PageHead
                title={say('Emergency referral', 'आपातकालीन रेफरल', 'आपत्कालीन संदर्भ')}
                note={say(
                    'Ambulance to be called separately on 108 or 102.',
                    'एम्बुलेंस के लिए 108 या 102 पर अलग से कॉल करें।',
                    'रुग्णवाहिकेसाठी 108 किंवा 102 वर स्वतंत्रपणे कॉल करा.'
                )}
            >
                <a href="tel:108" className="btn btn-danger"><Icon name="phone" className="h-[1.125rem] w-[1.125rem]" />{say('Call 108', '108 पर कॉल', '108 वर कॉल')}</a>
                <a href="tel:102" className="btn"><Icon name="phone" className="h-[1.125rem] w-[1.125rem]" />{say('Call 102', '102 पर कॉल', '102 वर कॉल')}</a>
            </PageHead>

            <Section title={say('Referral details', 'रेफरल का विवरण', 'संदर्भाचा तपशील')} aside={shortName(origin, language)}>
                <form onSubmit={e => { e.preventDefault(); void raise(); }} noValidate className="form-parts flush">
                    <FieldGroup title={say('Type of emergency', 'आपात स्थिति का प्रकार', 'आपत्कालीन स्थितीचा प्रकार')}>
                        <fieldset>
                            <legend className="sr-only">{say('Type of emergency', 'आपात स्थिति का प्रकार', 'आपत्कालीन स्थितीचा प्रकार')}</legend>
                            {([
                                ['108_TRAUMA', say('Accident, stroke, shock or heart attack', 'दुर्घटना, लकवा, शॉक या दिल का दौरा', 'अपघात, पक्षाघात, शॉक किंवा हृदयविकाराचा झटका')],
                                ['102_MATERNAL', say('Pregnancy: bleeding, convulsions or obstructed labour', 'गर्भावस्था: रक्तस्राव, दौरे या अवरुद्ध प्रसव', 'गरोदरपण: रक्तस्राव, झटके किंवा अडलेली प्रसूती')],
                                ['PEDIATRIC_EMERGENCY', say('Newborn or child with danger signs', 'नवजात या बच्चे में ख़तरे के लक्षण', 'नवजात किंवा बालकात धोक्याची लक्षणे')],
                            ] as [EmergencyKind, string][]).map(([value, text]) => (
                                <label key={value} className="flex cursor-pointer items-baseline gap-3 py-1.5">
                                    <input type="radio" name="kind" checked={kind === value} onChange={() => { setKind(value); setTargetId(''); }} className="h-[1.125rem] w-[1.125rem] shrink-0 translate-y-0.5" />
                                    <span className="sm:w-[26rem]">{text}</span>
                                    <span className="shrink-0 text-sm text-ink-2 max-sm:ml-auto">{say(`Call ${KIND[value].call}`, `कॉल ${KIND[value].call}`, `कॉल ${KIND[value].call}`)}</span>
                                </label>
                            ))}
                        </fieldset>
                    </FieldGroup>

                    <FieldGroup title={say('Patient', 'मरीज़', 'रुग्ण')} split>
                        <Field label={say('Name', 'नाम', 'नाव')} htmlFor="emg-patient" className="max-xl:sm:max-w-[32rem]">
                            <select id="emg-patient" value={selectedPatientId} onChange={e => setSelectedPatientId(e.target.value)} className="input">
                                <option value="">{say('Select patient', 'मरीज़ चुनें', 'रुग्ण निवडा')}</option>
                                <option value={UNIDENTIFIED}>{say('Unidentified or not registered', 'अज्ञात या अपंजीकृत', 'अनोळखी किंवा नोंदणी नसलेले')}</option>
                                {choices.here.length > 0 && (
                                    <optgroup label={say(`Registered at ${shortName(origin, language)}`, `${shortName(origin, language)} में पंजीकृत`, `${shortName(origin, language)} येथे नोंदणी`)}>{choices.here.map(patientOption)}</optgroup>
                                )}
                                {choices.elsewhere.length > 0 && (
                                    <optgroup label={say('Other patients on this device', 'इस डिवाइस पर अन्य मरीज़', 'या उपकरणावरील इतर रुग्ण')}>{choices.elsewhere.map(patientOption)}</optgroup>
                                )}
                            </select>
                        </Field>

                        {unidentified && (
                            <div className="grid grid-cols-1 gap-4 max-xl:sm:max-w-[32rem] sm:grid-cols-2">
                                <Field label={say('Approximate age (years)', 'लगभग आयु (वर्ष)', 'अंदाजे वय (वर्षे)')} htmlFor="emg-age">
                                    <input id="emg-age" type="number" inputMode="numeric" min={0} max={120} value={unknownAge} onChange={e => setUnknownAge(e.target.value)} className="input tnum" />
                                </Field>
                                <div>
                                    <p id="emg-sex" className="label">{say('Sex', 'लिंग', 'लिंग')}</p>
                                    <Segmented
                                        labelledBy="emg-sex"
                                        value={unknownGender}
                                        onChange={setUnknownGender}
                                        options={[
                                            { value: 'F', label: say('Female', 'महिला', 'स्त्री') },
                                            { value: 'M', label: say('Male', 'पुरुष', 'पुरुष') },
                                            { value: 'O', label: say('Other', 'अन्य', 'इतर') },
                                        ]}
                                    />
                                </div>
                                <Field label="SpO2, %" htmlFor="emg-spo2" optional={optional}>
                                    <input id="emg-spo2" type="number" inputMode="numeric" min={50} max={100} value={unknownSpo2} onChange={e => setUnknownSpo2(e.target.value)} className="input tnum" />
                                </Field>
                                <Field label={say('Pulse (per minute)', 'नाड़ी (प्रति मिनट)', 'नाडी (प्रति मिनिट)')} htmlFor="emg-pulse" optional={optional}>
                                    <input id="emg-pulse" type="number" inputMode="numeric" min={20} max={250} value={unknownPulse} onChange={e => setUnknownPulse(e.target.value)} className="input tnum" />
                                </Field>
                                <Field label={say('Systolic BP (mmHg)', 'सिस्टोलिक बीपी (mmHg)', 'सिस्टोलिक बीपी (mmHg)')} htmlFor="emg-sys" optional={optional}>
                                    <input id="emg-sys" type="number" inputMode="numeric" min={50} max={260} value={unknownSys} onChange={e => setUnknownSys(e.target.value)} className="input tnum" />
                                </Field>
                                <Field label={say('Diastolic BP (mmHg)', 'डायस्टोलिक बीपी (mmHg)', 'डायस्टोलिक बीपी (mmHg)')} htmlFor="emg-dia" optional={optional}>
                                    <input id="emg-dia" type="number" inputMode="numeric" min={20} max={180} value={unknownDia} onChange={e => setUnknownDia(e.target.value)} className="input tnum" />
                                </Field>
                            </div>
                        )}

                        {chosen && (
                            <Facts
                                className="border border-line max-xl:sm:max-w-[32rem]"
                                items={([
                                    [say('Recorded', 'दर्ज', 'नोंद'), dateTime(chosen.timestamp, language)],
                                    ['SpO2', chosen.vitals.spo2 ? `${chosen.vitals.spo2}%` : null],
                                    [say('Pulse', 'नाड़ी', 'नाडी'), chosen.vitals.heartRate ? say(`${chosen.vitals.heartRate} per minute`, `${chosen.vitals.heartRate} प्रति मिनट`, `${chosen.vitals.heartRate} प्रति मिनिट`) : null],
                                    [say('Blood pressure', 'रक्तचाप', 'रक्तदाब'), chosen.vitals.bloodPressure ? `${chosen.vitals.bloodPressure.systolic}/${chosen.vitals.bloodPressure.diastolic} mmHg` : null],
                                    [say('Complaint', 'शिकायत', 'तक्रार'), chosen.vitals.injuryType || null],
                                ] as [string, string | null][]).map(([name, value]) => [name, value ?? <span key={name} className="text-ink-2">{say('Not recorded', 'दर्ज नहीं', 'नोंद नाही')}</span>] as const)}
                            />
                        )}
                    </FieldGroup>

                    {options.length > 0 && (
                        <FieldGroup title={say('Receiving facility', 'प्राप्तकर्ता केंद्र', 'स्वीकारणारी संस्था')} split>
                            <Field label={say('Name of facility', 'केंद्र का नाम', 'संस्थेचे नाव')} htmlFor="emg-target" className="max-xl:sm:max-w-[32rem]">
                                <select id="emg-target" value={target?.facility.id ?? ''} onChange={e => setTargetId(e.target.value)} className="input">
                                    {!target && <option value="">{say('Select', 'चुनें', 'निवडा')}</option>}
                                    {options.map(o => (
                                        <option key={o.facility.id} value={o.facility.id}>
                                            {shortName(o.facility, language)} ({o.distanceKm.toFixed(0)} km)
                                            {o.check.overall === 'SHORT' && say(', shortage', ', कमी', ', कमतरता')}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                            {target && <Facts
                                className="border border-line max-xl:sm:max-w-[32rem] sm:[--facts:13rem]"
                                items={[
                                    [say('Distance', 'दूरी', 'अंतर'), say(`About ${target.distanceKm.toFixed(0)} km by road`, `सड़क से लगभग ${target.distanceKm.toFixed(0)} किमी`, `रस्त्याने सुमारे ${target.distanceKm.toFixed(0)} किमी`)],
                                    [say('Travel time', 'यात्रा समय', 'प्रवासाची वेळ'), say(`About ${Math.round(travelMinutes(target.distanceKm))} minutes by ambulance`, `एम्बुलेंस से लगभग ${Math.round(travelMinutes(target.distanceKm))} मिनट`, `रुग्णवाहिकेने सुमारे ${Math.round(travelMinutes(target.distanceKm))} मिनिटे`)],
                                    REFERRALS_ONLY ? [say('Phone number', 'फ़ोन नंबर', 'फोन क्रमांक'),
                                        <a key="phone" href={`tel:${target.facility.contact.replace(/[^\d+]/g, '')}`} className="link tnum">{target.facility.contact}</a>] : [say('Beds, equipment and staff', 'बिस्तर, उपकरण और कर्मचारी', 'खाटा, उपकरणे आणि कर्मचारी'),
                                        target.check.overall === 'OK'
                                            ? say('Available', 'उपलब्ध', 'उपलब्ध')
                                            : target.check.overall === 'SHORT'
                                              ? <><strong className="font-semibold text-red">{say('Not available:', 'उपलब्ध नहीं:', 'उपलब्ध नाही:')}</strong> {short}</>
                                              : say('Not reported', 'सूचना प्राप्त नहीं', 'माहिती प्राप्त नाही')],
                                ]}
                            />}
                        </FieldGroup>
                    )}

                    <div className="border-t border-brand-line px-4 py-4">
                        <button type="submit" disabled={raising} className="btn btn-danger btn-lg w-full sm:w-auto">
                            {raising ? say('Sending', 'भेजा जा रहा है', 'पाठवत आहे') : say('Send emergency referral', 'आपातकालीन रेफरल भेजें', 'आपत्कालीन संदर्भ पाठवा')}
                        </button>
                        <p className="mt-2 text-sm text-ink-2">{say(`After sending, call ${call} for the ambulance.`, `भेजने के बाद एम्बुलेंस के लिए ${call} पर कॉल करें।`, `पाठवल्यानंतर रुग्णवाहिकेसाठी ${call} वर कॉल करा.`)}</p>
                    </div>
                </form>
            </Section>
        </Page>
    );
}

/** After it is raised: the call still to make, and where the record has got to. */
function Raised({ referral, call, onAnother }: { referral: ReferralRecord; call: '108' | '102'; onAnother: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const centre = centreLabel(referral.toFacilityId, referral.toFacilityName, language);
    // The live copy, so the page follows the referral from Created to Sent and on.
    const live = useReferralStore(s => s.referrals.find(r => r.id === referral.id)) ?? referral;

    // Sending writes the referral to this device and queues it; the upload
    // happens when there is a network. Until this says UPLOADED, nobody at the
    // other end has seen it.
    const [upload, setUpload] = useState<UploadStatus>('PENDING');
    const refresh = useCallback(async () => setUpload(await uploadStatusOf('REFERRAL', referral.id)), [referral.id]);
    useEffect(() => {
        void refresh();
        const timer = setInterval(() => void flushOutbox().then(refresh), 5000);
        return () => clearInterval(timer);
    }, [refresh]);

    return (
        <Page>
            <PageHead title={say(`Call ${call} for the ambulance`, `एम्बुलेंस के लिए ${call} पर कॉल करें`, `रुग्णवाहिकेसाठी ${call} वर कॉल करा`)} />
            <a href={`tel:${call}`} className="btn btn-danger btn-lg mb-5">
                <Icon name="phone" />{say(`Call ${call}`, `${call} पर कॉल करें`, `${call} वर कॉल करा`)}
            </a>

            <Section title={say('Referral details', 'रेफरल का विवरण', 'संदर्भाचा तपशील')}>
                <Facts
                    className="mb-4"
                    items={[
                        [say('Referral number', 'रेफरल संख्या', 'संदर्भ क्रमांक'), referralNumber(referral.id)],
                        [say('Patient', 'मरीज़', 'रुग्ण'), referral.patientName],
                        [say('Referred to', 'जहाँ रेफर किया गया', 'संदर्भित संस्था'), centre],
                        [say('Status', 'स्थिति', 'स्थिती'), standingWord(live, language)],
                    ]}
                />

                <Upload status={upload} centre={centre} onRetry={() => void flushOutbox().then(refresh)} />

                {/* A departure can be recorded only after the receiver has accepted
                    (lib/referrals/workflow.ts); a message can be sent at any time. */}
                <p className="mt-4 max-w-text text-sm text-ink-2">
                    {say(
                        `Send the ambulance number to ${centre} as a message on the referral. The departure can be recorded after ${centre} accepts.`,
                        `एम्बुलेंस का नंबर रेफरल में संदेश के रूप में ${centre} को भेजें। रवानगी ${centre} के स्वीकार करने के बाद दर्ज की जा सकती है।`,
                        `रुग्णवाहिकेचा क्रमांक संदर्भातील संदेशाद्वारे ${centre} यांना पाठवा. ${centre} यांनी स्वीकारल्यानंतर प्रस्थान नोंदवता येते.`
                    )}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                    <Link href="/referrals" className="btn">{say('View referral', 'रेफरल देखें', 'संदर्भ पाहा')}</Link>
                    <button type="button" onClick={onAnother} className="btn">{say('New emergency referral', 'नया आपातकालीन रेफरल', 'नवीन आपत्कालीन संदर्भ')}</button>
                </div>
            </Section>
        </Page>
    );
}

/**
 * Where the record is, and what to do about it. "Waiting" is not a failure: it
 * is how a device with no signal normally is. But it means nobody at the other
 * end has seen this yet, and that has to be on the screen.
 */
function Upload({ status, centre, onRetry }: { status: UploadStatus; centre: string; onRetry: () => void }) {
    const say = useSay();
    if (status === 'UPLOADED') {
        return (
            <Notice role="status">
                <strong className="font-semibold">{say('Record sent.', 'रिकॉर्ड भेजा गया।', 'नोंद पाठवली.')}</strong>{' '}
                {say(
                    `Shown on the pre-arrival board of ${centre}.`,
                    `${centre} के आगमन-पूर्व बोर्ड पर दर्ज।`,
                    `${centre} येथील आगमनपूर्व फलकावर नोंद.`
                )}
            </Notice>
        );
    }
    if (status === 'BLOCKED') {
        return (
            <Notice tone="danger" role="alert">
                <strong className="font-semibold">{say(`Inform ${centre} by phone.`, `${centre} को फ़ोन से सूचित करें।`, `${centre} यांना फोनवरून कळवा.`)}</strong>{' '}
                {say(
                    'Record not accepted by the district service. It is saved on this device and will be sent again when the app is next opened.',
                    'जिला सेवा ने रिकॉर्ड स्वीकार नहीं किया। यह इस डिवाइस पर सहेजा है और ऐप अगली बार खुलने पर फिर भेजा जाएगा।',
                    'जिल्हा सेवेने नोंद स्वीकारली नाही. ती या उपकरणावर जतन आहे आणि ॲप पुढच्या वेळी उघडल्यावर पुन्हा पाठवली जाईल.'
                )}
            </Notice>
        );
    }
    return (
        <Notice tone="attention" role="status">
            <strong className="font-semibold">
                {status === 'UNKNOWN'
                    ? say('Status of sending not known.', 'भेजे जाने की स्थिति ज्ञात नहीं।', 'पाठवल्याची स्थिती माहिती नाही.')
                    : say('Saved on this device. Not yet sent.', 'इस डिवाइस पर सहेजा गया। अभी भेजा नहीं गया।', 'या उपकरणावर जतन झाले. अजून पाठवले नाही.')}
            </strong>{' '}
            {say(
                `Inform ${centre} by phone until it is sent.`,
                `भेजे जाने तक ${centre} को फ़ोन से सूचित करें।`,
                `पाठवले जाईपर्यंत ${centre} यांना फोनवरून कळवा.`
            )}{' '}
            {status !== 'UNKNOWN' && <button type="button" onClick={onRetry} className="btn-text">{say('Send now', 'अभी भेजें', 'आता पाठवा')}</button>}
        </Notice>
    );
}
