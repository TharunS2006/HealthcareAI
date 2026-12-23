/**
 * Register a patient: who they are, their vital signs, triage on this device,
 * and a token for the OPD queue. A RED result raises an emergency referral at
 * once.
 *
 * The form starts empty for every patient. A name, ABHA number or vital sign
 * left over from the last one is a careless press away from being saved
 * against the wrong person. What the worker typed becomes vital signs in
 * lib/triage/intake.ts, which refuses to invent a reading that was not taken.
 *
 * A new record that looks like one already on this device is not saved until
 * the worker has said whether it is the same person (lib/patients/duplicates.ts).
 */

'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import TriageSlip from '@/components/opd/TriageSlip';
import VitalInput, { NotMeasured, SeverityNote } from '@/components/opd/VitalInput';
import WaitingNow, { WaitingCount } from '@/components/opd/WaitingNow';
import DataConsentFields, { ConsentOnRecord } from '@/components/shared/DataConsentFields';
import DraftTranslationNotice from '@/components/shared/DraftTranslationNotice';
import RestoreRecords from '@/components/shared/RestoreRecords';
import { Segmented } from '@/components/ui/Choice';
import Field, { FieldGroup } from '@/components/ui/Field';
import Icon from '@/components/ui/Icon';
import { Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { TriageTag } from '@/components/ui/Tag';
import { can } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability } from '@/lib/capacity/useAvailability';
import { DEPLOYMENT } from '@/lib/config/deployment';
import { PRODUCTION } from '@/lib/config/mode';
import { buildConsent, consentProblems, consentStatus, EMPTY_CONSENT, type ConsentDraft } from '@/lib/consent/dataConsent';
import { shortName } from '@/lib/data/levels';
import { referralChoices, useFacilities } from '@/lib/facilities/directory';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { useVoiceInput } from '@/lib/hooks/useVoiceInput';
import { newPatientId, newQueueEntryId } from '@/lib/ids';
import { likelyDuplicates, normalisePhone, searchPatients, type DuplicateMatch, type DuplicateReason } from '@/lib/patients/duplicates';
import { applyReview, type TriageReview } from '@/lib/pilot/triageReview';
import { nextTokenNumber } from '@/lib/queue/token';
import { dangerSignsFor } from '@/lib/triage/dangerSigns';
import { EMPTY_INTAKE, readIntake, type Avpu, type IntakeDraft, type Unmeasurable } from '@/lib/triage/intake';
import { classifyTriage, type TriageResult } from '@/lib/triage/model';
import { consciousnessSeverity, pressureSeverity, severityOf } from '@/lib/triage/readings';
import { recordNumber } from '@/lib/utils/recordNumber';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useQueueStore } from '@/stores/queueStore';
import { useReferralStore } from '@/stores/referralStore';
import type { QueueEntry } from '@/types/facility';
import type { Patient, ReferralRecord, TriageStatus } from '@/types/patient';

const num = (text: string) => (text.trim() === '' ? undefined : Number(text));

/** As many records as the search lists. */
const FOUND = 8;

const matched = (why: DuplicateReason, say: Say): string => ({
    ABHA: say('Same ABHA number', 'ABHA नंबर समान', 'ABHA क्रमांक सारखा'),
    PHONE_AND_NAME: say('Same phone number, similar name', 'फ़ोन नंबर समान, नाम मिलता-जुलता', 'फोन क्रमांक सारखा, नाव मिळतेजुळते'),
    PHONE_AND_AGE: say('Same phone number, sex and age', 'फ़ोन नंबर, लिंग और आयु समान', 'फोन क्रमांक, लिंग व वय सारखे'),
    NAME_AND_VILLAGE: say('Similar name; same sex, age and village', 'नाम मिलता-जुलता; लिंग, आयु और गाँव समान', 'नाव मिळतेजुळते; लिंग, वय व गाव सारखे'),
})[why];

/** Evaluation builds only: "Fill the form" in the demo tools opens this page with ?demo=1. */
function FilledForDemo({ fill }: { fill: () => void }) {
    const router = useRouter();
    const asked = useSearchParams().get('demo') === '1';
    const latest = useRef(fill);
    latest.current = fill;
    useEffect(() => {
        if (!asked) return;
        latest.current();
        router.replace('/opd');
    }, [asked, router]);
    return null;
}

export default function OPDPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const { patients, addPatient, updatePatient, loadPatients } = usePatientStore();
    const { addQueueEntry, raiseEntryPriority, loadQueue } = useQueueStore();
    const createReferral = useReferralStore(s => s.create);
    // The patient is registered at the signed-in worker's own centre, and any
    // referral is raised from it.
    const session = useSession();
    const facilities = useFacilities();
    const facility = facilities.find(f => f.id === session?.facilityId);
    const facilityId = facility?.id;
    const availabilityOf = useAvailability();

    // The waiting list beside the form, and the last token given: the next
    // token's number follows from it.
    useEffect(() => {
        void loadPatients();
        if (facilityId) void loadQueue(facilityId);
    }, [loadPatients, loadQueue, facilityId]);

    const [search, setSearch] = useState('');
    const [found, setFound] = useState<Patient[] | null>(null);
    const [patientId, setPatientId] = useState('');
    const [name, setName] = useState('');
    const [ageText, setAgeText] = useState('');
    const [gender, setGender] = useState<'M' | 'F' | 'O' | null>(null);
    const [phone, setPhone] = useState('');
    const [village, setVillage] = useState('');
    const [abhaId, setAbhaId] = useState('');
    const [aadhaarLast4, setAadhaarLast4] = useState('');
    const [consentDraft, setConsentDraft] = useState<ConsentDraft>({ ...EMPTY_CONSENT, language });

    const [draft, setDraft] = useState<IntakeDraft>(EMPTY_INTAKE);
    const setField = <K extends keyof IntakeDraft>(field: K, value: IntakeDraft[K]) => setDraft(d => ({ ...d, [field]: value }));
    const unmeasured = draft.unmeasured ?? [];
    const setUnmeasured = (reading: Unmeasurable) => (on: boolean) => setField('unmeasured', on ? [...unmeasured, reading] : unmeasured.filter(r => r !== reading));

    const { isListening, isSupported, isTranscribing, engine, error: voiceError, transcript, startListening, stopListening } = useVoiceInput();
    useEffect(() => {
        if (transcript) setDraft(d => ({ ...d, complaint: d.complaint ? `${d.complaint}; ${transcript}` : transcript }));
    }, [transcript]);

    const [busy, setBusy] = useState(false);
    const [problems, setProblems] = useState<string[]>([]);
    /** Records on this device that may be the person on the form. */
    const [alike, setAlike] = useState<DuplicateMatch[]>([]);
    const [done, setDone] = useState<{ result: TriageResult; token: string; patient: Patient; referral: ReferralRecord | null } | null>(null);
    // The clinician's own triage for this patient (lib/pilot/triageReview.ts).
    const [review, setReview] = useState<TriageReview | null>(null);

    // A returning patient keeps the consent already recorded. Only an emergency
    // registration's pending consent, or none, is asked for again.
    const existingPatient = patientId ? patients.find(p => p.id === patientId) : undefined;
    const consentOnFile = existingPatient && consentStatus(existingPatient) === 'RECORDED' ? existingPatient.dataConsent : undefined;

    const clear = () => {
        setPatientId(''); setName(''); setAgeText(''); setGender(null); setPhone(''); setVillage('');
        setAbhaId(''); setAadhaarLast4(''); setSearch(''); setFound(null); setDraft(EMPTY_INTAKE);
        setConsentDraft({ ...EMPTY_CONSENT, language }); setProblems([]); setAlike([]); setDone(null); setReview(null);
        window.scrollTo({ top: 0 });
    };

    // Evaluation builds only: a fictional woman with the danger signs of
    // pre-eclampsia, so that a RED result can be shown. The worker still runs
    // the triage.
    const fillDemo = () => {
        clear();
        setName('Priya Rahane'); setAgeText('24'); setGender('F'); setVillage('Pemgiri');
        setDraft({
            ...EMPTY_INTAKE,
            spo2: '94', pulse: '118', systolic: '168', diastolic: '112', respiratoryRate: '24',
            temperature: '98.8', avpu: 'VOICE', pregnant: true, gestationalWeeks: '34',
            complaint: '34 weeks pregnant. Severe headache and blurred vision since morning, swelling of face and feet, one fit (convulsion) at home an hour ago; drowsy since.',
        });
        setConsentDraft({ ...EMPTY_CONSENT, basis: 'CONSENT', language });
    };

    const identify = (p: Patient) => {
        setPatientId(p.id); setName(p.name); setAgeText(String(p.age)); setGender(p.gender); setPhone(p.phone || '');
        setVillage(p.village || ''); setAbhaId(p.abhaId || ''); setAadhaarLast4(p.aadhaarLast4 || '');
        setFound(null); setSearch(''); setProblems([]); setAlike([]);
    };

    /** Who they are, not how they were last time: today's vital signs are measured today. */
    const pick = (p: Patient) => {
        identify(p);
        setDraft({ ...EMPTY_INTAKE, pregnant: Boolean(p.vitals?.isPregnant) });
        setConsentDraft({ ...EMPTY_CONSENT, language });
    };

    /** The person on the form turns out to be registered already. What was measured today stays. */
    const samePerson = (p: Patient) => {
        identify(p);
        toast.success(say(`Record opened: ${p.name}. Run triage again.`, `रिकॉर्ड खोला गया: ${p.name}। ट्राइएज फिर करें।`, `नोंद उघडली: ${p.name}. ट्राइएज पुन्हा करा.`));
    };

    // A scanned wristband types the record's id and presses Enter. Two people
    // can share a name, so more than one match is shown to choose from.
    const find = (e: React.FormEvent) => {
        e.preventDefault();
        const matches = searchPatients(search, patients, FOUND + 1);
        if (matches.length === 1) pick(matches[0]);
        else setFound(matches);
    };

    /** `others`: records the worker has said belong to someone else. */
    const register = (others: readonly string[] = []) => {
        // Nothing is registered or triaged until the record is complete and
        // plausible (lib/triage/intake.ts).
        const age = Number(ageText);
        const missing: string[] = [];
        if (!facility) missing.push(say('No facility is assigned to this account', 'इस खाते को कोई केंद्र नहीं दिया गया है', 'या खात्यास कोणतीही संस्था नेमून दिलेली नाही'));
        if (!name.trim()) missing.push(say('Full name', 'पूरा नाम', 'पूर्ण नाव'));
        if (ageText.trim() === '' || !Number.isInteger(age) || age < 0 || age > 120) missing.push(say('Age, a whole number from 0 to 120', 'आयु, 0 से 120 तक पूरी संख्या', 'वय, 0 ते 120 मधील पूर्ण संख्या'));
        if (!gender) missing.push(say('Sex', 'लिंग', 'लिंग'));
        if (!village.trim()) missing.push(say('Village', 'गाँव', 'गाव'));
        if (phone.trim() && !normalisePhone(phone)) missing.push(say('Phone number, 10 digits', 'फ़ोन नंबर, 10 अंक', 'फोन क्रमांक, 10 अंक'));
        const intake = readIntake(draft, Number.isInteger(age) ? age : undefined, language);
        missing.push(...intake.problems.map(p => p.message));
        // The data notice: once per patient, recorded with the registration.
        if (!consentOnFile) missing.push(...consentProblems(consentDraft, Number.isInteger(age) ? age : undefined, true, language));
        setProblems(missing);
        setAlike([]);
        if (missing.length > 0 || !intake.vitals || !facility || !gender) return;

        // A second record for one person splits their history.
        if (!patientId) {
            const similar = likelyDuplicates({ name, age, gender, phone, village, abhaId }, patients).filter(match => !others.includes(match.patient.id));
            setAlike(similar);
            if (similar.length > 0) return;
        }

        const vitals = intake.vitals;
        const patientGender = gender;
        const dataConsent = consentOnFile ?? (session ? buildConsent(consentDraft, { staffId: session.staffId, name: session.name }, new Date(), existingPatient?.dataConsent) : undefined);
        setReview(null);
        setBusy(true);

        // A moment for the button to say so: classifying can hold the page.
        setTimeout(async () => {
            const result = await classifyTriage(vitals);
            const prefix = result.status === 'RED' ? 'EMG' : result.status === 'YELLOW' ? 'URG' : 'GEN';
            const queue = useQueueStore.getState().queue;
            const token = nextTokenNumber(queue, facility.id, prefix);

            const id = patientId || newPatientId();
            // A returning patient keeps their history (visits, high-risk flags,
            // earlier triage reviews, consent) with today's details on top. Only
            // an earlier episode's transport state is dropped.
            const history: Partial<Patient> = existingPatient ? { ...existingPatient } : {};
            delete history.transportStatus;
            const earlierFlags = existingPatient?.highRiskFlags ?? [];
            const patient: Patient = {
                ...history,
                id,
                name: name.trim(),
                age,
                gender: patientGender,
                phone: phone.trim(),
                village: village.trim(),
                // Where the registering centre is; the patient's own address
                // is the village above.
                tehsil: facility.tehsil,
                district: facility.district,
                state: DEPLOYMENT.statisticsState || undefined,
                languagePreference: language,
                abhaId,
                aadhaarLast4,
                vitals,
                triageStatus: result.status,
                triagePriority: result.priority,
                gps: { lat: facility.location.lat, lng: facility.location.lng },
                timestamp: new Date().toISOString(),
                isSynced: false,
                registeredAtFacilityId: facility.id,
                ...(session ? { chw_id: session.staffId, chw_name: session.name } : {}),
                ...(dataConsent ? { dataConsent } : {}),
                highRiskFlags: vitals.isPregnant && !earlierFlags.some(f => f.type === 'MATERNAL')
                    ? [
                          ...earlierFlags,
                          {
                              type: 'MATERNAL',
                              severity: 'HIGH',
                              identifiedDate: new Date().toISOString(),
                              nextFollowUpDate: new Date(Date.now() + 7 * 86400000).toISOString(),
                              notes: 'High-risk maternal ANC follow-up',
                          },
                      ]
                    : earlierFlags,
            };

            try {
                await addPatient(patient);
            } catch {
                toast.error(say('The patient could not be saved on this device. Nothing was registered.', 'मरीज़ इस डिवाइस पर सहेजा नहीं जा सका। कुछ भी दर्ज नहीं हुआ।', 'रुग्णाची नोंद या उपकरणावर जतन झाली नाही. काहीही नोंदवले गेले नाही.'));
                setBusy(false);
                return;
            }

            const entry: QueueEntry = {
                id: newQueueEntryId(),
                tokenNumber: token,
                sequence: queue.length + 1,
                patientId: id,
                patientName: patient.name,
                patientAge: age,
                patientGender,
                facilityId: facility.id,
                facilityName: facility.name,
                registeredAt: new Date().toISOString(),
                priority: result.priority,
                chiefComplaint: vitals.injuryType || 'Not recorded',
                status: 'WAITING',
                roomNo: result.status === 'RED' ? 'Emergency stabilisation' : facility.type === 'SC' ? 'Sub-Centre consultation (ANM / CHO)' : 'Medical Officer OPD',
                consultingDoctor: facility.medicalOfficerInCharge ?? 'Medical Officer',
            };
            void addQueueEntry(entry);

            // RED: raise the emergency referral at once. It goes to the centre
            // above this one, unless that centre's reported beds, equipment or
            // specialists show it cannot take this patient; then to the nearest
            // that can (the same rule as the referral form). Saved here first; it
            // shows as Sent only when the network confirms.
            let referral: ReferralRecord | null = null;
            if (result.status === 'RED') {
                const bp = vitals.bloodPressure;
                // What the receiving doctor reads: the complaint, what was found, and the two
                // readings everyone asks for. In English, as the rest of the shared record.
                const reason = [vitals.injuryType?.trim().replace(/[.\s]+$/, ''), result.reasoning.replace(/\.$/, ''), `SpO2 ${vitals.spo2 > 0 ? `${vitals.spo2}%` : 'not measured'}, BP ${bp ? `${bp.systolic}/${bp.diastolic}` : 'not measured'}`].filter(Boolean).join('. ');
                const parent = referralChoices(requirementsFor({ reason, priority: 'EMERGENCY', vitals, patientAge: age }), facility, availabilityOf, facilities).suggested?.facility;
                if (session && parent && can(session.role, 'referral:create')) {
                    const raised = await createReferral(
                        {
                            patient: { id, name: patient.name, age, gender: patientGender },
                            from: { id: facility.id, name: facility.name, type: facility.type },
                            to: { id: parent.id, name: parent.name, type: parent.type },
                            reason,
                            priority: 'EMERGENCY',
                            // Mothers and newborns travel on the 102 Janani Shishu service.
                            transportMode: vitals.isPregnant || vitals.recentDelivery ? 'AMBULANCE_102' : 'AMBULANCE_108',
                            vitals,
                        },
                        session
                    );
                    if (raised.ok) {
                        referral = raised.value;
                    } else {
                        toast.error(say(`The referral could not be raised: ${raised.message}. Refer by phone.`, `रेफरल नहीं बन सका: ${raised.message}। फ़ोन से रेफर करें।`, `संदर्भ तयार झाला नाही: ${raised.message}. फोनवरून पाठवा.`), { duration: 9000 });
                    }
                } else {
                    toast.error(say('Red. Raise a referral on the Referrals page now.', 'लाल। अभी रेफरल पृष्ठ से रेफरल बनाएँ।', 'लाल. आत्ताच संदर्भ पानावरून संदर्भ तयार करा.'), { duration: 9000 });
                }
            }

            setDone({ result, token, patient, referral });
            setBusy(false);
            window.scrollTo({ top: 0 });
        }, 50);
    };

    const recordReview = async (clinician: TriageStatus) => {
        if (!session || !facility || !done) return;
        const current = usePatientStore.getState().patients.find(p => p.id === done.patient.id) ?? done.patient;
        const entry: TriageReview = {
            at: new Date().toISOString(),
            facilityId: facility.id,
            tool: done.result.status,
            decisionSource: done.result.decisionSource,
            clinician,
            reviewerId: session.staffId,
            reviewerRole: session.role,
            reviewerName: session.name,
        };
        const updated = applyReview(current, entry);
        try {
            await updatePatient(updated);
        } catch {
            toast.error(say('Your triage could not be saved on this device. Try again.', 'आपका ट्राइएज सहेजा नहीं जा सका। फिर कोशिश करें।', 'तुमचे ट्राइएज जतन झाले नाही. पुन्हा प्रयत्न करा.'));
            return;
        }
        setDone({ ...done, patient: updated });
        setReview(entry);
        // Raised: the waiting token moves up with it.
        if (updated.triagePriority && updated.triagePriority !== current.triagePriority) {
            const token = useQueueStore.getState().queue.find(q => q.patientId === updated.id && q.facilityId === facility.id && q.status === 'WAITING');
            if (token) await raiseEntryPriority(token.id, updated.triagePriority);
        }
        if (clinician === 'RED' && done.result.status !== 'RED') {
            toast.error(say('You rated this patient red. Raise an emergency referral on the Referrals page now.', 'आपने इस मरीज़ को लाल माना। अभी रेफरल पृष्ठ से आपातकालीन रेफरल बनाएँ।', 'तुम्ही या रुग्णाला लाल ठरवले. आत्ताच संदर्भ पानावरून आपत्कालीन संदर्भ तयार करा.'), { duration: 9000 });
        } else {
            toast.success(say('Your triage is recorded', 'आपका ट्राइएज दर्ज हुआ', 'तुमचे ट्राइएज नोंदवले'));
        }
    };

    const optional = say('optional', 'वैकल्पिक', 'ऐच्छिक');
    const signs = dangerSignsFor({ pregnant: draft.pregnant, child: draft.child, postpartum: draft.recentDelivery });
    // The marks beside the readings use the limits triage will use for this age.
    const who = { ageYears: num(ageText), childAgeMonths: draft.child ? num(draft.childAgeMonths) : undefined };
    const sexOf = (p: Patient) => (p.gender === 'F' ? say('female', 'महिला', 'स्त्री') : p.gender === 'M' ? say('male', 'पुरुष', 'पुरुष') : say('other', 'अन्य', 'इतर'));
    const numberOf = (p: Patient) => say(`Registration no. ${recordNumber(p.id)}`, `पंजीकरण सं. ${recordNumber(p.id)}`, `नोंदणी क्र. ${recordNumber(p.id)}`);

    return (
        <Page>
            <RestoreRecords />
            <PageHead
                title={done ? say('Triage result', 'ट्राइएज का नतीजा', 'ट्राइएजचा निकाल') : say('OPD registration', 'ओपीडी पंजीकरण', 'ओपीडी नोंदणी')}
                note={facility && shortName(facility, language)}
            >
                {!done && <WaitingCount facilityId={facilityId} />}
            </PageHead>
            {!PRODUCTION && <Suspense fallback={null}><FilledForDemo fill={fillDemo} /></Suspense>}

            {done ? (
                <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_18rem]">
                    <TriageSlip {...done} facility={facility} review={review} onReview={recordReview} onNext={clear} />
                    <WaitingNow facilityId={facilityId} />
                </div>
            ) : (
                <>
                    {existingPatient ? (
                        <Notice className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
                            <span>{say('Revisit', 'पुनः भेंट', 'पुनर्भेट')}: <strong className="font-semibold">{existingPatient.name}</strong>, {say('Registration no.', 'पंजीकरण सं.', 'नोंदणी क्र.')} <span className="tnum">{recordNumber(existingPatient.id)}</span></span>
                            <button type="button" onClick={clear} className="btn-text">{say('Change patient', 'मरीज़ बदलें', 'रुग्ण बदला')}</button>
                        </Notice>
                    ) : (
                        <form role="search" onSubmit={find} className="filters mb-5">
                            <label htmlFor="opd-search" className="label">{say('Search registered patients: name, phone, village, ABHA number or registration no.', 'पंजीकृत मरीज़ खोजें: नाम, फ़ोन, गाँव, ABHA नंबर या पंजीकरण सं.', 'नोंदणीकृत रुग्ण शोधा: नाव, फोन, गाव, ABHA क्रमांक किंवा नोंदणी क्र.')}</label>
                            <div className="flex max-w-[30rem]">
                                <input id="opd-search" type="search" minLength={2} value={search} onChange={e => { setSearch(e.target.value); setFound(null); }} className="input rounded-r-none" />
                                <button type="submit" className="btn -ml-px rounded-l-none">{say('Search', 'खोजें', 'शोधा')}</button>
                            </div>
                            <div role="status">
                                {found?.length === 0 && <p className="mt-2 text-sm text-ink-2">{say('No record found on this device.', 'इस डिवाइस पर कोई रिकॉर्ड नहीं मिला।', 'या उपकरणावर नोंद आढळली नाही.')}</p>}
                                {found && found.length > 1 && (
                                    <>
                                        <ul className="mt-3 max-w-[30rem] divide-y divide-line border border-brand-line bg-page">
                                            {found.slice(0, FOUND).map(p => (
                                                <li key={p.id}>
                                                    <button type="button" onClick={() => pick(p)} className="w-full px-3 py-2 text-left hover:bg-brand-tint">
                                                        <span className="flex items-baseline justify-between gap-4">
                                                            <span className="link font-semibold">{p.name}</span>
                                                            <span className="shrink-0 text-sm">{p.age}, {sexOf(p)}</span>
                                                        </span>
                                                        <span className="block text-sm text-ink-2">{[p.village, p.phone, numberOf(p)].filter(Boolean).join(', ')}</span>
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                        {found.length > FOUND && <p className="mt-2 text-sm text-ink-2">{say(`First ${FOUND} records shown. Enter the full name or the phone number.`, `पहले ${FOUND} रिकॉर्ड दिखाए गए हैं। पूरा नाम या फ़ोन नंबर लिखें।`, `पहिल्या ${FOUND} नोंदी दाखवल्या आहेत. पूर्ण नाव किंवा फोन क्रमांक लिहा.`)}</p>}
                                    </>
                                )}
                            </div>
                        </form>
                    )}

                    <Section main title={say('Registration form', 'पंजीकरण फ़ॉर्म', 'नोंदणी फॉर्म')}>
                        <form onSubmit={e => { e.preventDefault(); register(); }} noValidate className="form-parts flush">
                            <FieldGroup title={say('Patient details', 'मरीज़ का विवरण', 'रुग्णाचा तपशील')}>
                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-12">
                                    <Field className="sm:col-span-12 lg:col-span-5" label={say('Full name', 'पूरा नाम', 'पूर्ण नाव')} htmlFor="opd-name">
                                        <input id="opd-name" type="text" autoComplete="off" value={name} onChange={e => setName(e.target.value)} className="input" />
                                    </Field>
                                    <Field className="sm:col-span-4 lg:col-span-2" label={say('Age (years)', 'आयु (वर्ष)', 'वय (वर्षे)')} htmlFor="opd-age">
                                        <input id="opd-age" type="number" inputMode="numeric" min={0} max={120} value={ageText} onChange={e => setAgeText(e.target.value)} className="input tnum" />
                                    </Field>
                                    <div className="sm:col-span-8 lg:col-span-5">
                                        <p id="opd-sex" className="label">{say('Sex', 'लिंग', 'लिंग')}</p>
                                        <Segmented
                                            labelledBy="opd-sex"
                                            value={gender}
                                            onChange={setGender}
                                            options={[
                                                { value: 'F', label: say('Female', 'महिला', 'स्त्री') },
                                                { value: 'M', label: say('Male', 'पुरुष', 'पुरुष') },
                                                { value: 'O', label: say('Other', 'अन्य', 'इतर') },
                                            ]}
                                        />
                                    </div>
                                    <Field className="sm:col-span-6 lg:col-span-5" label={say('Village', 'गाँव', 'गाव')} htmlFor="opd-village">
                                        <input id="opd-village" type="text" autoComplete="off" value={village} onChange={e => setVillage(e.target.value)} className="input" />
                                    </Field>
                                    <Field className="sm:col-span-6 lg:col-span-3" label={say('Phone number', 'फ़ोन नंबर', 'फोन क्रमांक')} optional={optional} htmlFor="opd-phone">
                                        <input id="opd-phone" type="tel" autoComplete="off" value={phone} onChange={e => setPhone(e.target.value)} className="input tnum" />
                                    </Field>
                                    <Field className="sm:col-span-6 lg:col-span-4" label={say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक')} optional={optional} htmlFor="opd-abha">
                                        <input id="opd-abha" type="text" autoComplete="off" value={abhaId} onChange={e => setAbhaId(e.target.value)} className="input tnum" />
                                    </Field>
                                </div>

                                <div className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-2">
                                    <label className="flex min-h-[2.75rem] cursor-pointer items-center gap-2.5">
                                        <input type="checkbox" checked={draft.pregnant} onChange={e => setField('pregnant', e.target.checked)} className="h-5 w-5" />
                                        {say('Pregnant', 'गर्भवती', 'गरोदर')}
                                    </label>
                                    {draft.pregnant && (
                                        <label className="flex items-center gap-2">
                                            {say('Weeks', 'सप्ताह', 'आठवडे')}
                                            <input type="number" inputMode="numeric" min={4} max={44} value={draft.gestationalWeeks} onChange={e => setField('gestationalWeeks', e.target.value)} className="input tnum w-20" />
                                        </label>
                                    )}
                                    <label className="flex min-h-[2.75rem] cursor-pointer items-center gap-2.5">
                                        <input type="checkbox" checked={draft.recentDelivery} onChange={e => setField('recentDelivery', e.target.checked)} className="h-5 w-5" />
                                        {say('Delivered in the last 42 days', 'पिछले 42 दिनों में प्रसव', 'गेल्या 42 दिवसांत प्रसूती')}
                                    </label>
                                    <label className="flex min-h-[2.75rem] cursor-pointer items-center gap-2.5">
                                        <input type="checkbox" checked={draft.child} onChange={e => setField('child', e.target.checked)} className="h-5 w-5" />
                                        {say('Child under five', 'पाँच साल से छोटा बच्चा', 'पाच वर्षांखालील बालक')}
                                    </label>
                                    {draft.child && (
                                        <label className="flex items-center gap-2">
                                            {say('Age in months', 'आयु, महीनों में', 'वय, महिन्यांत')}
                                            <input type="number" inputMode="numeric" min={0} max={60} value={draft.childAgeMonths} onChange={e => setField('childAgeMonths', e.target.value)} className="input tnum w-20" />
                                        </label>
                                    )}
                                </div>
                            </FieldGroup>

                            <FieldGroup title={say('Vital signs', 'जाँच के आँकड़े', 'तपासणीचे आकडे')}>
                                {/* Labels may take two lines on a phone: the boxes stay on one line all the same. */}
                                <div className="grid grid-cols-2 items-end gap-x-4 gap-y-2 lg:grid-cols-3 xl:grid-cols-4">
                                    <VitalInput label="SpO2" unit="%" value={draft.spo2} onChange={v => setField('spo2', v)} min={50} max={100} severity={severityOf('spo2', num(draft.spo2), who)} notMeasured={unmeasured.includes('spo2')} onNotMeasured={setUnmeasured('spo2')} />
                                    <VitalInput label={say('Pulse', 'नाड़ी', 'नाडी')} unit={say('per min', 'प्रति मि.', 'प्रति मि.')} value={draft.pulse} onChange={v => setField('pulse', v)} min={20} max={250} severity={severityOf('pulse', num(draft.pulse), who)} />
                                    <div className="max-lg:col-span-2">
                                        <p className="label">{say('Blood pressure', 'रक्तचाप', 'रक्तदाब')}</p>
                                        <div className="flex items-center gap-2">
                                            <input type="number" inputMode="numeric" aria-label={say('Systolic', 'सिस्टोलिक', 'सिस्टोलिक')} placeholder={say('Systolic', 'सिस्टोलिक', 'सिस्टोलिक')} min={50} max={260} value={draft.systolic} disabled={unmeasured.includes('bloodPressure')} onChange={e => setField('systolic', e.target.value)} className="input tnum min-w-0 px-2 placeholder:text-sm" />
                                            <span aria-hidden="true">/</span>
                                            <input type="number" inputMode="numeric" aria-label={say('Diastolic', 'डायस्टोलिक', 'डायस्टोलिक')} placeholder={say('Diastolic', 'डायस्टोलिक', 'डायस्टोलिक')} min={20} max={180} value={draft.diastolic} disabled={unmeasured.includes('bloodPressure')} onChange={e => setField('diastolic', e.target.value)} className="input tnum min-w-0 px-2 placeholder:text-sm" />
                                        </div>
                                        {draft.systolic.trim() === '' && draft.diastolic.trim() === ''
                                            ? <NotMeasured of={say('Blood pressure', 'रक्तचाप', 'रक्तदाब')} checked={unmeasured.includes('bloodPressure')} onChange={setUnmeasured('bloodPressure')} />
                                            : <SeverityNote severity={pressureSeverity(num(draft.systolic), num(draft.diastolic), who)} />}
                                    </div>
                                    <VitalInput label={say('Respiratory rate', 'श्वसन दर', 'श्वसन दर')} unit={say('per min', 'प्रति मि.', 'प्रति मि.')} value={draft.respiratoryRate} onChange={v => setField('respiratoryRate', v)} min={4} max={80} severity={severityOf('breathing', num(draft.respiratoryRate), who)} notMeasured={unmeasured.includes('respiratoryRate')} onNotMeasured={setUnmeasured('respiratoryRate')} />
                                    <VitalInput label={say('Temperature', 'तापमान', 'तापमान')} unit="°F" step="0.1" optional={optional} value={draft.temperature} onChange={v => setField('temperature', v)} min={90} max={110} severity={severityOf('temperature', num(draft.temperature))} />
                                    <VitalInput label={say('Blood sugar', 'रक्त शर्करा', 'रक्तातील साखर')} unit="mg/dL" optional={optional} value={draft.glucose} onChange={v => setField('glucose', v)} min={20} max={700} severity={severityOf('glucose', num(draft.glucose))} />
                                    <div className="col-span-2 lg:col-span-3 xl:col-span-2">
                                        <p id="opd-avpu" className="label">{say('Consciousness (AVPU)', 'चेतना (AVPU)', 'शुद्धीची पातळी (AVPU)')}</p>
                                        <Segmented
                                            labelledBy="opd-avpu"
                                            value={draft.avpu || null}
                                            onChange={value => setField('avpu', value as Avpu)}
                                            options={[
                                                { value: 'ALERT', label: say('Alert', 'सजग', 'सजग') },
                                                { value: 'VOICE', label: say('Voice', 'आवाज़', 'आवाज') },
                                                { value: 'PAIN', label: say('Pain', 'दर्द', 'वेदना') },
                                                { value: 'UNRESPONSIVE', label: say('Unresponsive', 'बेहोश', 'बेशुद्ध') },
                                            ]}
                                        />
                                        <SeverityNote severity={consciousnessSeverity(draft.avpu)} />
                                    </div>
                                </div>
                            </FieldGroup>

                            {/* Ticked, so triage never depends on how a complaint is worded. */}
                            <FieldGroup legend title={say('Danger signs', 'ख़तरे के संकेत', 'धोक्याची लक्षणे')} note={say('Select all that apply', 'जो लागू हों, सभी चुनें', 'लागू असलेली सर्व निवडा')}>
                                <DraftTranslationNotice set="clinical" className="mb-2" />
                                <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
                                    {signs.map(sign => (
                                        <label key={sign.id} className="flex cursor-pointer items-baseline gap-2.5 py-1.5 leading-snug">
                                            <input
                                                type="checkbox"
                                                className="h-[1.125rem] w-[1.125rem] shrink-0 translate-y-0.5"
                                                checked={draft.dangerSigns.includes(sign.id)}
                                                onChange={e => setField('dangerSigns', e.target.checked ? [...draft.dangerSigns, sign.id] : draft.dangerSigns.filter(id => id !== sign.id))}
                                            />
                                            {/* A sign's Hindi or Marathi name is a draft, so the English stands under it. */}
                                            <span className="min-w-0">
                                                {sign.label[language]}
                                                {language !== 'en' && <span lang="en" className="block text-xs text-ink-2">{sign.label.en}</span>}
                                            </span>
                                        </label>
                                    ))}
                                </div>
                            </FieldGroup>

                            <FieldGroup title={say('Chief complaint', 'मुख्य शिकायत', 'मुख्य तक्रार')}>
                                <label htmlFor="opd-complaint" className="label">{say('As stated by the patient', 'मरीज़ के बताए अनुसार', 'रुग्णाने सांगितल्यानुसार')}</label>
                                <textarea id="opd-complaint" rows={3} value={draft.complaint} onChange={e => setField('complaint', e.target.value)} className="input" />
                                {isSupported && (
                                    <button
                                        type="button"
                                        disabled={isTranscribing}
                                        title={engine === 'BHASHINI' ? 'Speech recognition by Bhashini (Government of India)' : 'Speech recognition by this browser'}
                                        onClick={() => (isListening ? stopListening() : startListening(language === 'mr' ? 'mr-IN' : language === 'hi' ? 'hi-IN' : 'en-IN'))}
                                        className={`btn btn-sm mt-2 ${isListening ? 'btn-danger' : ''}`}
                                    >
                                        <Icon name="mic" className="h-4 w-4" />
                                        {isTranscribing
                                            ? say('Transcribing', 'लिखा जा रहा है', 'लिहिले जात आहे')
                                            : isListening
                                              ? say('Stop', 'रोकें', 'थांबा')
                                              : say('Voice input', 'बोलकर लिखें', 'बोलून लिहा')}
                                    </button>
                                )}
                                {voiceError && <p role="alert" className="mt-1 text-sm text-red">{voiceError}</p>}
                            </FieldGroup>

                            {consentOnFile
                                ? <ConsentOnRecord consent={consentOnFile} lang={language} />
                                : <DataConsentFields idPrefix="opd" value={consentDraft} onChange={setConsentDraft} lang={language} />}

                            <div className="border-t border-brand-line bg-wash px-4 py-4">
                                {problems.length > 0 && (
                                    <Notice tone="danger" role="alert" className="mb-4">
                                        <p className="font-semibold">{say('Required before triage:', 'ट्राइएज से पहले आवश्यक:', 'ट्राइएजपूर्वी आवश्यक:')}</p>
                                        <ul className="list-disc pl-5">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
                                    </Notice>
                                )}
                                {alike.length > 0 && (
                                    <Notice tone="attention" role="alert" className="mb-4">
                                        <p className="font-semibold">{say('This patient may already be registered. Nothing has been saved yet.', 'यह मरीज़ पहले से पंजीकृत हो सकता है। अभी कुछ सहेजा नहीं गया है।', 'हा रुग्ण आधीच नोंदणीकृत असू शकतो. अजून काहीही जतन केलेले नाही.')}</p>
                                        <ul className="my-2 divide-y divide-line border border-line-strong bg-page text-ink">
                                            {alike.map(({ patient: p, why }) => (
                                                <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-2">
                                                    <span className="min-w-0">
                                                        <span className="block"><strong className="font-semibold">{p.name}</strong>, {p.age}, {sexOf(p)}</span>
                                                        <span className="block text-sm text-ink-2">{[p.village, p.phone, numberOf(p)].filter(Boolean).join(', ')}</span>
                                                        <span className="block text-sm">{matched(why, say)}</span>
                                                    </span>
                                                    <button type="button" onClick={() => samePerson(p)} className="btn btn-sm">{say('Same person, use this record', 'वही व्यक्ति, यही रिकॉर्ड लें', 'तीच व्यक्ती, हीच नोंद वापरा')}</button>
                                                </li>
                                            ))}
                                        </ul>
                                        <button type="button" disabled={busy} onClick={() => register(alike.map(match => match.patient.id))} className="btn">{say('Different person, register as new', 'अलग व्यक्ति, नया पंजीकरण करें', 'वेगळी व्यक्ती, नवीन नोंदणी करा')}</button>
                                    </Notice>
                                )}
                                <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
                                    <button type="submit" disabled={busy} className="btn btn-primary btn-lg max-sm:w-full">
                                        {busy ? say('Processing', 'प्रक्रिया जारी है', 'प्रक्रिया सुरू आहे') : say('Run triage', 'ट्राइएज करें', 'ट्राइएज करा')}
                                    </button>
                                    <dl aria-label={say('Triage levels', 'ट्राइएज के स्तर', 'ट्राइएजचे स्तर')} className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                                        {([
                                            ['RED', say('Immediate care and referral', 'तुरंत इलाज और रेफरल', 'तात्काळ उपचार व संदर्भ')],
                                            ['YELLOW', say('Priority', 'प्राथमिकता', 'प्राधान्य')],
                                            ['GREEN', say('In turn', 'बारी से', 'क्रमाने')],
                                        ] as [TriageStatus, string][]).map(([level, words]) => (
                                            <div key={level} className="flex items-center gap-2">
                                                <dt><TriageTag level={level} /></dt>
                                                <dd>{words}</dd>
                                            </div>
                                        ))}
                                    </dl>
                                </div>
                            </div>
                        </form>
                    </Section>
                </>
            )}
        </Page>
    );
}
