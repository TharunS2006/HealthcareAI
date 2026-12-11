/**
 * OPD Registration & Edge AI Digital Triage — NalamMesh
 * Deploying government • Department of Public Health (config/district.json)
 * Facility OPD workstation, laid out to GIGW 3.0
 * Full Trilingual Localization: English, Marathi (मराठी), and Hindi (हिन्दी) */

'use client';

import { useState, useEffect, useRef } from 'react';
import Sidebar from '@/components/shared/Sidebar';
import RestoreRecords from '@/components/shared/RestoreRecords';
import MobileMenu from '@/components/shared/MobileMenu';
import QRWristband from '@/components/shared/QRWristband';
import Icon from '@/components/gov/Icon';
import { Patient } from '@/types/patient';
import { EMPTY_INTAKE, readIntake, type Avpu, type IntakeDraft, type Unmeasurable } from '@/lib/triage/intake';
import { dangerSignsFor } from '@/lib/triage/dangerSigns';
import { DEPLOYMENT, dep } from '@/lib/config/deployment';
import { PRODUCTION } from '@/lib/config/mode';
import { QueueEntry } from '@/types/facility';
import { classifyTriage, TriageResult, vitalLimits } from '@/lib/triage/model';
import { usePatientStore } from '@/stores/patientStore';
import { useQueueStore } from '@/stores/queueStore';
import { useReferralStore } from '@/stores/referralStore';
import { useSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { facilityById, referralChoices, useFacilities } from '@/lib/facilities/directory';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability } from '@/lib/capacity/useAvailability';
import { nextTokenNumber } from '@/lib/queue/token';
import { useLanguageStore } from '@/stores/languageStore';
import { useVoiceInput } from '@/lib/hooks/useVoiceInput';
import { downloadFHIRRecord } from '@/lib/fhir';
import { v4 as uuidv4 } from 'uuid';
import { newPatientId } from '@/lib/ids';
import { likelyDuplicates, searchPatients, type DuplicateMatch } from '@/lib/patients/duplicates';
import toast from 'react-hot-toast';
import { minutesWaiting } from '@/lib/queue/stats';
import DataConsentFields, { ConsentOnRecord } from '@/components/shared/DataConsentFields';
import DraftTranslationNotice from '@/components/shared/DraftTranslationNotice';
import { buildConsent, consentProblems, consentStatus, EMPTY_CONSENT, type ConsentDraft, type NoticeLanguage } from '@/lib/consent/dataConsent';
import { applyReview, type TriageReview } from '@/lib/pilot/triageReview';
import type { TriageStatus } from '@/types/patient';

/** Minutes from registration to being called, or to now for a token still waiting; null without a time. */
function waitedMinutes(entry: Pick<QueueEntry, 'registeredAt' | 'calledAt'>): number | null {
    return minutesWaiting(entry, entry.calledAt ? new Date(entry.calledAt) : new Date());
}

export default function OPDPage() {
    const { language } = useLanguageStore();
    const { patients, addPatient, updatePatient } = usePatientStore();
    const { queue, addQueueEntry, raiseEntryPriority } = useQueueStore();
    const createReferral = useReferralStore(s => s.create);
    // The patient is registered at — and any referral raised from — the
    // signed-in worker's own facility, never a hardcoded one.
    const session = useSession();
    // The device's facility list — the one the referral form routes against too.
    const facilities = useFacilities();
    const facility = facilities.find(f => f.id === session?.facilityId);
    const availabilityOf = useAvailability();

    const isEn = language === 'en';
    const isHi = language === 'hi';
    const noticeLang: NoticeLanguage = isEn ? 'en' : isHi ? 'hi' : 'mr';
    const [consentDraft, setConsentDraft] = useState<ConsentDraft>({ ...EMPTY_CONSENT, language: noticeLang });

    // Patient Demographics State
    const [searchQuery, setSearchQuery] = useState('');
    const [patientId, setPatientId] = useState('');
    // The form starts empty for every patient: a pre-filled name, ABHA number or
    // vital sign is one careless click from being saved against the wrong person.
    const [name, setName] = useState('');
    const [ageText, setAgeText] = useState('');
    const [gender, setGender] = useState<'M' | 'F' | 'O' | ''>('');
    const [phone, setPhone] = useState('');
    const [village, setVillage] = useState('');
    const [abhaId, setAbhaId] = useState('');
    const [aadhaarLast4, setAadhaarLast4] = useState('');

    // Clinical intake as typed; lib/triage/intake.ts turns it into vitals and
    // refuses to invent a reading that was not taken.
    const [draft, setDraft] = useState<IntakeDraft>(EMPTY_INTAKE);
    const setField = <K extends keyof IntakeDraft>(field: K, value: IntakeDraft[K]) => setDraft(d => ({ ...d, [field]: value }));
    const num = (text: string) => (text.trim() === '' ? undefined : Number(text));
    // "Could not be measured": the reading is cleared and stays absent — triage
    // then never rates the patient routine (lib/triage/model.ts).
    const unmeasured = draft.unmeasured ?? [];
    const toggleUnmeasured = (what: Unmeasurable, on: boolean) => setDraft(d => ({
        ...d,
        unmeasured: on ? [...new Set([...(d.unmeasured ?? []), what])] : (d.unmeasured ?? []).filter(u => u !== what),
        ...(on && what === 'spo2' ? { spo2: '' } : {}),
        ...(on && what === 'bloodPressure' ? { systolic: '', diastolic: '' } : {}),
        ...(on && what === 'respiratoryRate' ? { respiratoryRate: '' } : {}),
    }));
    // The colours on the form use the same age limits triage will apply.
    const typedAge = ageText.trim() === '' ? undefined : Number(ageText);
    const limits = vitalLimits({
        ageYears: typedAge !== undefined && Number.isFinite(typedAge) ? typedAge : undefined,
        childAgeMonths: draft.child ? num(draft.childAgeMonths) : undefined,
    });

    // Voice Input Integration
    const { isListening, isSupported, isTranscribing, engine, error: voiceError, transcript, startListening, stopListening } = useVoiceInput();

    useEffect(() => {
        if (transcript) {
            setDraft((prev) => ({
                ...prev,
                complaint: prev.complaint ? `${prev.complaint}; ${transcript}` : transcript,
            }));
        }
    }, [transcript]);

    // Triage & Output State
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [triageResult, setTriageResult] = useState<TriageResult | null>(null);
    const [generatedToken, setGeneratedToken] = useState<string | null>(null);
    const [createdPatient, setCreatedPatient] = useState<Patient | null>(null);
    const [showQR, setShowQR] = useState(false);
    const [formProblems, setFormProblems] = useState<string[]>([]);
    // Search hits (every one, not the first) and, at registration, records that
    // look like the person being registered — see lib/patients/duplicates.ts.
    const [searchHits, setSearchHits] = useState<Patient[] | null>(null);
    const [duplicates, setDuplicates] = useState<DuplicateMatch[]>([]);
    const [notDuplicateOf, setNotDuplicateOf] = useState<string[]>([]);
    // The clinician's own acuity for this triage (lib/pilot/triageReview.ts).
    const [review, setReview] = useState<TriageReview | null>(null);
    const [savingReview, setSavingReview] = useState(false);
    // Where focus goes once the review buttons are replaced by the result.
    const reviewStatusRef = useRef<HTMLParagraphElement>(null);
    // A returning patient keeps the consent already recorded; only an emergency
    // registration's pending consent, or none, is asked for again.
    const existingPatient = patientId ? patients.find(p => p.id === patientId) : undefined;
    const consentOnFile = existingPatient && consentStatus(existingPatient) === 'RECORDED' ? existingPatient.dataConsent : undefined;

    /** Clear everything for the next patient, so the last one cannot be saved twice. */
    const resetForNextPatient = () => {
        setPatientId(''); setName(''); setAgeText(''); setGender(''); setPhone(''); setVillage('');
        setAbhaId(''); setAadhaarLast4(''); setSearchQuery(''); setDraft(EMPTY_INTAKE); setConsentDraft({ ...EMPTY_CONSENT, language: noticeLang });
        setTriageResult(null); setGeneratedToken(null); setCreatedPatient(null); setShowQR(false); setFormProblems([]); setReview(null);
        setSearchHits(null); setDuplicates([]); setNotDuplicateOf([]);
    };

    // Evaluation build only: one click fills a fictional pregnant woman with
    // pre-eclampsia danger signs so the RED path can be shown live. The worker
    // still presses Run AI Triage; a production build never shows the button.
    const showDemoFill = !PRODUCTION && session?.role === 'ANM';
    const fillDemoPregnancy = () => {
        resetForNextPatient();
        setName('Priya Rahane'); setAgeText('24'); setGender('F'); setVillage('Pemgiri');
        setDraft({
            ...EMPTY_INTAKE,
            spo2: '94', pulse: '118', systolic: '168', diastolic: '112', respiratoryRate: '24',
            temperature: '98.8', avpu: 'VOICE', pregnant: true, gestationalWeeks: '34',
            complaint: '34 weeks pregnant. Severe headache and blurred vision since morning, swelling of face and feet, one fit (convulsion) at home an hour ago; drowsy since.',
        });
        setConsentDraft({ ...EMPTY_CONSENT, basis: 'CONSENT', language: noticeLang });
        toast.success(isEn ? 'Demo patient filled — press Run AI Triage' : isHi ? 'डेमो मरीज भरा गया — एआई ट्राइएज दबाएं' : 'डेमो रुग्ण भरला — एआई ट्राइएज दाबा');
    };

    // Dynamic Translations Dictionary
    const L = {
        deptTag: `${isEn ? 'Department of Public Health' : isHi ? 'सार्वजनिक स्वास्थ्य विभाग' : 'सार्वजनिक आरोग्य विभाग'} • ${facility?.name ?? (isEn ? 'no facility posting' : isHi ? 'कोई केंद्र नहीं' : 'केंद्र नाही')}`,
        standardsTag: isEn ? 'IPHS 2022 Standards' : isHi ? 'IPHS 2022 मानक' : 'IPHS 2022 मानके',
        pageTitle: isEn
            ? 'OPD Patient Registration & Digital Triage'
            : isHi
            ? 'ओपीडी मरीज पंजीकरण एवं डिजिटल ट्राइएज कक्ष'
            : 'ओपीडी रुग्ण नोंदणी व डिजिटल ट्राइएज कक्ष',
        pageSub: isEn
            ? `OPD Registration & Clinical Intake • ${dep('government', language)} • ABDM-Ready (FHIR R4)`
            : isHi
            ? `ओपीडी पंजीयन व नैदानिक जांच • ${dep('government', language)} • ABDM-सज्ज (FHIR R4)`
            : `ओपीडी रुग्ण नोंदणी व नैदानिक तपासणी • ${dep('government', language)} • ABDM-सज्ज (FHIR R4)`,
        // What the search actually matches (name, ABHA, record id); a scanned
        // wristband types the record id here. Aadhaar is never stored in full.
        searchPlaceholder: isEn ? 'Name, phone, village, ABHA or record ID…' : isHi ? 'नाम, फ़ोन, गाँव, ABHA या रिकॉर्ड ID…' : 'नाव, फोन, गाव, ABHA किंवा नोंद ID…',
        searchBtn: isEn ? 'Search' : isHi ? 'खोजें' : 'शोधा',
        sec1Title: isEn ? '1. Patient Demographics & ABHA' : isHi ? '१. मरीज की प्राथमिक जानकारी (ABHA)' : '१. रुग्णाची प्राथमिक माहिती (Demographics & ABHA)',
        fullName: isEn ? 'Patient Full Name' : isHi ? 'मरीज का पूरा नाम' : 'रुग्णाचे पूर्ण नाव',
        ageLabel: isEn ? 'Age (Years)' : isHi ? 'आयु (वर्ष)' : 'वय (वर्षे)',
        genderLabel: isEn ? 'Gender' : isHi ? 'लिंग' : 'लिंग',
        male: isEn ? 'M' : isHi ? 'पु' : 'पु',
        female: isEn ? 'F' : isHi ? 'स्त्री' : 'स्त्री',
        other: isEn ? 'O' : isHi ? 'अन्य' : 'इतर',
        abhaLabel: isEn ? 'Ayushman Bharat (ABHA ID)' : isHi ? 'आयुष्मान भारत (ABHA ID)' : 'आयुष्मान भारत (ABHA ID)',
        villageLabel: isEn ? 'Village / Hamlet' : isHi ? 'गांव / टोला' : 'गाव / पाडा',
        ancCohort: isEn
            ? 'Pregnant / ANC'
            : isHi
            ? 'गर्भवती माता / ANC'
            : 'गरोदर माता / ANC',
        childCohort: isEn ? 'Child (< 5 Years Malnutrition Screening)' : isHi ? 'बालक (< ५ वर्ष कुपोषण जांच)' : 'बालक (< ५ वर्षे कुपोषण तपासणी)',
        sec2Title: isEn ? '2. Physiological Vitals & Clinical Examination' : isHi ? '२. शारीरिक जांच एवं महत्वपूर्ण संकेत (Vitals)' : '२. वैद्यकीय तपासणी व महत्त्वपूर्ण नोंदी (Physiological Vitals)',
        // Typed or spoken by the worker from their own instruments — there is no
        // device integration, so this does not say "Live Sensor".
        manualSensor: isEn ? 'Measured by you — enter each reading' : isHi ? 'आपके द्वारा मापा गया — हर रीडिंग दर्ज करें' : 'तुम्ही मोजलेले — प्रत्येक नोंद भरा',
        spo2Label: isEn ? 'SpO2 (Oxygen Saturation)' : isHi ? 'SpO2 (ऑक्सीजन स्तर)' : 'SpO2 (ऑक्सिजन प्रमाण)',
        pulseLabel: isEn ? 'Pulse Rate (BPM)' : isHi ? 'नाड़ी दर (Pulse / BPM)' : 'नाडीचे ठोके (Pulse / BPM)',
        bpLabel: isEn ? 'Blood Pressure (mmHg)' : isHi ? 'रक्तचाप / Blood Pressure (mmHg)' : 'रक्तदाब / Blood Pressure (mmHg)',
        glucoseLabel: isEn ? 'Blood Glucose' : isHi ? 'रक्त शर्करा (Glucose)' : 'रक्तातील साखर (Glucose)',
        notMeasured: isEn ? 'not measured' : isHi ? 'नहीं मापा' : 'मोजले नाही',
        rrLabel: isEn ? 'Respiratory Rate (/min)' : isHi ? 'श्वसन दर (Respiratory Rate)' : 'श्वसनाचा दर (Respiratory Rate)',
        tempLabel: isEn ? 'Temperature' : isHi ? 'तापमान (Temperature)' : 'तापमान (Temperature)',
        avpuLabel: isEn ? 'Consciousness (AVPU)' : isHi ? 'चेतना स्तर (AVPU)' : 'शुद्धीची पातळी (AVPU)',
        avpuAlert: isEn ? 'Alert' : isHi ? 'सजग' : 'सजग',
        avpuVoice: isEn ? 'Voice' : isHi ? 'आवाज' : 'आवाज',
        avpuPain: isEn ? 'Pain' : isHi ? 'वेदना' : 'वेदना',
        avpuUnresponsive: isEn ? 'Unresponsive' : isHi ? 'बेहोश' : 'बेशुद्ध',
        complaintLabel: isEn ? 'Chief Complaint & Clinical Symptoms' : isHi ? 'मुख्य शिकायत व लक्षण (Chief Complaint)' : 'मुख्य तक्रार व आजाराची लक्षणे (Chief Complaint)',
        analyzingBtn: isEn ? 'Evaluating Triage Risk...' : isHi ? 'विश्लेषण जारी है...' : 'विश्लेषण चालू आहे...',
        runTriageBtn: isEn ? '✓ Run AI Triage & Generate OPD Token' : isHi ? '✓ एआई ट्राइएज विश्लेषण करें व टोकन दें' : '✓ एआई ट्राइएज विश्लेषण करा व ओपीडी टोकन द्या',
        receiptGovt: `${dep('government', language)} • ${dep('authority', language)}`,
        receiptTitle: isEn ? 'Official OPD Registration & Triage Slip' : isHi ? 'अधिकृत ओपीडी पंजीयन व ट्राइएज पर्ची' : 'अधिकृत ओपीडी नोंदणी व ट्राइएज पावती',
        tokenLabel: isEn ? 'Token Number' : isHi ? 'टोकन नंबर' : 'टोकन क्रमांक',
        priorityLabel: isEn ? 'Triage Priority' : isHi ? 'ट्राइएज प्राथमिकता' : 'ट्राइएज प्राधान्य',
        patNameLabel: isEn ? 'Patient Name:' : isHi ? 'मरीज का नाम:' : 'रुग्णाचे नाव:',
        patVillageLabel: isEn ? 'Village:' : isHi ? 'गांव:' : 'गाव:',
        patAbhaLabel: isEn ? 'ABHA ID:' : isHi ? 'ABHA नंबर:' : 'ABHA क्रमांक:',
        patRoomLabel: isEn ? 'Consultation Room:' : isHi ? 'जांच कक्ष:' : 'तपासणी कक्ष:',
        roomEmergency: isEn ? 'Emergency stabilisation' : isHi ? 'आपातकालीन स्थिरीकरण' : 'आपत्कालीन स्थिरीकरण',
        roomMO: isEn ? 'Medical Officer OPD' : isHi ? 'चिकित्सा अधिकारी ओपीडी' : 'वैद्यकीय अधिकारी ओपीडी',
        roomSC: isEn ? 'Sub-Centre consultation (ANM / CHO)' : isHi ? 'उप-केंद्र परामर्श (ANM / CHO)' : 'उपकेंद्र सल्ला (ANM / CHO)',
        actionLabel: isEn ? 'Recommended Clinical Action:' : isHi ? 'अनुशंसित चिकित्सकीय कार्रवाई:' : 'वैद्यकीय कृती शिफारस:',
        basisLabel: isEn ? 'Clinical Basis' : isHi ? 'चिकित्सकीय आधार' : 'वैद्यकीय आधार',
        srcRules: isEn ? 'Decided by the IPHS danger-sign rules' : isHi ? 'IPHS खतरे के लक्षण नियमों द्वारा तय' : 'IPHS धोकादायक लक्षण नियमांनुसार ठरवले',
        modelAgrees: isEn ? 'On-device model: agrees' : isHi ? 'ऑन-डिवाइस मॉडल: सहमत' : 'ऑन-डिव्हाइस मॉडेल: सहमत',
        modelHigher: isEn ? 'On-device model rates this patient more urgent — Medical Officer to take a second look. The colour above is unchanged.' : isHi ? 'ऑन-डिवाइस मॉडल इस मरीज़ को अधिक गंभीर मानता है — चिकित्सा अधिकारी दोबारा देखें। ऊपर का रंग नहीं बदला।' : 'ऑन-डिव्हाइस मॉडेल हा रुग्ण अधिक गंभीर मानते — वैद्यकीय अधिकाऱ्यांनी पुन्हा पाहावे. वरचा रंग बदललेला नाही.',
        modelLower: isEn ? 'On-device model rates this patient less urgent; the rules decide.' : isHi ? 'ऑन-डिवाइस मॉडल कम गंभीर मानता है; निर्णय नियमों का है।' : 'ऑन-डिव्हाइस मॉडेल कमी गंभीर मानते; निर्णय नियमांचा आहे.',
        modelChildren: isEn ? 'On-device model is not used for anyone under 18; rules only.' : isHi ? '18 साल से कम उम्र के लिए मॉडल उपयोग नहीं होता; केवल नियम।' : '१८ वर्षांखालील रुग्णांसाठी मॉडेल वापरले जात नाही; फक्त नियम.',
        modelIncomplete: isEn ? 'On-device model not run: a reading could not be measured; rules only.' : isHi ? 'मॉडल नहीं चला: एक रीडिंग मापी नहीं जा सकी; केवल नियम।' : 'मॉडेल चालवले नाही: एक नोंद मोजता आली नाही; फक्त नियम.',
        cannotMeasure: isEn ? 'Could not be measured' : isHi ? 'मापा नहीं जा सका' : 'मोजता आले नाही',
        modelOff: isEn ? 'On-device model not available on this device; rules only.' : isHi ? 'इस डिवाइस पर मॉडल उपलब्ध नहीं; केवल नियम।' : 'या डिव्हाइसवर मॉडेल उपलब्ध नाही; फक्त नियम.',
        // Shown where the decision is made, not only in the Terms: triage ranks urgency,
        // it does not diagnose, and the person treating the patient decides.
        advisory: isEn
            ? 'Decision support only — it ranks urgency and does not diagnose. The attending health worker or Medical Officer decides.'
            : isHi
            ? 'केवल निर्णय-सहायता — यह तात्कालिकता क्रम देता है, निदान नहीं करता। निर्णय उपचार करने वाले स्वास्थ्य कर्मी या चिकित्सा अधिकारी का है।'
            : 'केवळ निर्णय-सहाय्य — हे तातडीचा क्रम ठरवते, निदान करत नाही. निर्णय उपचार करणाऱ्या आरोग्य कर्मचाऱ्याचा किंवा वैद्यकीय अधिकाऱ्याचा आहे.',
        wristbandBtn: isEn ? 'QR Wristband' : isHi ? 'QR रिस्टबैंड' : 'QR रिस्टबँड',
        downloadFHIR: isEn ? 'FHIR R4 JSON' : isHi ? 'FHIR R4 JSON' : 'FHIR R4 JSON',
        waitingAnalysisTitle: isEn ? 'Awaiting Triage Analysis' : isHi ? 'ट्राइएज विश्लेषण की प्रतीक्षा' : 'ट्राइएज विश्लेषण प्रतिक्षा',
        waitingAnalysisDesc: isEn
            ? 'Fill in the patient symptoms and vital signs on the left, then click "Run AI Triage". The system will instantly prioritize emergency risk and issue a government OPD token.'
            : isHi
            ? 'बाईं ओर मरीज के लक्षण व संकेत दर्ज करें और "एआई ट्राइएज विश्लेषण" बटन पर क्लिक करें। प्रणाली तत्काल जोखिम वर्गीकरण और सरकारी ओपीडी टोकन जारी करेगी।'
            : 'डाव्या बाजूला रुग्णाची लक्षणे व नोंदी भरून "एआई ट्राइएज विश्लेषण" बटणावर क्लिक करा. सिस्टीम तात्काळ धोक्याचे वर्गीकरण व अधिकृत ओपीडी टोकन जारी करेल.',
        analyzingTitle: isEn ? 'Running On-Device Triage Model…' : isHi ? 'ऑन-डिवाइस ट्राइएज मॉडेल चल रहा है…' : 'ऑन-डिव्हाइस ट्राइएज मॉडेल सुरू आहे…',
        analyzingDesc: isEn
            ? 'Scoring vitals and symptoms against the IPHS danger-sign protocol and neural network. This runs entirely on this device — no internet required.'
            : isHi
            ? 'IPHS खतरे के लक्षण प्रोटोकॉल व न्यूरल नेटवर्क के आधार पर विश्लेषण जारी है। यह पूरी तरह इस डिवाइस पर चलता है — इंटरनेट की आवश्यकता नहीं।'
            : 'IPHS धोकादायक लक्षण प्रोटोकॉल व न्यूरल नेटवर्कच्या आधारे विश्लेषण सुरू आहे. हे पूर्णपणे याच डिव्हाइसवर चालते — इंटरनेटची गरज नाही.',
        queueHeader: isEn ? 'Live OPD Queue Board' : isHi ? 'दैनिक ओपीडी कतार बोर्ड' : 'दैनिक ओपीडी रांग फलक (Live OPD Queue Board)',
        queueLive: isEn ? 'On this device' : isHi ? 'इस डिवाइस पर' : 'या उपकरणावर',
        colToken: isEn ? 'Token' : isHi ? 'टोकन' : 'टोकन',
        colPatient: isEn ? 'Patient' : isHi ? 'मरीज' : 'रुग्ण',
        colPriority: isEn ? 'Priority' : isHi ? 'प्राथमिकता' : 'प्राधान्य',
        colWait: isEn ? 'Waited' : isHi ? 'प्रतीक्षा' : 'प्रतीक्षा',
        minUnit: isEn ? 'min' : isHi ? 'मि.' : 'मि.',
        voiceListening: isEn ? 'Listening... Speak symptoms' : isHi ? 'सुन रहा है... लक्षण बोलें' : 'ऐकत आहे... लक्षणे बोला',
        voicePrompt: isEn ? 'Voice Intake (EN/HI/MR)' : isHi ? 'आवाज इनपुट (हिन्दी/मराठी/Eng)' : 'आवाज इनपुट (मराठी/हिन्दी/Eng)',
    };

    // Handle Quick Search
    const handleSearch = () => {
        const hits = searchPatients(searchQuery, patients);
        if (hits.length === 1) { setSearchHits(null); openRecord(hits[0]); return; }
        setSearchHits(hits);
        if (hits.length === 0) toast.error(isEn ? 'Patient record not found locally' : 'स्थानिक डेटाबेसमध्ये रुग्ण सापडला नाही');
    };

    const openRecord = (found: Patient) => {
        {
            setSearchHits(null); setDuplicates([]);
            // Who they are, not how they were last time: today's vitals are
            // measured today.
            setPatientId(found.id);
            setName(found.name);
            setAgeText(String(found.age));
            setGender(found.gender);
            setPhone(found.phone || '');
            setVillage(found.village || '');
            setAbhaId(found.abhaId || '');
            setAadhaarLast4(found.aadhaarLast4 || '');
            setDraft({ ...EMPTY_INTAKE, pregnant: Boolean(found.vitals?.isPregnant) });
            setConsentDraft({ ...EMPTY_CONSENT, language: noticeLang });
            toast.success(isEn ? `Found record: ${found.name}` : `रेकॉर्ड सापडला: ${found.name}`);
        }
    };

    // Run On-Device Triage Classification
    const handleRunTriage = (e: React.FormEvent) => {
        e.preventDefault();

        // Nothing is registered or triaged until the record is complete and
        // plausible — see lib/triage/intake.ts.
        const age = Number(ageText);
        const missing: string[] = [];
        if (!facility) missing.push(isEn ? 'You have no facility posting — OPD registration is done at a facility' : 'कोई केंद्र नियुक्ति नहीं — ओपीडी पंजीकरण केंद्र पर होता है');
        if (!name.trim()) missing.push(isEn ? 'Patient name — not entered' : 'रुग्णाचे नाव — भरलेले नाही');
        if (ageText.trim() === '' || !Number.isInteger(age) || age < 0 || age > 120) missing.push(isEn ? 'Age — a whole number of years, 0–120' : 'वय — ० ते १२० वर्षे');
        if (!gender) missing.push(isEn ? 'Gender — not chosen' : 'लिंग — निवडलेले नाही');
        if (!village.trim()) missing.push(isEn ? 'Village — not entered' : 'गाव — भरलेले नाही');
        const intake = readIntake(draft, Number.isInteger(age) && age >= 0 ? age : undefined);
        missing.push(...intake.problems.map(p => p.message));
        // The data notice: once per patient, recorded with the registration.
        if (!consentOnFile) missing.push(...consentProblems(consentDraft, Number.isInteger(age) ? age : undefined, true, noticeLang));
        if (missing.length > 0 || !intake.vitals || !facility || !gender) {
            setFormProblems(missing);
            toast.error(isEn ? `Complete the record first (${missing.length} item${missing.length === 1 ? '' : 's'})` : `आधी नोंद पूर्ण करा (${missing.length})`);
            return;
        }
        setFormProblems([]);
        // A new record that looks like one already on file is not saved until the
        // clerk has said which it is: a second record splits the patient's history.
        if (!patientId) {
            const alike = likelyDuplicates({ name, age, gender, phone, village, abhaId }, patients)
                .filter(m => !notDuplicateOf.includes(m.patient.id));
            if (alike.length > 0) {
                setDuplicates(alike);
                toast.error(isEn ? 'This may be a patient who is already registered — check below' : isHi ? 'यह मरीज पहले से पंजीकृत हो सकता है — नीचे देखें' : 'हा रुग्ण आधीच नोंदलेला असू शकतो — खाली पहा');
                return;
            }
        }
        setDuplicates([]);
        // A fresh triage gets a fresh review: the last one belonged to the last result.
        setReview(null);
        const vitals = intake.vitals;
        const patientGender = gender;
        const dataConsent = consentOnFile ?? (session ? buildConsent(consentDraft, { staffId: session.staffId, name: session.name }, new Date(), existingPatient?.dataConsent) : undefined);
        setIsAnalyzing(true);

        setTimeout(async () => {
            const result = await classifyTriage(vitals);
            setTriageResult(result);

            // Generate OPD Token
            const tokenPrefix = result.status === 'RED' ? 'EMG' : result.status === 'YELLOW' ? 'URG' : 'GEN';
            const tokenNum = nextTokenNumber(useQueueStore.getState().queue, facility.id, tokenPrefix);
            setGeneratedToken(tokenNum);

            // Save Patient Record into Zustand & IndexedDB
            const newPatId = patientId || newPatientId();
            // A returning patient keeps their history (visits, high-risk flags,
            // earlier triage reviews, consent) with today's details on top. Only
            // an earlier episode's transport state is dropped.
            const history: Partial<Patient> = existingPatient ? { ...existingPatient } : {};
            delete history.transportStatus;
            const earlierFlags = existingPatient?.highRiskFlags ?? [];
            const newPatient: Patient = {
                ...history,
                id: newPatId,
                name: name.trim(),
                age,
                gender: patientGender,
                phone,
                village: village.trim(),
                // Where the registering facility is; the patient's own address
                // is the village above.
                tehsil: facility.tehsil,
                district: facility.district,
                state: DEPLOYMENT.statisticsState || undefined,
                languagePreference: language === 'hi' ? 'hi' : language === 'en' ? 'en' : 'mr',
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
                await addPatient(newPatient);
            } catch {
                toast.error(isEn ? 'Could not save the patient on this device — nothing was registered' : 'रुग्णाची नोंद जतन झाली नाही');
                setIsAnalyzing(false);
                return;
            }
            setCreatedPatient(newPatient);

            // Add into Facility Queue
            const queueItem: QueueEntry = {
                id: `Q-${uuidv4().substring(0, 6)}`,
                tokenNumber: tokenNum,
                sequence: queue.length + 1,
                patientId: newPatId,
                patientName: name,
                patientAge: age,
                patientGender: gender,
                facilityId: facility.id,
                facilityName: facility.name,
                registeredAt: new Date().toISOString(),
                priority: result.priority,
                chiefComplaint: vitals.injuryType || (isEn ? 'Not recorded' : 'नोंद नाही'),
                status: 'WAITING',
                roomNo: result.status === 'RED' ? 'Emergency stabilisation' : facility.type === 'SC' ? 'Sub-Centre consultation (ANM / CHO)' : 'Medical Officer OPD',
                consultingDoctor: facility.medicalOfficerInCharge ?? 'Medical Officer',
            };
            addQueueEntry(queueItem);

            // RED: raise the emergency referral at once. It goes to the facility
            // above this one unless that facility's reported beds, equipment or
            // specialists show it cannot take this patient — then to the nearest
            // that can (the same rule as the referral form). Saved here first; it
            // shows as Sent only when the network confirms.
            const reason = `${result.recommendedAction} — severe vitals (SpO2 ${vitals.spo2 > 0 ? `${vitals.spo2}%` : 'not measured'}, BP ${vitals.bloodPressure?.systolic ?? '—'}/${vitals.bloodPressure?.diastolic ?? '—'}). ${vitals.injuryType || ''}`.trim();
            const parent = referralChoices(requirementsFor({ reason, priority: 'EMERGENCY', vitals, patientAge: age }), facility, availabilityOf, facilities).suggested?.facility;
            if (result.status === 'RED' && session && facility && parent && can(session.role, 'referral:create')) {
                const referral = await createReferral(
                    {
                        patient: { id: newPatId, name: name.trim(), age, gender: patientGender },
                        from: { id: facility.id, name: facility.name, type: facility.type },
                        to: { id: parent.id, name: parent.name, type: parent.type },
                        reason,
                        priority: 'EMERGENCY',
                        // Mothers and newborns travel on the 102 Janani Shishu service.
                        transportMode: vitals.isPregnant ? 'AMBULANCE_102' : 'AMBULANCE_108',
                        vitals,
                    },
                    session
                );
                if (referral.ok) {
                    toast.error(isEn ? `RED: emergency referral ${referral.value.id} raised to ${parent.name}` : `अति तातडीचे: ${parent.name} येथे संदर्भ पाठवला`, { duration: 7000 });
                } else {
                    toast.error(isEn ? `RED patient — the referral could not be raised: ${referral.message}. Refer by phone.` : `संदर्भ तयार झाला नाही: ${referral.message}`, { duration: 9000 });
                }
            } else if (result.status === 'RED') {
                toast.error(isEn ? 'RED patient — raise a referral from the Referrals screen now' : 'अति तातडीचे: संदर्भ सेवा स्क्रीनवरून संदर्भ पाठवा', { duration: 7000 });
            } else {
                toast.success(isEn ? `Token Generated: ${tokenNum}` : `टोकन तयार केले: ${tokenNum}`);
            }

            setIsAnalyzing(false);
        }, 350);
    };

    const recordReview = async (clinician: TriageStatus) => {
        if (!session || !facility || !triageResult || !createdPatient) return;
        const current = usePatientStore.getState().patients.find(p => p.id === createdPatient.id) ?? createdPatient;
        const entry: TriageReview = {
            at: new Date().toISOString(),
            facilityId: facility.id,
            tool: triageResult.status,
            decisionSource: triageResult.decisionSource,
            clinician,
            reviewerId: session.staffId,
            reviewerRole: session.role,
            reviewerName: session.name,
        };
        const updated = applyReview(current, entry);
        setSavingReview(true);
        try {
            await updatePatient(updated);
        } catch {
            toast.error(isEn ? 'Your triage could not be saved on this device — try again' : isHi ? 'आपका ट्राइएज सहेजा नहीं जा सका — फिर कोशिश करें' : 'तुमचे ट्राइएज जतन झाले नाही — पुन्हा प्रयत्न करा');
            setSavingReview(false);
            return;
        }
        setSavingReview(false);
        setCreatedPatient(updated);
        setReview(entry);
        requestAnimationFrame(() => reviewStatusRef.current?.focus());
        // Raised: the waiting token moves up with it.
        if (updated.triagePriority && updated.triagePriority !== current.triagePriority) {
            const token = useQueueStore.getState().queue.find(q => q.patientId === updated.id && q.facilityId === facility.id && q.status === 'WAITING');
            if (token) await raiseEntryPriority(token.id, updated.triagePriority);
        }
        if (clinician === 'RED' && triageResult.status !== 'RED') {
            toast.error(isEn ? 'You rated this patient RED — raise an emergency referral from the Referrals screen now' : isHi ? 'आपने इस मरीज़ को RED आँका — अभी रेफ़रल स्क्रीन से आपातकालीन रेफ़रल भेजें' : 'तुम्ही या रुग्णाला RED ठरवले — आत्ताच संदर्भ स्क्रीनवरून आपत्कालीन संदर्भ पाठवा', { duration: 9000 });
        } else {
            toast.success(isEn ? 'Your triage is recorded' : isHi ? 'आपका ट्राइएज दर्ज हुआ' : 'तुमचे ट्राइएज नोंदवले');
        }
    };

    return (
        <div className="flex bg-[#F4F6FA] min-h-screen font-sans text-slate-800">
            <Sidebar />

            <main className="flex-1 p-4 md:p-6 overflow-y-auto">
                <MobileMenu />

                <div className="max-w-6xl mx-auto space-y-4">
                    <RestoreRecords />
                    {/* Official Workstation Header Bar */}
                    <div className="bg-white border border-slate-300 rounded p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
                        <div>
                            <div className="flex items-center gap-2 text-[11px] font-bold text-slate-600 uppercase tracking-wider mb-0.5">
                                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                <span>{L.deptTag}</span>
                                <span className="text-slate-400">|</span>
                                <span className="text-emerald-700 font-extrabold">{L.standardsTag}</span>
                            </div>
                            <h1 className="text-xl sm:text-2xl font-black text-[#1F3A6E] tracking-tight">
                                {L.pageTitle}
                            </h1>
                            <p className="text-xs text-slate-600">
                                {L.pageSub}
                            </p>
                        </div>

                        {/* Search Patient Bar */}
                        <div className="flex items-center gap-2 w-full sm:w-auto">
                            <div className="relative flex-1 sm:w-72">
                                <input
                                    type="text"
                                    placeholder={L.searchPlaceholder}
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                                    className="w-full px-3 py-1.5 pl-8 bg-slate-50 border border-slate-300 rounded text-xs focus:bg-white focus:outline-none focus:border-[#1F3A6E]"
                                />
                                <Icon name="search" className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                            </div>
                            <button
                                onClick={handleSearch}
                                className="px-3 py-1.5 bg-[#1F3A6E] text-white text-xs font-bold rounded hover:bg-[#16294E] transition-colors"
                            >
                                {L.searchBtn}
                            </button>
                        </div>
                    </div>

                    {searchHits && searchHits.length > 1 && (
                        <section aria-label={isEn ? 'Search results' : 'खोज परिणाम'} className="bg-white border border-slate-300 p-3 text-xs">
                            <div className="flex items-center justify-between mb-2">
                                <strong className="text-[#1F3A6E]">{isEn ? `${searchHits.length} records match — choose the right person` : isHi ? `${searchHits.length} रिकॉर्ड मिले — सही व्यक्ति चुनें` : `${searchHits.length} नोंदी सापडल्या — योग्य व्यक्ती निवडा`}</strong>
                                <button type="button" onClick={() => setSearchHits(null)} className="text-slate-600 underline">{isEn ? 'Close' : 'बंद करें'}</button>
                            </div>
                            <ul className="divide-y divide-slate-200">
                                {searchHits.map(p => (
                                    <li key={p.id}>
                                        <button type="button" onClick={() => openRecord(p)} className="w-full text-left py-1.5 hover:bg-slate-50">
                                            <strong>{p.name}</strong>, {p.age} {isEn ? 'y' : 'वर्ष'}, {p.gender}{p.village ? `, ${p.village}` : ''}{p.phone ? ` · ${p.phone}` : ''}
                                            <span className="text-slate-500"> · {p.id}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}

                    <div className="grid lg:grid-cols-12 gap-5">
                        {/* Left Column (7 cols): Official Medical Intake Form */}
                        <form onSubmit={handleRunTriage} noValidate className="lg:col-span-7 space-y-4">
                            {showDemoFill && (
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-dashed border-red-300 rounded px-3 py-2 text-xs">
                                    <span className="text-slate-700">
                                        <strong className="text-red-800">{isEn ? 'Evaluation demo:' : isHi ? 'मूल्यांकन डेमो:' : 'मूल्यमापन डेमो:'}</strong>{' '}
                                        {isEn ? 'pregnant woman, 34 weeks, with danger signs (critical)' : isHi ? 'गर्भवती महिला, 34 सप्ताह, खतरे के लक्षण (गंभीर)' : 'गरोदर महिला, 34 आठवडे, धोक्याची लक्षणे (गंभीर)'}
                                    </span>
                                    <button type="button" onClick={fillDemoPregnancy}
                                        className="shrink-0 px-3 py-1.5 bg-red-700 hover:bg-red-800 text-white font-bold rounded transition-colors">
                                        {isEn ? 'Fill demo patient' : isHi ? 'डेमो मरीज भरें' : 'डेमो रुग्ण भरा'}
                                    </button>
                                </div>
                            )}
                            {/* Section 1: Demographics Fieldset */}
                            <div className="gov-card">
                                <div className="gov-card-header flex items-center justify-between">
                                    <span>{L.sec1Title}</span>
                                    <span className="text-[10px] font-bold text-slate-600 bg-white border border-slate-300 px-2 py-0.5 rounded">
                                        FHIR R4 Ready
                                    </span>
                                </div>

                                <div className="p-4 space-y-3">
                                    <div className="grid sm:grid-cols-2 gap-3 text-xs">
                                        <div>
                                            <label htmlFor="opd-name" className="block font-bold text-slate-700 mb-1">
                                                {L.fullName} <span className="text-red-600">*</span>
                                            </label>
                                            <input
                                                id="opd-name"
                                                type="text"
                                                required
                                                value={name}
                                                onChange={(e) => setName(e.target.value)}
                                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded text-xs font-bold text-slate-900 focus:outline-none focus:border-[#1F3A6E]"
                                            />
                                        </div>

                                        <div className="grid grid-cols-2 gap-2">
                                            <div>
                                                <label htmlFor="opd-age" className="block font-bold text-slate-700 mb-1">
                                                    {L.ageLabel} <span className="text-red-600">*</span>
                                                </label>
                                                <input
                                                id="opd-age"
                                                    type="number"
                                                    inputMode="numeric"
                                                    required
                                                    min={0}
                                                    max={120}
                                                    value={ageText}
                                                    onChange={(e) => setAgeText(e.target.value)}
                                                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded text-xs font-bold focus:outline-none focus:border-[#1F3A6E]"
                                                />
                                            </div>
                                            <div>
                                                <span id="opd-gender" className="block font-bold text-slate-700 mb-1">
                                                    {L.genderLabel} <span className="text-red-600">*</span>
                                                </span>
                                                <div className="flex border border-slate-300 rounded overflow-hidden" role="radiogroup" aria-labelledby="opd-gender">
                                                    {(['M', 'F', 'O'] as const).map((g) => (
                                                        <button
                                                            key={g}
                                                            type="button"
                                                            role="radio"
                                                            aria-checked={gender === g}
                                                            onClick={() => setGender(g)}
                                                            className={`flex-1 py-1.5 text-xs font-bold transition-colors ${
                                                                gender === g
                                                                    ? 'bg-[#1F3A6E] text-white'
                                                                    : 'bg-white text-slate-700 hover:bg-slate-100'
                                                            }`}
                                                        >
                                                            {g === 'M' ? L.male : g === 'F' ? L.female : L.other}
                                                        </button>
                                                    ))}
                                                </div>
                                            </div>
                                        </div>

                                        <div>
                                            <label htmlFor="opd-abha" className="block font-bold text-slate-700 mb-1">
                                                {L.abhaLabel}
                                            </label>
                                            <input
                                                id="opd-abha"
                                                type="text"
                                                value={abhaId}
                                                onChange={(e) => setAbhaId(e.target.value)}
                                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded text-xs font-mono text-slate-800 focus:outline-none focus:border-[#1F3A6E]"
                                            />
                                        </div>

                                        <div>
                                            <label htmlFor="opd-village" className="block font-bold text-slate-700 mb-1">
                                                {L.villageLabel} <span className="text-red-600">*</span>
                                            </label>
                                            <input
                                                id="opd-village"
                                                type="text"
                                                required
                                                value={village}
                                                onChange={(e) => setVillage(e.target.value)}
                                                className="w-full px-3 py-2 bg-white border border-slate-300 rounded text-xs font-bold text-slate-900 focus:outline-none focus:border-[#1F3A6E]"
                                            />
                                        </div>
                                    </div>

                                    {/* High-Risk Clinical Cohort Selectors */}
                                    <div className="pt-2 border-t border-slate-200 flex items-center gap-3 flex-wrap text-xs">
                                        <label className="flex items-center gap-2 cursor-pointer font-bold text-red-900 bg-red-50 px-3 py-1.5 rounded border border-red-200">
                                            <input
                                                type="checkbox"
                                                checked={draft.pregnant}
                                                onChange={(e) => setField('pregnant', e.target.checked)}
                                                className="w-4 h-4 accent-red-700"
                                            />
                                            <span>{L.ancCohort}</span>
                                        </label>
                                        {draft.pregnant && (
                                            <label className="flex items-center gap-1.5 font-bold text-red-900">
                                                {isEn ? 'Weeks' : isHi ? 'सप्ताह' : 'आठवडे'}
                                                <input type="number" inputMode="numeric" min={4} max={44} value={draft.gestationalWeeks}
                                                    onChange={(e) => setField('gestationalWeeks', e.target.value)}
                                                    className="w-16 px-2 py-1 bg-white border border-red-200 rounded font-mono" />
                                            </label>
                                        )}

                                        <label className="flex items-center gap-2 cursor-pointer font-bold text-amber-900 bg-amber-50 px-3 py-1.5 rounded border border-amber-200">
                                            <input
                                                type="checkbox"
                                                checked={draft.child}
                                                onChange={(e) => setField('child', e.target.checked)}
                                                className="w-4 h-4 accent-amber-700"
                                            />
                                            <span>{L.childCohort}</span>
                                        </label>
                                        {draft.child && (
                                            <label className="flex items-center gap-1.5 font-bold text-amber-900">
                                                {isEn ? 'Age in months' : isHi ? 'आयु (महीने)' : 'वय (महिने)'} <span className="text-red-600">*</span>
                                                <input type="number" inputMode="numeric" min={0} max={60} required value={draft.childAgeMonths}
                                                    onChange={(e) => setField('childAgeMonths', e.target.value)}
                                                    className="w-16 px-2 py-1 bg-white border border-amber-200 rounded font-mono" />
                                            </label>
                                        )}
                                    </div>

                                    {/* Danger signs — ticked, so triage never depends on how a complaint is worded. */}
                                    <fieldset className="pt-2 border-t border-slate-200 text-xs">
                                        <legend className="font-bold text-red-900 mb-1">
                                            {isEn ? 'Danger signs (tick any present)' : isHi ? 'खतरे के लक्षण (जो मौजूद हों, चुनें)' : 'धोक्याची लक्षणे (असतील ती निवडा)'}
                                        </legend>
                                        <DraftTranslationNotice set="clinical" className="mb-2" />
                                        <div className="flex flex-wrap gap-2">
                                            {dangerSignsFor({ pregnant: draft.pregnant, child: draft.child }).map(sign => (
                                                <label key={sign.id} className="flex items-start gap-1.5 cursor-pointer bg-white px-2 py-1 rounded border border-red-200 text-red-900 min-w-0 max-w-full">
                                                    <input
                                                        type="checkbox"
                                                        className="w-4 h-4 mt-0.5 shrink-0 accent-red-700"
                                                        checked={draft.dangerSigns.includes(sign.id)}
                                                        onChange={(e) => setField('dangerSigns', e.target.checked
                                                            ? [...draft.dangerSigns, sign.id]
                                                            : draft.dangerSigns.filter(id => id !== sign.id))}
                                                    />
                                                    {/* The draft translation is never shown alone: the English
                                                        wording sits under it (both clinically unreviewed in hi/mr). */}
                                                    {isEn ? (
                                                        <span lang="en" className="min-w-0 break-words">{sign.label.en}</span>
                                                    ) : (
                                                        <span className="min-w-0 break-words">
                                                            <span lang={language} className="block">{isHi ? sign.label.hi : sign.label.mr}</span>
                                                            <span lang="en" className="block text-[11px] text-red-800">{sign.label.en}</span>
                                                        </span>
                                                    )}
                                                </label>
                                            ))}
                                        </div>
                                    </fieldset>

                                    <div className="pt-2 border-t border-slate-200">
                                        {consentOnFile
                                            ? <ConsentOnRecord consent={consentOnFile} lang={noticeLang} />
                                            : <DataConsentFields idPrefix="opd" value={consentDraft} onChange={setConsentDraft} lang={noticeLang} />}
                                    </div>
                                </div>
                            </div>

                            {/* Section 2: Clinical Vitals */}
                            <div className="gov-card">
                                <div className="gov-card-header flex items-center justify-between">
                                    <span>{L.sec2Title}</span>
                                    <span className="text-[10px] text-slate-600 font-bold">
                                        {L.manualSensor}
                                    </span>
                                </div>

                                <div className="p-4 space-y-4 text-xs">
                                    <div className="grid sm:grid-cols-2 gap-3">
                                        <VitalInput label={L.spo2Label} unit="%" value={draft.spo2} onChange={v => setField('spo2', v)} min={50} max={100} required notMeasured={L.notMeasured}
                                            cannot={{ label: L.cannotMeasure, checked: unmeasured.includes('spo2'), onToggle: on => toggleUnmeasured('spo2', on) }}
                                            severity={(n => n === undefined ? undefined : n < 90 ? 'critical' : n < 95 ? 'caution' : undefined)(num(draft.spo2))} />
                                        <VitalInput label={L.pulseLabel} unit="/min" value={draft.pulse} onChange={v => setField('pulse', v)} min={20} max={250} required notMeasured={L.notMeasured}
                                            severity={(n => n === undefined ? undefined : n > limits.hrCriticalAbove || n < limits.hrCriticalBelow ? 'critical' : n > limits.hrCautionAbove ? 'caution' : undefined)(num(draft.pulse))} />

                                        {/* Blood Pressure — both numbers, never one filled in for the worker. */}
                                        <div className="p-3 bg-slate-50 border border-slate-300 rounded">
                                            <span className="font-bold text-slate-700 uppercase text-[11px] block mb-1">
                                                {L.bpLabel} <span className="text-red-600">*</span>
                                            </span>
                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="number"
                                                    inputMode="numeric"
                                                    aria-label="Systolic"
                                                    placeholder={isEn ? 'Systolic' : 'सिस्टोलिक'}
                                                    required={!unmeasured.includes('bloodPressure')}
                                                    disabled={unmeasured.includes('bloodPressure')}
                                                    min={50}
                                                    max={260}
                                                    value={draft.systolic}
                                                    onChange={(e) => setField('systolic', e.target.value)}
                                                    className="w-full p-1.5 bg-white border border-slate-300 rounded text-center font-mono font-bold text-base text-[#1F3A6E]"
                                                />
                                                <span className="text-slate-400 font-bold">/</span>
                                                <input
                                                    type="number"
                                                    inputMode="numeric"
                                                    aria-label="Diastolic"
                                                    placeholder={isEn ? 'Diastolic' : 'डायस्टोलिक'}
                                                    required={!unmeasured.includes('bloodPressure')}
                                                    disabled={unmeasured.includes('bloodPressure')}
                                                    min={20}
                                                    max={180}
                                                    value={draft.diastolic}
                                                    onChange={(e) => setField('diastolic', e.target.value)}
                                                    className="w-full p-1.5 bg-white border border-slate-300 rounded text-center font-mono font-bold text-base text-[#1F3A6E]"
                                                />
                                            </div>
                                            <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-700">
                                                <input type="checkbox" checked={unmeasured.includes('bloodPressure')} onChange={e => toggleUnmeasured('bloodPressure', e.target.checked)} />
                                                {L.cannotMeasure}
                                            </label>
                                        </div>

                                        {/* Respiratory Rate — a trained triage input with critical thresholds
                                            (>=36 or <=8 /min), so it must be captured at intake. */}
                                        <VitalInput label={L.rrLabel} unit="/min" value={draft.respiratoryRate} onChange={v => setField('respiratoryRate', v)} min={4} max={80} required notMeasured={L.notMeasured}
                                            cannot={{ label: L.cannotMeasure, checked: unmeasured.includes('respiratoryRate'), onToggle: on => toggleUnmeasured('respiratoryRate', on) }}
                                            severity={(n => n === undefined ? undefined : n >= limits.rrCriticalAtOrAbove || n <= limits.rrCriticalAtOrBelow ? 'critical' : n >= limits.rrCautionAtOrAbove ? 'caution' : undefined)(num(draft.respiratoryRate))} />
                                        <VitalInput label={L.tempLabel} unit="°F" step="0.1" value={draft.temperature} onChange={v => setField('temperature', v)} min={90} max={110} notMeasured={L.notMeasured}
                                            severity={(n => n !== undefined && n >= 102.5 ? 'critical' : undefined)(num(draft.temperature))} />
                                        <VitalInput label={L.glucoseLabel} unit="mg/dL" value={draft.glucose} onChange={v => setField('glucose', v)} min={20} max={700} notMeasured={L.notMeasured}
                                            severity={(n => n === undefined ? undefined : n <= 55 || n >= 280 ? 'critical' : n >= 180 ? 'caution' : undefined)(num(draft.glucose))} />

                                        {/* Consciousness (AVPU) — drives the critical override for altered
                                            sensorium, so the worker chooses it; nothing is pre-selected. */}
                                        <div className="p-3 bg-slate-50 border border-slate-300 rounded sm:col-span-2">
                                            <span className="font-bold text-slate-700 uppercase text-[11px] block mb-1">
                                                {L.avpuLabel} <span className="text-red-600">*</span>
                                            </span>
                                            <div className="flex border border-slate-300 rounded overflow-hidden" role="radiogroup" aria-label={L.avpuLabel}>
                                                {([
                                                    ['ALERT', L.avpuAlert],
                                                    ['VOICE', L.avpuVoice],
                                                    ['PAIN', L.avpuPain],
                                                    ['UNRESPONSIVE', L.avpuUnresponsive],
                                                ] as const).map(([level, text]) => (
                                                    <button
                                                        key={level}
                                                        type="button"
                                                        role="radio"
                                                        aria-checked={draft.avpu === level}
                                                        onClick={() => setField('avpu', level as Avpu)}
                                                        className={`flex-1 py-1.5 text-[11px] font-bold transition-colors ${
                                                            draft.avpu === level
                                                                ? level === 'ALERT'
                                                                    ? 'bg-[#1F3A6E] text-white'
                                                                    : 'bg-red-700 text-white'
                                                                : 'bg-white text-slate-700 hover:bg-slate-100'
                                                        }`}
                                                    >
                                                        {text}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Chief Complaint / Symptoms */}
                                    <div>
                                        <div className="flex justify-between items-center mb-1">
                                            <label htmlFor="opd-complaint" className="block font-bold text-slate-700">
                                                {L.complaintLabel}
                                            </label>
                                            {isSupported && (
                                                <button
                                                    type="button"
                                                    disabled={isTranscribing}
                                                    title={engine === 'BHASHINI' ? 'Speech recognition by Bhashini (Government of India)' : 'Speech recognition by this browser'}
                                                    onClick={() => (isListening ? stopListening() : startListening(language === 'mr' ? 'mr-IN' : language === 'hi' ? 'hi-IN' : 'en-IN'))}
                                                    className={`px-2 py-0.5 rounded text-[10px] font-bold flex items-center gap-1 disabled:opacity-60 ${
                                                        isListening ? 'bg-red-600 text-white animate-pulse' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                                                    }`}
                                                >
                                                    <Icon name="mic" className="w-3 h-3" />
                                                    {isTranscribing ? (isEn ? 'Transcribing…' : isHi ? 'लिख रहे हैं…' : 'लिहित आहे…') : isListening ? (engine === 'BHASHINI' ? (isEn ? 'Stop & transcribe' : isHi ? 'रोकें' : 'थांबा') : L.voiceListening) : L.voicePrompt}
                                                    {engine === 'BHASHINI' && <span className="font-normal opacity-80">· Bhashini</span>}
                                                </button>
                                            )}
                                        </div>
                                        {voiceError && (
                                            <p role="alert" className="text-[11px] text-red-700 mb-1">{voiceError}</p>
                                        )}
                                        <textarea
                                            id="opd-complaint"
                                            rows={2}
                                            value={draft.complaint}
                                            onChange={(e) => setField('complaint', e.target.value)}
                                            className="w-full p-2 bg-white border border-slate-300 rounded text-xs font-medium focus:outline-none focus:border-[#1F3A6E]"
                                        />
                                    </div>

                                    {duplicates.length > 0 && (
                                        <div role="alert" className="border border-amber-400 bg-amber-50 p-3 text-[11px] text-amber-950">
                                            <strong className="block mb-1">
                                                {isEn ? 'Already registered? Nothing has been saved yet.' : isHi ? 'पहले से पंजीकृत? अभी कुछ सहेजा नहीं गया है।' : 'आधीच नोंदणी झाली आहे? अजून काहीही जतन केलेले नाही.'}
                                            </strong>
                                            <ul className="space-y-2">
                                                {duplicates.map(({ patient: p, why }) => (
                                                    <li key={p.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-amber-300 px-2 py-1.5">
                                                        <span>
                                                            <strong>{p.name}</strong>, {p.age} {isEn ? 'y' : 'वर्ष'}, {p.gender}{p.village ? `, ${p.village}` : ''}{p.phone ? ` · ${p.phone}` : ''}
                                                            <span className="block text-slate-600">{p.id} — {why}</span>
                                                        </span>
                                                        <button type="button" onClick={() => openRecord(p)} className="shrink-0 px-2.5 py-1.5 bg-[#1F3A6E] text-white font-bold rounded">
                                                            {isEn ? 'Same person — use this record' : isHi ? 'वही व्यक्ति — यही रिकॉर्ड लें' : 'तीच व्यक्ती — हीच नोंद वापरा'}
                                                        </button>
                                                    </li>
                                                ))}
                                            </ul>
                                            <button type="button"
                                                onClick={() => { setNotDuplicateOf(ids => [...ids, ...duplicates.map(d => d.patient.id)]); setDuplicates([]); }}
                                                className="mt-2 px-2.5 py-1.5 border border-amber-700 text-amber-950 font-bold rounded bg-white">
                                                {isEn ? 'A different person — register as new' : isHi ? 'अलग व्यक्ति — नया पंजीकरण करें' : 'वेगळी व्यक्ती — नवीन नोंदणी करा'}
                                            </button>
                                            <p className="mt-1 text-slate-700">{isEn ? 'Then press the triage button again.' : isHi ? 'फिर ट्राइएज बटन दोबारा दबाएँ।' : 'नंतर ट्राइएज बटण पुन्हा दाबा.'}</p>
                                        </div>
                                    )}

                                    {formProblems.length > 0 && (
                                        <div role="alert" className="border border-red-300 bg-red-50 p-3 text-[11px] text-red-900">
                                            <strong className="block mb-1">{isEn ? 'Complete these before triage:' : isHi ? 'ट्राइएज से पहले पूरा करें:' : 'ट्राइएजपूर्वी हे पूर्ण करा:'}</strong>
                                            <ul className="list-disc pl-4 space-y-0.5">
                                                {formProblems.map(problem => <li key={problem}>{problem}</li>)}
                                            </ul>
                                        </div>
                                    )}

                                    {/* Submit Button */}
                                    <button
                                        type="submit"
                                        disabled={isAnalyzing}
                                        className="w-full py-3 bg-[#1F3A6E] hover:bg-[#16294E] text-white text-sm font-bold rounded shadow transition-colors flex items-center justify-center gap-2"
                                    >
                                        {isAnalyzing ? (
                                            <span>{L.analyzingBtn}</span>
                                        ) : (
                                            <span>{L.runTriageBtn}</span>
                                        )}
                                    </button>
                                </div>
                            </div>
                        </form>

                        {/* Right Column (5 cols): Official Slip & Live Queue Board */}
                        <div className="lg:col-span-5 space-y-4">
                            {/* Official Triage Result & Token Receipt Slip */}
                            {triageResult && generatedToken ? (
                                <div className="gov-card border-2 border-[#1F3A6E] shadow-sm animate-fade-in">
                                    <div className="bg-[#1F3A6E] text-white p-3 text-center border-b border-slate-300">
                                        <span className="text-[10px] uppercase font-bold tracking-wider text-amber-300 block">
                                            {L.receiptGovt}
                                        </span>
                                        <h3 className="text-sm font-black">
                                            {L.receiptTitle}
                                        </h3>
                                        <span className="text-[10px] text-slate-300">
                                            Government OPD Token Slip • {createdPatient ? facilityById(createdPatient.registeredAtFacilityId, facilities)?.name : ''}
                                        </span>
                                    </div>

                                    <div className="p-4 space-y-3 text-xs bg-[#FAFBFD]">
                                        <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                                            <div>
                                                <span className="text-slate-600 block text-[10px] uppercase font-bold">{L.tokenLabel}</span>
                                                <strong className="text-2xl font-mono font-black text-[#1F3A6E]">{generatedToken}</strong>
                                            </div>
                                            <div className="text-right">
                                                <span className="text-slate-600 block text-[10px] uppercase font-bold">{L.priorityLabel}</span>
                                                <span className={`px-2.5 py-1 rounded text-xs font-black uppercase ${
                                                    triageResult.status === 'RED'
                                                        ? 'bg-red-600 text-white'
                                                        : triageResult.status === 'YELLOW'
                                                        ? 'bg-amber-500 text-slate-950'
                                                        : 'bg-emerald-700 text-white'
                                                }`}>
                                                    {triageResult.priority} ({triageResult.status})
                                                </span>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-2 gap-2 text-[11px] bg-white p-2.5 rounded border border-slate-200">
                                            <div>
                                                <span className="text-slate-600 block">{L.patNameLabel}</span>
                                                <strong className="text-slate-800">{createdPatient?.name} ({createdPatient?.age} {isEn ? 'Yrs' : 'वर्षे'} / {createdPatient?.gender})</strong>
                                            </div>
                                            <div>
                                                <span className="text-slate-600 block">{L.patVillageLabel}</span>
                                                <strong className="text-slate-800">{createdPatient?.village}</strong>
                                            </div>
                                            <div>
                                                <span className="text-slate-600 block">{L.patAbhaLabel}</span>
                                                <strong className="text-slate-800 font-mono text-[10px]">{createdPatient?.abhaId || (isEn ? "not recorded" : "नोंद नाही")}</strong>
                                            </div>
                                            <div>
                                                <span className="text-slate-600 block">{L.patRoomLabel}</span>
                                                <strong className="text-[#1F3A6E]">{triageResult.status === 'RED' ? L.roomEmergency : facility?.type === 'SC' ? L.roomSC : L.roomMO}</strong>
                                            </div>
                                        </div>

                                        <div className="p-2 bg-amber-50 border border-amber-200 rounded text-[11px] text-amber-900 leading-snug">
                                            <strong>{L.actionLabel}</strong> {triageResult.recommendedAction}
                                        </div>

                                        {/* Clinical basis — states who actually decided, model or protocol */}
                                        <div className="p-2 bg-white border border-slate-200 rounded text-[11px] text-slate-700 leading-snug space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                                <strong className="text-[10px] uppercase tracking-wide text-slate-600">
                                                    {L.basisLabel}
                                                </strong>
                                                <span className="font-mono text-[10px] text-slate-600">
                                                    {triageResult.processingTime} ms
                                                </span>
                                            </div>
                                            <p className="text-slate-700">{triageResult.reasoning}</p>
                                            <p className="text-[10px] text-slate-600">{L.srcRules}</p>
                                            <p className={`text-[10px] ${triageResult.modelCheck.ran && triageResult.modelCheck.agreement === 'HIGHER' ? 'font-semibold text-amber-900' : 'text-slate-600'}`}>
                                                {!triageResult.modelCheck.ran ? (triageResult.modelCheck.reason === 'NOT_FOR_CHILDREN' ? L.modelChildren : triageResult.modelCheck.reason === 'INCOMPLETE_VITALS' ? L.modelIncomplete : L.modelOff)
                                                    : triageResult.modelCheck.agreement === 'AGREES' ? L.modelAgrees
                                                    : triageResult.modelCheck.agreement === 'HIGHER' ? L.modelHigher
                                                    : L.modelLower}
                                            </p>
                                            <p className="text-[10px] font-semibold text-slate-700 border-t border-slate-200 pt-1">{L.advisory}</p>
                                        </div>

                                        {/* The clinician's own acuity, recorded beside the tool's for the pilot */}
                                        <section aria-labelledby="opd-review-title" className="p-2 bg-white border border-slate-300 rounded text-[11px] text-slate-800 space-y-1.5">
                                            <h4 id="opd-review-title" className="text-[10px] uppercase tracking-wide font-bold text-slate-700">
                                                {isEn ? 'Your triage (pilot study)' : isHi ? 'आपका ट्राइएज (पायलट अध्ययन)' : 'तुमचे ट्राइएज (पायलट अभ्यास)'}
                                            </h4>
                                            {/* Always present, so the result is announced when it appears. */}
                                            <p ref={reviewStatusRef} tabIndex={-1} role="status" className="font-bold focus:outline-none">
                                                {review && `${isEn ? 'Recorded' : isHi ? 'दर्ज' : 'नोंदवले'}: ${isEn ? 'you' : isHi ? 'आप' : 'तुम्ही'} ${review.clinician} · NalamMesh ${review.tool}`}
                                            </p>
                                            {!review && (
                                                <>
                                                    <p className="leading-snug">
                                                        {isEn
                                                            ? 'After examining the patient, what is your triage? It is recorded beside NalamMesh’s for the pilot; a more urgent rating raises the patient’s priority, a less urgent one never lowers it.'
                                                            : isHi
                                                            ? 'मरीज़ की जाँच के बाद आपका ट्राइएज क्या है? पायलट के लिए यह NalamMesh के परिणाम के साथ दर्ज होगा; अधिक गंभीर रेटिंग से प्राथमिकता बढ़ती है, कम गंभीर रेटिंग से कभी घटती नहीं।'
                                                            : 'रुग्णाची तपासणी केल्यानंतर तुमचे ट्राइएज काय आहे? पायलटसाठी ते NalamMesh च्या निकालासोबत नोंदवले जाईल; अधिक गंभीर निवडल्यास प्राधान्य वाढते, कमी गंभीर निवडल्यास कधीही कमी होत नाही.'}
                                                    </p>
                                                    <div className="flex gap-1.5" role="group" aria-labelledby="opd-review-title">
                                                        {(['RED', 'YELLOW', 'GREEN'] as const).map(level => (
                                                            <button
                                                                key={level}
                                                                type="button"
                                                                disabled={savingReview}
                                                                onClick={() => recordReview(level)}
                                                                className={`flex-1 py-1.5 rounded text-xs font-black border disabled:opacity-60 ${
                                                                    level === 'RED' ? 'bg-red-700 text-white border-red-800' : level === 'YELLOW' ? 'bg-amber-400 text-slate-950 border-amber-500' : 'bg-emerald-700 text-white border-emerald-800'
                                                                }`}
                                                            >
                                                                {level}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </>
                                            )}
                                        </section>

                                        <div className="flex gap-2 pt-1">
                                            <button
                                                type="button"
                                                onClick={() => setShowQR(true)}
                                                className="gov-btn gov-btn-secondary text-xs flex-1 inline-flex items-center justify-center gap-1.5"
                                            >
                                                <Icon name="printer" className="w-3.5 h-3.5" /> {L.wristbandBtn}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => createdPatient && downloadFHIRRecord(createdPatient)}
                                                className="gov-btn gov-btn-primary text-xs flex-1 inline-flex items-center justify-center gap-1.5"
                                            >
                                                <Icon name="download" className="w-3.5 h-3.5" /> {L.downloadFHIR}
                                            </button>
                                        </div>
                                        <button type="button" onClick={resetForNextPatient} className="gov-btn gov-btn-secondary text-xs w-full">
                                            {isEn ? 'Register next patient' : isHi ? 'अगला मरीज़ दर्ज करें' : 'पुढील रुग्णाची नोंद करा'}
                                        </button>
                                    </div>
                                </div>
                            ) : isAnalyzing ? (
                                <div className="gov-card p-6 text-center text-xs text-slate-600 space-y-3">
                                    <div
                                        className="w-8 h-8 mx-auto rounded-full border-[3px] border-slate-200 border-t-[#1F3A6E] animate-spin"
                                        role="status"
                                        aria-label={L.analyzingTitle}
                                    />
                                    <strong className="text-slate-700 block text-xs">
                                        {L.analyzingTitle}
                                    </strong>
                                    <p className="text-[11px] text-slate-600 leading-relaxed">
                                        {L.analyzingDesc}
                                    </p>
                                </div>
                            ) : (
                                <div className="gov-card p-4 text-center text-xs text-slate-600 space-y-2">
                                    <Icon name="clipboard" className="w-7 h-7 mx-auto text-slate-300" />
                                    <strong className="text-slate-700 block text-xs">
                                        {L.waitingAnalysisTitle}
                                    </strong>
                                    <p className="text-[11px] text-slate-600 leading-relaxed">
                                        {L.waitingAnalysisDesc}
                                    </p>
                                </div>
                            )}

                            {/* Official Live Queue Table (NIC Style) */}
                            <div className="gov-card">
                                <div className="gov-card-header flex items-center justify-between">
                                    <span>{L.queueHeader}</span>
                                    <span className="text-[10px] font-bold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded">
                                        {L.queueLive}
                                    </span>
                                </div>

                                <div className="overflow-x-auto">
                                    <table className="gov-table">
                                        <thead>
                                            <tr>
                                                <th>{L.colToken}</th>
                                                <th>{L.colPatient}</th>
                                                <th>{L.colPriority}</th>
                                                <th>{L.colWait}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {queue.slice(0, 6).map((q) => (
                                                <tr key={q.id}>
                                                    <td className="font-mono font-bold text-[#1F3A6E]">{q.tokenNumber}</td>
                                                    <td className="font-semibold">{q.patientName}</td>
                                                    <td>
                                                        <span className={`px-1.5 py-0.5 text-[9px] font-bold rounded ${
                                                            q.priority === 'EMERGENCY'
                                                                ? 'bg-red-100 text-red-800'
                                                                : q.priority === 'URGENT'
                                                                ? 'bg-amber-100 text-amber-800'
                                                                : 'bg-emerald-100 text-emerald-800'
                                                        }`}>
                                                            {q.priority}
                                                        </span>
                                                    </td>
                                                    {/* Measured: registration to call, or to now while still waiting. */}
                                                    <td className="text-slate-600">{waitedMinutes(q) ?? '—'}{waitedMinutes(q) !== null && ` ${L.minUnit}`}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* QR Wristband Modal */}
                    {showQR && createdPatient && (
                        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
                            <div className="bg-white rounded border border-slate-400 p-4 max-w-sm w-full space-y-3">
                                <div className="flex items-center justify-between border-b pb-2">
                                    <strong className="text-xs font-bold text-[#1F3A6E]">{isEn ? 'Patient ID QR Wristband' : 'रुग्ण ओळख QR रिस्टबँड'}</strong>
                                    <button onClick={() => setShowQR(false)} className="text-xs font-bold text-slate-600">✕ {isEn ? 'Close' : 'बंद करा'}</button>
                                </div>
                                <QRWristband patient={createdPatient} />
                                <button
                                    onClick={() => window.print()}
                                    className="gov-btn gov-btn-primary w-full text-xs inline-flex items-center justify-center gap-1.5"
                                >
                                    <Icon name="printer" className="w-3.5 h-3.5" /> {isEn ? 'Print Wristband' : 'प्रिंट काढा (Print)'}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
}

/**
 * One vital sign, typed exactly as read off the device. Empty means not
 * measured — shown as such, never replaced by a normal value.
 */
function VitalInput({ label, unit, value, onChange, min, max, step, required, severity, notMeasured, cannot }: {
    label: string;
    unit: string;
    value: string;
    onChange: (value: string) => void;
    min: number;
    max: number;
    step?: string;
    required?: boolean;
    severity?: 'critical' | 'caution';
    notMeasured: string;
    /** A "could not be measured" box for a reading that needs equipment. */
    cannot?: { label: string; checked: boolean; onToggle: (on: boolean) => void };
}) {
    const tone = severity === 'critical' ? 'text-red-700 font-black' : severity === 'caution' ? 'text-amber-700 font-black' : 'text-[#1F3A6E]';
    return (
        <div className="p-3 bg-slate-50 border border-slate-300 rounded">
          <label className="block">
            <span className="flex justify-between items-center mb-1">
                <span className="font-bold text-slate-700 uppercase text-[11px]">
                    {label} {required && <span className="text-red-600">*</span>}
                </span>
                <span className="text-slate-600 text-[10px]">{value.trim() === '' ? notMeasured : unit}</span>
            </span>
            <input
                type="number"
                inputMode="decimal"
                required={required && !cannot?.checked}
                disabled={cannot?.checked}
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className={`w-full p-1.5 bg-white border border-slate-300 rounded text-center font-mono font-bold text-base disabled:bg-slate-100 ${tone}`}
            />
          </label>
          {cannot && (
            <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-700">
                <input type="checkbox" checked={cannot.checked} onChange={e => cannot.onToggle(e.target.checked)} />
                {cannot.label}
            </label>
          )}
        </div>
    );
}
