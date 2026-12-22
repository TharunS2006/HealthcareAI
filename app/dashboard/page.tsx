/**
 * District & Facility Health Dashboard — NalamMesh
 * Administrative View for District Health Officer (DHO) & Medical Superintendents
 * Full Trilingual Localization: English, Marathi (मराठी), and Hindi (हिन्दी)
 *
 * The district figures come from the district service, computed from every
 * record the devices uploaded (GET /api/v1/district/overview). They used to be
 * counted from the records on this device, so they depended on which device
 * was looking, and the officer's phone had to hold every patient in the
 * district; it now holds only the patients the district acts on. When the
 * service cannot be reached the page keeps its last answer, or falls back to
 * the same rules over this device's records (lib/analytics/districtFigures.ts)
 * and says so. The facility tree and the high-risk list are built from the
 * facility and patient records on this device (components/dashboard/
 * FacilityTree.tsx, lib/analytics/patientSummary.ts). A rate with nothing to
 * measure shows "awaiting data".
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import PortalShell from '@/components/gov/PortalShell';
import GovPanel from '@/components/gov/GovPanel';
import MobileMenu from '@/components/shared/MobileMenu';
import DemoModeToggle from '@/components/shared/DemoModeToggle';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import { useQueueStore } from '@/stores/queueStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useMeshStatus } from '@/lib/hooks/useMeshStatus';
import {
    scoreAllFacilities,
    computeTravelSavings,
} from '@/lib/analytics/facilityMetrics';
import Link from 'next/link';
import ReferralCommand from '@/components/dashboard/ReferralCommand';
import FacilityTree from '@/components/dashboard/FacilityTree';
import { clinicalSummary } from '@/lib/analytics/patientSummary';
import { districtSuffix } from '@/lib/config/deployment';
import { PRODUCTION } from '@/lib/config/mode';
import OfficialHealthContext from '@/components/dashboard/OfficialHealthContext';
import { useSession } from '@/lib/auth/session';
import { isDistrictWide, ROLE_LABELS } from '@/lib/auth/permissions';
import { useDistrictOverview } from '@/lib/hooks/useDistrictOverview';
import { districtFigures, figuresFromOverview } from '@/lib/analytics/districtFigures';
import DevicesPanel from '@/components/shared/DevicesPanel';
import { clockTime, dateTime } from '@/lib/utils/time';

export default function DashboardPage() {
    const session = useSession();
    // DHO and Super Admin see the district; a Hospital Admin gets a read-only
    // Command Center for their own facility — no district patient lists.
    const districtWide = isDistrictWide(session?.role ?? null);
    const { patients, loadPatients } = usePatientStore();
    const { referrals, loadReferrals } = useReferralStore();
    const { queue, loadQueue } = useQueueStore();
    const { facilities, medicines, loadAll } = useFacilityStore();
    const { language } = useLanguageStore();
    const meshStatus = useMeshStatus();

    const isEn = language === 'en';
    const isHi = language === 'hi';

    useEffect(() => {
        loadPatients();
        loadReferrals();
        loadQueue();
        loadAll();
    }, [loadPatients, loadReferrals, loadQueue, loadAll]);

    // District figures: the district service's, over every uploaded record; its
    // last answer if it cannot be reached now; else the same rules over the
    // records on this device — and the page says which.
    const overviewState = useDistrictOverview(districtWide, session?.userId ?? null);
    const serviceAnswer = overviewState.status === 'ok' ? overviewState : overviewState.status === 'failed' ? overviewState.last : null;
    const deviceFigures = useMemo(() => districtFigures(patients, referrals, queue, medicines), [patients, referrals, queue, medicines]);
    const fig = serviceAnswer ? figuresFromOverview(serviceAnswer.overview) : deviceFigures;
    // 'local': the district service was never asked (no session yet, or a role it does not answer).
    const source: 'service' | 'stale' | 'device' | 'loading' | 'local' =
        overviewState.status === 'ok' ? 'service'
            : serviceAnswer ? 'stale'
            : overviewState.status === 'loading' ? 'loading'
            : overviewState.status === 'off' ? 'local'
            : 'device';

    const redCount = fig.triage.red;
    const pendingRefs = fig.openReferrals;
    const inTransitCount = fig.inTransit;
    const waitingQueue = fig.queue.waiting;

    // The action list: the high-risk patients whose records are on this device.
    const highRiskPatients = patients.filter(p => (p.highRiskFlags && p.highRiskFlags.length > 0) || p.triageStatus === 'RED');

    const scorecards = useMemo(() => scoreAllFacilities(facilities), [facilities]);
    const dangerSigns = fig.dangerSigns;
    // Needs each facility's distance, which only the device has: always from its records.
    const travel = useMemo(
        () => computeTravelSavings(patients, referrals, facilities),
        [patients, referrals, facilities]
    );

    // IPHS quality indicators, measured rather than asserted (rules in lib/analytics/districtFigures.ts).
    const decidedCount = fig.referralsDecided;
    const completedRefs = fig.referralsCompleted;
    const referralCompletionRate = fig.referralCompletionPct ?? 0;
    const avgWaitMinutes = fig.queue.avgWaitMinutes ?? 0;
    const waitMeasured = fig.queue.avgWaitMinutes !== null;
    // IPHS benchmark for OPD waiting is 30 minutes; score against that, floored at 0.
    const waitTimeScore = !waitMeasured
        ? 0
        : Math.max(0, Math.min(100, Math.round(((30 - avgWaitMinutes) / 30) * 100)));
    const medicineAvailability = fig.medicines.availabilityPct ?? 0;
    const maternalFollowUpRate = fig.maternal.pct ?? 0;

    const through = serviceAnswer?.overview.records_through ?? null;
    const fetchedAt = serviceAnswer ? new Date(serviceAnswer.fetchedAt) : null;

    const sourceShort = serviceAnswer
        ? (isEn ? 'from the district service' : isHi ? 'ज़िला सेवा से' : 'जिल्हा सेवेकडून')
        : (isEn ? 'from the records on this device' : isHi ? 'इस डिवाइस के अभिलेखों से' : 'या उपकरणावरील नोंदींवरून');

    // Localization Dictionary for Dashboard
    const txt = {
        deptTag: isEn ? 'Government of Maharashtra • Public Health Dept' : isHi ? 'महाराष्ट्र सरकार • लोक स्वास्थ्य विभाग' : 'महाराष्ट्र शासन • सार्वजनिक आरोग्य विभाग',
        title: isEn ? `District Health Command${districtSuffix(language)}` : isHi ? `जिला स्वास्थ्य कमांड केंद्र${districtSuffix(language)}` : `जिल्हा आरोग्य कमांड केंद्र${districtSuffix(language)}`,
        subTitle: isEn
            ? 'Sub-Centres, PHCs, CHCs and the District Hospital — district totals from the district service, and the referral network'
            : isHi
            ? 'उप-केंद्र, प्राथमिक स्वास्थ्य केंद्र (PHC), सामुदायिक स्वास्थ्य केंद्र (CHC) और जिला अस्पताल — ज़िला सेवा से ज़िले के आँकड़े, व रेफरल नेटवर्क'
            : 'उप-केंद्रे, प्राथमिक आरोग्य केंद्रे (PHC), ग्रामीण रुग्णालये (CHC) आणि जिल्हा रुग्णालय — जिल्हा सेवेकडून जिल्ह्याचे आकडे, व संदर्भ नेटवर्क',
        meshOnline: isEn ? 'Mesh Relay Online' : isHi ? 'मेश रिले ऑनलाइन' : 'मेश रिले ऑनलाइन',
        meshStandalone: isEn ? 'Mesh Relay Standalone' : isHi ? 'मेश रिले स्वतंत्र' : 'मेश रिले स्वतंत्र',
        meshConnecting: isEn ? 'Mesh Relay Connecting' : isHi ? 'मेश रिले जुड़ रहा है' : 'मेश रिले जोडत आहे',

        // Metrics
        patientsToday: isEn ? 'Patients in System' : isHi ? 'सिस्टम में कुल मरीज' : 'प्रणालीतील एकूण रुग्ण',
        // Where the district figures come from — always said, never assumed.
        // The newest record the service has received: when it last heard anything, not a promise that nothing is missing.
        figuresMeta: source === 'service'
            ? (isEn ? `District service${through ? ` · newest record ${dateTime(through)}` : ''}`
                : isHi ? `ज़िला सेवा${through ? ` · नवीनतम अभिलेख ${dateTime(through)}` : ''}`
                : `जिल्हा सेवा${through ? ` · नवीनतम नोंद ${dateTime(through)}` : ''}`)
            : source === 'stale'
            ? (isEn ? `District service, at ${clockTime(fetchedAt ?? undefined)}` : isHi ? `ज़िला सेवा, ${clockTime(fetchedAt ?? undefined)} पर` : `जिल्हा सेवा, ${clockTime(fetchedAt ?? undefined)} वाजता`)
            : source === 'loading'
            ? (isEn ? 'Asking the district service… (this device meanwhile)' : isHi ? 'ज़िला सेवा से पूछा जा रहा है… (तब तक यह डिवाइस)' : 'जिल्हा सेवेकडे विचारणा सुरू आहे… (तोपर्यंत हे उपकरण)')
            : (isEn ? 'Records on this device' : isHi ? 'इस डिवाइस के अभिलेख' : 'या उपकरणावरील नोंदी'),
        figuresNotice: source === 'stale'
            ? (isEn ? `The district service cannot be reached now: these are its figures from ${clockTime(fetchedAt ?? undefined)}.`
                : isHi ? `अभी ज़िला सेवा से संपर्क नहीं हो पा रहा: ये ${clockTime(fetchedAt ?? undefined)} के उसके आँकड़े हैं।`
                : `सध्या जिल्हा सेवेशी संपर्क होत नाही: हे ${clockTime(fetchedAt ?? undefined)} वाजताचे तिचे आकडे आहेत.`)
            : source === 'device' || source === 'loading'
            ? (isEn ? `${source === 'loading' ? 'Until the district service answers' : 'The district service could not be reached, so'} these are counted from the records on this device. A district officer's device usually holds only the patients the district acts on (ever RED, high-risk or referred), so the counts may be low and the mix may lean towards urgent cases.`
                : isHi ? `${source === 'loading' ? 'ज़िला सेवा के उत्तर तक' : 'ज़िला सेवा से संपर्क नहीं हो सका, इसलिए'} ये इस डिवाइस के अभिलेखों से गिने गए हैं। ज़िला अधिकारी के डिवाइस पर आम तौर पर केवल वे मरीज़ रहते हैं जिन पर ज़िले को कार्रवाई करनी है (कभी RED, उच्च जोखिम या रेफर किए गए), इसलिए संख्याएँ कम हो सकती हैं और अनुपात गंभीर मामलों की ओर झुका हो सकता है।`
                : `${source === 'loading' ? 'जिल्हा सेवेचे उत्तर येईपर्यंत' : 'जिल्हा सेवेशी संपर्क झाला नाही, म्हणून'} हे या उपकरणावरील नोंदींवरून मोजले आहेत. जिल्हा अधिकाऱ्याच्या उपकरणावर सहसा फक्त ज्या रुग्णांवर जिल्ह्याला कारवाई करायची आहे तेच असतात (कधी RED, उच्च जोखमीचे किंवा संदर्भित), त्यामुळे संख्या कमी असू शकतात आणि प्रमाण गंभीर रुग्णांकडे झुकलेले असू शकते.`)
            : source === 'local'
            ? (isEn ? 'Counted from the records on this device.' : isHi ? 'इस डिवाइस के अभिलेखों से गिने गए।' : 'या उपकरणावरील नोंदींवरून मोजले.')
            : null,
        triageMix: isEn
            ? `${fig.triage.red} red · ${fig.triage.yellow} yellow · ${fig.triage.green} green`
            : isHi
            ? `${fig.triage.red} लाल · ${fig.triage.yellow} पीला · ${fig.triage.green} हरा`
            : `${fig.triage.red} लाल · ${fig.triage.yellow} पिवळा · ${fig.triage.green} हिरवा`,
        onThisDevice: isEn ? 'From the records on this device' : isHi ? 'इस डिवाइस के अभिलेखों से' : 'या उपकरणावरील नोंदींवरून',
        pendingReferrals: isEn ? 'Pending Referrals' : isHi ? 'प्रलंबित रेफरल' : 'प्रलंबित संदर्भ सेवा (रेफरल)',
        inTransit: isEn ? `${inTransitCount} In-Transit (102/108)` : isHi ? `${inTransitCount} मार्ग में (१०२/१०८)` : `${inTransitCount} मार्गावर (१०२/१०८)`,
        viewLink: isEn ? 'View →' : isHi ? 'देखें →' : 'पहा →',
        queueLength: isEn ? 'Queue Length (PHC)' : isHi ? 'ओपीडी कतार (PHC)' : 'ओपीडी रांग (PHC)',
        avgWait: !waitMeasured
            ? (isEn ? 'Avg. Wait Time: no data yet' : isHi ? 'औसत प्रतीक्षा समय: अभी कोई डेटा नहीं' : 'सरासरी प्रतीक्षा वेळ: अद्याप डेटा नाही')
            : (isEn ? `Avg. Wait Time: ${avgWaitMinutes} mins` : isHi ? `औसत प्रतीक्षा समय: ${avgWaitMinutes} मिनट` : `सरासरी प्रतीक्षा वेळ: ${avgWaitMinutes} मिनिटे`),
        highRiskAlerts: isEn ? 'High-Risk Alerts' : isHi ? 'उच्च जोखिम अलर्ट' : 'उच्च जोखीम सूचना',
        criticalFollowups: isEn
            ? `${redCount} Critical • Overdue Follow-ups`
            : isHi
            ? `${redCount} गंभीर • लंबित फॉलो-अप`
            : `${redCount} अतिगंभीर • प्रलंबित तपासणी`,

        // Continuum Tree
        treeTitle: isEn ? 'Referral Network' : isHi ? 'रेफरल नेटवर्क' : 'संदर्भ सेवा नेटवर्क',
        treeSub: isEn ? 'District Hospital → Sub-District → CHC → PHC → Sub-Centres, as the facility records report them' : isHi ? 'जिला अस्पताल → उप-जिला अस्पताल → CHC → PHC → उप-केंद्र, केंद्र अभिलेखों के अनुसार' : 'जिल्हा रुग्णालय → उपजिल्हा रुग्णालय → CHC → PHC → उप-केंद्रे, संस्थांच्या नोंदींनुसार',
        nodesConnected: isEn ? `${facilities.length} facilities` : isHi ? `${facilities.length} केंद्र` : `${facilities.length} केंद्रे`,
        
        // High-Risk Action List
        actionListTitle: isEn ? 'High-Risk Patient Action List' : isHi ? 'उच्च जोखिम मरीज कार्य सूची' : 'उच्च जोखीम रुग्ण कृती सूची',
        actionRequired: isEn ? 'Action Required' : isHi ? 'कार्रवाई अपेक्षित' : 'त्वरित कारवाई आवश्यक',
        openRecord: isEn ? 'Open Record →' : isHi ? 'विवरण खोलें →' : 'नोंद पहा →',
        priorityRed: isEn ? 'RED PRIORITY' : isHi ? 'अति गंभीर (लाल)' : 'तातडीचे (लाल)',
        priorityYellow: isEn ? 'YELLOW PRIORITY' : isHi ? 'प्राथमिकता (पीला)' : 'प्राधान्य (पिवळा)',
        priorityGreen: isEn ? 'GREEN PRIORITY' : isHi ? 'सामान्य (हरा)' : 'नियमित (हिरवा)',

        // Danger-sign cascade (mortality prevention telemetry)
        cascadeTitle: isEn ? 'Danger-Sign Escalation Cascade' : isHi ? 'खतरे के लक्षण एस्केलेशन शृंखला' : 'धोकादायक लक्षण एस्केलेशन शृंखला',
        cascadeSub: isEn
            ? 'Tracks every detected danger sign through to definitive care. Cases detected but never escalated are the avoidable-mortality gap MDSR/CDR reviews look for.'
            : isHi
            ? 'प्रत्येक खतरे के लक्षण को निश्चित उपचार तक ट्रैक करता है। पहचाने गए किंतु रेफर न किए गए मामले ही टाली जा सकने वाली मृत्यु का अंतर हैं।'
            : 'प्रत्येक धोकादायक लक्षणाचा निश्चित उपचारापर्यंत मागोवा. आढळूनही संदर्भित न झालेली प्रकरणे हीच टाळता येणाऱ्या मृत्यूची तफावत आहे.',
        detected: isEn ? 'Detected' : isHi ? 'पहचाने गए' : 'आढळले',
        escalated: isEn ? 'Escalated' : isHi ? 'रेफर किए' : 'संदर्भित',
        reachedCare: isEn ? 'Reached Care' : isHi ? 'उपचार मिला' : 'उपचार मिळाले',
        escalationRate: isEn ? 'Escalation Rate' : isHi ? 'रेफरल दर' : 'संदर्भ दर',
        awaitingEscalation: isEn
            ? 'danger sign(s) detected but not yet escalated — review today'
            : isHi
            ? 'खतरे के लक्षण पहचाने गए किंतु रेफर नहीं — आज समीक्षा करें'
            : 'धोकादायक लक्षणे आढळली पण संदर्भित नाहीत — आज आढावा घ्या',
        noBacklog: isEn
            ? 'Every detected danger sign has been escalated'
            : isHi
            ? 'सभी पहचाने गए खतरे के लक्षण रेफर किए जा चुके हैं'
            : 'सर्व आढळलेली धोकादायक लक्षणे संदर्भित झाली आहेत',
        stillInTransit: isEn ? 'still in the referral pipeline' : isHi ? 'अभी भी रेफरल पाइपलाइन में' : 'अद्याप संदर्भ प्रक्रियेत',

        // Travel burden avoided
        travelTitle: isEn ? 'Travel Burden Avoided' : isHi ? 'यात्रा भार में कमी' : 'प्रवास भार बचत',
        travelSub: isEn
            ? 'Round-trip distance patients did not travel because the episode was closed at their nearest Sub-Centre/PHC/CHC instead of the district hospital. Referred patients are excluded — they travelled anyway.'
            : isHi
            ? 'रोगियों द्वारा न की गई आवागमन दूरी, क्योंकि उपचार निकटतम उपकेंद्र/PHC/CHC पर ही पूर्ण हुआ। रेफर किए गए रोगी शामिल नहीं हैं।'
            : 'रुग्णांनी न केलेले येण्या-जाण्याचे अंतर, कारण उपचार जवळच्या उपकेंद्र/PHC/CHC मध्येच पूर्ण झाले. संदर्भित रुग्ण वगळले आहेत.',
        episodes: isEn ? 'Episodes' : isHi ? 'प्रकरण' : 'प्रकरणे',
        kmAvoided: isEn ? 'KM Avoided' : isHi ? 'कि.मी. बचे' : 'कि.मी. वाचले',
        hoursAvoided: isEn ? 'Hours Avoided' : isHi ? 'घंटे बचे' : 'तास वाचले',
        avgPerEpisode: isEn ? 'Average per episode:' : isHi ? 'प्रति प्रकरण औसत:' : 'प्रति प्रकरण सरासरी:',
        hoursRoundTrip: isEn ? 'hours round trip' : isHi ? 'घंटे आना-जाना' : 'तास येणे-जाणे',
        noLocalEpisodes: isEn
            ? 'No locally-closed episodes yet — every current patient was referred onward.'
            : isHi
            ? 'अभी तक कोई स्थानीय रूप से पूर्ण प्रकरण नहीं — सभी रोगी रेफर किए गए।'
            : 'अद्याप स्थानिक पातळीवर पूर्ण झालेले प्रकरण नाही — सर्व रुग्ण संदर्भित झाले.',

        // Facility scorecards
        scorecardTitle: isEn ? 'Facility Scorecards (IPHS 2022 Benchmark)' : isHi ? 'सुविधा स्कोरकार्ड (IPHS 2022)' : 'आरोग्य संस्था गुणपत्रिका (IPHS 2022)',
        scorecardSub: isEn ? 'Weakest facility first — each tier scored against its own IPHS norm' : isHi ? 'सबसे कमजोर पहले — प्रत्येक स्तर अपने IPHS मानक पर' : 'सर्वात कमकुवत प्रथम — प्रत्येक स्तर स्वतःच्या IPHS मानकानुसार',
        colFacility: isEn ? 'Facility' : isHi ? 'सुविधा' : 'संस्था',
        colTier: isEn ? 'Tier' : isHi ? 'स्तर' : 'स्तर',
        colScore: isEn ? 'Grade' : isHi ? 'ग्रेड' : 'श्रेणी',
        colGaps: isEn ? 'Primary Gap' : isHi ? 'मुख्य कमी' : 'प्रमुख त्रुटी',
        meetsNorms: isEn ? 'Meets IPHS norms' : isHi ? 'IPHS मानक पूर्ण' : 'IPHS मानके पूर्ण',
        moreGaps: isEn ? 'more' : isHi ? 'और' : 'अधिक',
        awaitingData: isEn ? 'Awaiting data' : isHi ? 'डेटा प्रतीक्षित' : 'डेटा प्रतीक्षेत',
        noCompletedConsults: isEn
            ? 'No completed consultations yet today'
            : isHi
            ? 'आज अभी तक कोई परामर्श पूर्ण नहीं'
            : 'आज अद्याप कोणतीही तपासणी पूर्ण नाही',

        // Emergency Dispatch Banner
        dispatchTitle: isEn ? '108 / 102 Emergency Dispatch' : isHi ? '१०८ / १०२ आपातकालीन एम्बुलेंस नियंत्रण' : '१०८ / १०२ आपत्कालीन रुग्णवाहिका नियंत्रण',
        // Counted from dispatched referrals — nothing in this build tracks vehicles.
        dispatchSub: isEn
            ? `${inTransitCount} ${inTransitCount === 1 ? 'patient' : 'patients'} dispatched and on the way to a receiving facility`
            : isHi
            ? `${inTransitCount} मरीज़ रवाना, प्राप्तकर्ता केंद्र की ओर मार्ग में`
            : `${inTransitCount} रुग्ण रवाना, स्वीकारणाऱ्या केंद्राकडे मार्गावर`,
        trackBtn: isEn ? 'View referrals' : isHi ? 'रेफरल देखें' : 'संदर्भ पहा',

        // IPHS Quality Indicators
        iphsTitle: isEn ? 'Indian Public Health Standards (IPHS) Quality Indicators' : isHi ? 'भारतीय सार्वजनिक स्वास्थ्य मानक (IPHS) गुणवत्ता सूचकांक' : 'भारतीय सार्वजनिक आरोग्य मानक (IPHS) गुणवत्ता निर्देशांक',
        iphsSub: isEn ? `Quality, continuity and accountability, measured ${sourceShort}` : isHi ? `गुणवत्ता, निरंतरता व जवाबदेही — ${sourceShort} मापी गई` : `गुणवत्ता, सातत्य व उत्तरदायित्व — ${sourceShort} मोजलेले`,
        quarterlyTarget: isEn ? 'Quarterly Target: 85%+' : isHi ? 'त्रैमासिक लक्ष्य: ८५%+' : 'त्रैमासिक उद्दिष्ट: ८५%+',

        ind1Title: isEn ? 'Referral Completion Rate' : isHi ? 'रेफरल पूर्णता दर' : 'रेफरल पूर्णता दर',
        
        ind2Title: isEn ? 'Avg. OPD Wait Time' : isHi ? 'औसत ओपीडी प्रतीक्षा समय' : 'सरासरी ओपीडी प्रतीक्षा वेळ',
        
        ind3Title: isEn ? 'IPHS Drug Stock Level' : isHi ? 'IPHS आवश्यक दवा स्टॉक स्तर' : 'IPHS अत्यावश्यक औषध साठा',

        ind4Title: isEn ? 'High-Risk ANC Adherence' : isHi ? 'उच्च जोखिम ANC गृह भेंट अनुपालन' : 'उच्च जोखीम माता ANC तपासणी',
    };

    return (
        <PortalShell
            trail={[
                { label: isEn ? 'Home' : 'मुख्य पृष्ठ', href: '/' },
                { label: isEn ? 'District Administration' : 'जिल्हा प्रशासन' },
                { label: isEn ? 'Command Centre' : 'कमांड केंद्र' },
            ]}
        >
            <div className="font-sans text-txt-primary">
                <MobileMenu />

                <div className="space-y-4">

                    {/* Top Header */}
                    <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                        <div>
                            <div className="flex items-center gap-2 mb-1">
                                <span className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">{txt.deptTag}</span>
                            </div>
                            <h1 className="text-2xl font-bold text-[#1F3A6E] tracking-tight">
                                {txt.title}
                            </h1>
                            <p className="text-xs text-txt-secondary mt-0.5">
                                {txt.subTitle}
                            </p>
                        </div>

                        <div className="flex items-center gap-3">
                            {/* Evaluation builds only: it adds made-up patients to this device. */}
                            {districtWide && !PRODUCTION && <DemoModeToggle />}
                            {/* Reflects the actual relay socket — see lib/socket.ts for why this must
                                never be hardcoded to "Online". */}
                            <div
                                className={`flex items-center gap-2 px-3 py-1.5 border rounded text-xs font-medium ${
                                    meshStatus === 'ONLINE'
                                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                        : meshStatus === 'STANDALONE'
                                        ? 'bg-amber-50 text-amber-900 border-amber-300'
                                        : 'bg-slate-100 text-slate-700 border-slate-300'
                                }`}
                            >
                                <svg className={`w-4 h-4 ${meshStatus === 'ONLINE' ? 'text-emerald-600' : meshStatus === 'STANDALONE' ? 'text-amber-600' : 'text-slate-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M8.111 16.404a5.5 5.5 0 017.778 0M12 20h.01m-7.08-7.071c3.904-3.905 10.236-3.905 14.141 0M1.394 9.393c5.857-5.857 15.355-5.857 21.213 0" />
                                </svg>
                                <span>
                                    {meshStatus === 'ONLINE' ? txt.meshOnline : meshStatus === 'STANDALONE' ? txt.meshStandalone : txt.meshConnecting}
                                </span>
                            </div>
                        </div>
                    </header>

                    {/* Referral Command — live facilities, referrals, beds, emergencies and escalations. */}
                    <section aria-label="Referral command" className="space-y-2">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h2 className="text-base font-bold text-[#1F3A6E]">
                                {districtWide ? 'Referral Command — district, live' : `Referral Command — ${session?.facilityName ?? ''} (read-only)`}
                            </h2>
                            {session && <span className="text-[11px] text-slate-600">{ROLE_LABELS[session.role]} · {session.name}</span>}
                        </div>
                        <ReferralCommand scopeFacilityId={districtWide ? undefined : session?.facilityId ?? undefined} />
                        <OfficialHealthContext />
                    </section>

                    {!districtWide && (
                        <p className="text-[12px] text-slate-600 bg-white border border-slate-300 px-3 py-2">
                            District-wide indicators, high-risk patient lists and facility scorecards are shown to the District Health Officer.
                        </p>
                    )}

                    {districtWide && (<>
                    {/* Row 1: Key Performance Metrics — Sober Government Administrative KPI Grid */}
                    {/* District indicators — a bordered register, not KPI tiles.
                        Large display numbers in a card grid read as a product dashboard;
                        a department portal states the same figures in a table. */}
                    <GovPanel
                        title={isEn ? 'District Health Indicators' : isHi ? 'जिला स्वास्थ्य संकेतक' : 'जिल्हा आरोग्य निर्देशांक'}
                        meta={txt.figuresMeta}
                        flush
                    >
                        {txt.figuresNotice && (
                            <p className="px-3 py-2 text-[12px] bg-amber-50 text-amber-900 border-b border-amber-200" role="status">{txt.figuresNotice}</p>
                        )}
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="bg-[#EDF1F7] text-[#1F3A6E]">
                                    <th scope="col" className="px-3 py-1.5 text-[11.5px] font-bold border-b border-[#B9C5D6]">
                                        {isEn ? 'Indicator' : isHi ? 'संकेतक' : 'निर्देशांक'}
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 text-[11.5px] font-bold border-b border-[#B9C5D6] w-28 text-right">
                                        {isEn ? 'Value' : isHi ? 'मान' : 'मूल्य'}
                                    </th>
                                    <th scope="col" className="px-3 py-1.5 text-[11.5px] font-bold border-b border-[#B9C5D6] w-80 hidden sm:table-cell">
                                        {isEn ? 'Remarks' : isHi ? 'टिप्पणी' : 'शेरा'}
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="text-[12.5px]">
                                {([
                                    [txt.patientsToday, fig.patients, txt.triageMix, null],
                                    [txt.pendingReferrals, pendingRefs, txt.inTransit, '/referrals'],
                                    [txt.queueLength, waitingQueue, txt.avgWait, '/queue'],
                                    [txt.highRiskAlerts, fig.highRiskPatients,
                                        `${redCount} ${isEn ? 'critical' : isHi ? 'गंभीर' : 'गंभीर'}`, '/followup'],
                                ] as Array<[string, number, string, string | null]>).map((row, i) => (
                                    <tr key={row[0]} className={`border-b border-[#E2E8F1] ${i % 2 === 1 ? 'bg-[#F6F8FB]' : 'bg-white'}`}>
                                        <td className="px-3 py-2 text-[#243449]">
                                            {row[3] ? (
                                                <Link href={row[3]} className="text-[#1F3A6E] hover:underline">{row[0]}</Link>
                                            ) : row[0]}
                                        </td>
                                        <td className="px-3 py-2 text-right font-bold text-[#1F3A6E] tabular-nums">{row[1]}</td>
                                        <td className="px-3 py-2 text-[11.5px] text-[#4A5A73] hidden sm:table-cell">{row[2]}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </GovPanel>

                    {/* Per facility, from the district service: where the district's figures come from. */}
                    {serviceAnswer && serviceAnswer.overview.facilities.length > 0 && (
                        <GovPanel
                            title={isEn ? 'Facility totals at the district service' : isHi ? 'ज़िला सेवा पर केंद्रवार आँकड़े' : 'जिल्हा सेवेवरील संस्थानिहाय आकडे'}
                            meta={txt.figuresMeta}
                            tone="plain"
                            flush
                        >
                            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={isEn ? 'Facility totals at the district service' : isHi ? 'ज़िला सेवा पर केंद्रवार आँकड़े' : 'जिल्हा सेवेवरील संस्थानिहाय आकडे'}>
                                <table className="gov-table">
                                    <thead>
                                        <tr>
                                            <th scope="col">{txt.colFacility}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Patients' : isHi ? 'मरीज़' : 'रुग्ण'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Red' : 'लाल'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'High-risk' : isHi ? 'उच्च जोखिम' : 'उच्च जोखीम'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Referred out / in' : isHi ? 'रेफर बाहर / अंदर' : 'संदर्भ बाहेर / आत'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Open, incoming' : isHi ? 'खुले, आने वाले' : 'खुले, येणारे'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Queue waiting' : isHi ? 'कतार में' : 'रांगेत'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Essential drugs' : isHi ? 'आवश्यक दवाएँ' : 'अत्यावश्यक औषधे'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Devices (quiet)' : isHi ? 'डिवाइस (शांत)' : 'उपकरणे (शांत)'}</th>
                                            <th scope="col" className="text-right">{isEn ? 'Not yet sent' : isHi ? 'अभी नहीं भेजे' : 'अद्याप न पाठवलेले'}</th>
                                            <th scope="col">{isEn ? 'Newest record' : isHi ? 'नवीनतम अभिलेख' : 'नवीनतम नोंद'}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {serviceAnswer.overview.facilities.map(row => (
                                            <tr key={row.facility_id}>
                                                <td className="font-semibold text-[#1F3A6E]">{facilities.find(f => f.id === row.facility_id)?.name ?? row.facility_id}</td>
                                                <td className="text-right tabular-nums">{row.patients}</td>
                                                <td className="text-right tabular-nums">{row.red}</td>
                                                <td className="text-right tabular-nums">{row.high_risk}</td>
                                                <td className="text-right tabular-nums">{row.referrals_out} / {row.referrals_in}</td>
                                                <td className="text-right tabular-nums">{row.open_referrals_in}</td>
                                                <td className="text-right tabular-nums">{row.queue_waiting}</td>
                                                <td className="text-right tabular-nums">{row.essential_medicines_pct === null ? '—' : `${row.essential_medicines_pct}%`}</td>
                                                <td className="text-right tabular-nums">{row.devices}{row.quiet_devices > 0 ? ` (${row.quiet_devices})` : ''}</td>
                                                <td className={`text-right tabular-nums ${row.unsent_records > 0 && row.quiet_devices > 0 ? 'font-bold text-red-800' : ''}`}>{row.unsent_records}</td>
                                                <td className="text-[11px]">{row.last_received_at ? dateTime(row.last_received_at) : '—'}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </GovPanel>
                    )}

                    {/* Which phones are holding records back, before one is lost. */}
                    <DevicesPanel />

                    {/* Row 2: Facility Hierarchy Tree (Left) & High-Risk Alerts (Right) */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                        {/* Facility Hierarchy Tree (7 cols) */}
                        <div className="lg:col-span-7 bg-white p-5 rounded border border-slate-300 shadow-sm flex flex-col">
                            <div className="flex justify-between items-center mb-4">
                                <div>
                                    <h2 className="text-base font-bold text-[#1F3A6E]">
                                        {txt.treeTitle}
                                    </h2>
                                    <p className="text-xs text-txt-muted">
                                        {txt.treeSub}
                                    </p>
                                </div>
                                <span className="text-xs font-bold bg-slate-100 text-slate-700 border border-slate-300 px-2.5 py-1 rounded text-xs font-semibold">
                                    {txt.nodesConnected}
                                </span>
                            </div>

                            <div className="flex-1 overflow-y-auto pr-1">
                                <FacilityTree facilities={facilities} currentFacilityId={session?.facilityId} language={language} />
                            </div>
                        </div>

                        {/* High-Risk Alerts & Action List (5 cols) */}
                        <div className="lg:col-span-5 bg-white p-5 rounded border border-slate-300 shadow-sm flex flex-col justify-between">
                            <div>
                                <div className="flex justify-between items-center mb-4">
                                    <h2 className="text-base font-bold text-[#1F3A6E]">
                                        {txt.actionListTitle}
                                    </h2>
                                    <span className="text-[11px] bg-red-50 text-red-800 border border-red-200 font-bold px-2 py-0.5 rounded">
                                        {txt.actionRequired}
                                    </span>
                                </div>

                                <div className="space-y-3">
                                    {highRiskPatients.map((p) => (
                                        <div
                                            key={p.id}
                                            className="p-3 bg-white border border-slate-200 rounded hover:border-slate-300 transition-colors space-y-1.5"
                                        >
                                            <div className="flex justify-between items-start">
                                                <div>
                                                    <span className="font-bold text-xs text-[#1F3A6E]">{p.name}</span>
                                                    <span className="text-[10px] text-txt-muted ml-2">({p.age}y / {p.gender}) • {p.village}</span>
                                                </div>
                                                <span className={`text-[9px] font-bold px-2 py-0.5 rounded border ${p.triageStatus === 'RED' ? 'bg-red-50 text-red-700 border-red-300' : 'bg-amber-50 text-amber-900 border-amber-300'}`}>
                                                    {p.triageStatus === 'RED' ? txt.priorityRed : txt.priorityYellow}
                                                </span>
                                            </div>

                                            {clinicalSummary(p) && (
                                                <p className="text-[11px] text-txt-secondary leading-snug line-clamp-2">
                                                    {clinicalSummary(p)}
                                                </p>
                                            )}

                                            <div className="flex items-center justify-between pt-1 border-t border-gray-100 text-[10px]">
                                                <span className="text-txt-muted">
                                                    BP: {p.vitals.bloodPressure?.systolic || 'N/A'}/{p.vitals.bloodPressure?.diastolic || 'N/A'} • SpO2: {p.vitals.spo2}%
                                                </span>
                                                <Link
                                                    href={`/record?id=${encodeURIComponent(p.id)}`}
                                                    className="font-bold text-[#1F3A6E] hover:underline flex items-center gap-1"
                                                >
                                                    <span>{txt.openRecord}</span>
                                                </Link>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {/* Emergency Action Banner */}
                            <div className="mt-4 p-3 bg-slate-50 border border-slate-300 rounded flex items-center justify-between text-xs">
                                <div>
                                    <span className="font-bold text-slate-900 block">{txt.dispatchTitle}</span>
                                    <span className="text-slate-600 text-[11px]">{txt.dispatchSub}</span>
                                </div>
                                <Link
                                    href="/referrals"
                                    className="px-3 py-1.5 bg-[#DC2626] hover:bg-[#B91C1C] text-white font-bold rounded text-xs border border-red-800 shadow-none transition-colors"
                                >
                                    {txt.trackBtn}
                                </Link>
                            </div>
                        </div>
                    </div>

                    {/* Row 3: Quality of Public Healthcare Indicators (IPHS Benchmark) */}
                    <div className="bg-white p-5 rounded border border-slate-300 shadow-sm">
                        <div className="flex justify-between items-center mb-4">
                            <div>
                                <h2 className="text-base font-bold text-[#1F3A6E]">
                                    {txt.iphsTitle}
                                </h2>
                                <p className="text-xs text-txt-muted">
                                    {txt.iphsSub}
                                </p>
                            </div>
                            <span className="text-xs text-txt-muted font-bold">{txt.quarterlyTarget}</span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                            {/* Referral Completion Rate */}
                            <div className="space-y-2">
                                <div className="flex justify-between text-xs font-bold">
                                    <span className="text-[#1F3A6E]">{txt.ind1Title}</span>
                                    <span className="text-amber-700">{decidedCount === 0 ? txt.awaitingData : `${referralCompletionRate}%`}</span>
                                </div>
                                <div className="w-full bg-slate-200 h-2 rounded overflow-hidden">
                                    <div className="bg-[#B45309] h-full rounded" style={{ width: `${referralCompletionRate}%` }} />
                                </div>
                                <span className="text-[10px] text-txt-muted">
                                    {completedRefs} of {decidedCount} decided referrals reached the receiving facility ({pendingRefs} still open)
                                </span>
                            </div>

                            {/* Average Wait Time */}
                            <div className="space-y-2">
                                <div className="flex justify-between text-xs font-bold">
                                    <span className="text-[#1F3A6E]">{txt.ind2Title}</span>
                                    <span className="text-emerald-700">
                                        {!waitMeasured ? txt.awaitingData : `${avgWaitMinutes} mins (${waitTimeScore}%)`}
                                    </span>
                                </div>
                                <div className="w-full bg-slate-200 h-2 rounded overflow-hidden">
                                    <div className="bg-[#15803D] h-full rounded" style={{ width: `${waitTimeScore}%` }} />
                                </div>
                                <span className="text-[10px] text-txt-muted">
                                    {!waitMeasured
                                        ? txt.noCompletedConsults
                                        : `${fig.queue.consulted} consultations vs 30-min IPHS norm`}
                                </span>
                            </div>

                            {/* Essential Medicine Availability */}
                            <div className="space-y-2">
                                <div className="flex justify-between text-xs font-bold">
                                    <span className="text-[#1F3A6E]">{txt.ind3Title}</span>
                                    <span className="text-[#1F3A6E]">{fig.medicines.essentialLines === 0 ? txt.awaitingData : `${medicineAvailability}%`}</span>
                                </div>
                                <div className="w-full bg-slate-200 h-2 rounded overflow-hidden">
                                    <div className="bg-[#1F3A6E] h-full rounded" style={{ width: `${medicineAvailability}%` }} />
                                </div>
                                <span className="text-[10px] text-txt-muted">
                                    {fig.medicines.adequate} of {fig.medicines.essentialLines} IPHS drugs adequate
                                </span>
                            </div>

                            {/* Maternal ANC Follow-up Rate */}
                            <div className="space-y-2">
                                <div className="flex justify-between text-xs font-bold">
                                    <span className="text-[#1F3A6E]">{txt.ind4Title}</span>
                                    <span className="text-[#1F3A6E]">{fig.maternal.flagged === 0 ? txt.awaitingData : `${maternalFollowUpRate}%`}</span>
                                </div>
                                <div className="w-full bg-slate-200 h-2 rounded overflow-hidden">
                                    <div className="bg-[#1F3A6E] h-full rounded" style={{ width: `${maternalFollowUpRate}%` }} />
                                </div>
                                <span className="text-[10px] text-txt-muted">
                                    {fig.maternal.onSchedule} of {fig.maternal.flagged} ANC recalls on schedule
                                </span>
                            </div>
                        </div>
                    </div>

                    {/* Row 4: Danger-Sign Cascade & Travel Burden Avoided */}
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

                        {/* Mortality-prevention cascade telemetry */}
                        <div className="bg-white rounded border border-slate-300 shadow-sm">
                            <div className="gov-card-header flex items-center justify-between">
                                <span>{txt.cascadeTitle}</span>
                                {dangerSigns.awaitingEscalation > 0 && (
                                    <span className="badge-red">{txt.actionRequired}</span>
                                )}
                            </div>
                            <div className="p-4 space-y-3">
                                <p className="text-[11px] text-txt-muted leading-relaxed">
                                    {txt.cascadeSub}
                                </p>

                                <div className="grid grid-cols-3 gap-3 text-center">
                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                                        <span className="text-[10px] font-bold text-slate-600 uppercase block">{txt.detected}</span>
                                        <strong className="text-2xl font-black text-[#1F3A6E]">{dangerSigns.detected}</strong>
                                    </div>
                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                                        <span className="text-[10px] font-bold text-slate-600 uppercase block">{txt.escalated}</span>
                                        <strong className="text-2xl font-black text-[#B45309]">{dangerSigns.escalated}</strong>
                                    </div>
                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                                        <span className="text-[10px] font-bold text-slate-600 uppercase block">{txt.reachedCare}</span>
                                        <strong className="text-2xl font-black text-[#15803D]">{dangerSigns.reachedDefinitiveCare}</strong>
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <div className="flex justify-between text-xs font-bold">
                                        <span className="text-[#1F3A6E]">{txt.escalationRate}</span>
                                        <span className="text-[#1F3A6E]">{dangerSigns.detected === 0 ? txt.awaitingData : `${dangerSigns.escalationRate}%`}</span>
                                    </div>
                                    <div className="w-full bg-slate-200 h-2 rounded overflow-hidden">
                                        <div className="bg-[#1F3A6E] h-full rounded" style={{ width: `${dangerSigns.escalationRate}%` }} />
                                    </div>
                                </div>

                                {/* The gap a DHO can still close today, stated plainly rather
                                    than absorbed into an aggregate success percentage. */}
                                <div className={`p-2.5 rounded border text-[11px] ${
                                    dangerSigns.awaitingEscalation > 0
                                        ? 'bg-gov-red-bg border-red-300 text-red-900'
                                        : 'bg-gov-success-bg border-emerald-300 text-emerald-900'
                                }`}>
                                    <strong>
                                        {dangerSigns.awaitingEscalation > 0
                                            ? `${dangerSigns.awaitingEscalation} ${txt.awaitingEscalation}`
                                            : txt.noBacklog}
                                    </strong>
                                    {dangerSigns.inTransit > 0 && (
                                        <span className="block mt-0.5">
                                            {dangerSigns.inTransit} {txt.stillInTransit}
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Travel burden avoided */}
                        <div className="bg-white rounded border border-slate-300 shadow-sm">
                            <div className="gov-card-header flex items-center justify-between">
                                <span>{txt.travelTitle}</span>
                                <span className="text-[10px] font-normal normal-case text-slate-600">{txt.onThisDevice}</span>
                            </div>
                            <div className="p-4 space-y-3">
                                <p className="text-[11px] text-txt-muted leading-relaxed">
                                    {txt.travelSub}
                                </p>

                                <div className="grid grid-cols-3 gap-3 text-center">
                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                                        <span className="text-[10px] font-bold text-slate-600 uppercase block">{txt.episodes}</span>
                                        <strong className="text-2xl font-black text-[#1F3A6E]">{travel.episodesResolvedLocally}</strong>
                                    </div>
                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                                        <span className="text-[10px] font-bold text-slate-600 uppercase block">{txt.kmAvoided}</span>
                                        <strong className="text-2xl font-black text-[#15803D]">{Math.round(travel.kilometresAvoided)}</strong>
                                    </div>
                                    <div className="p-3 bg-slate-50 border border-slate-200 rounded">
                                        <span className="text-[10px] font-bold text-slate-600 uppercase block">{txt.hoursAvoided}</span>
                                        <strong className="text-2xl font-black text-[#15803D]">{travel.hoursAvoided.toFixed(1)}</strong>
                                    </div>
                                </div>

                                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] text-txt-secondary">
                                    {travel.episodesResolvedLocally > 0
                                        ? `${txt.avgPerEpisode} ${travel.averageHoursPerEpisode.toFixed(1)} ${txt.hoursRoundTrip}`
                                        : txt.noLocalEpisodes}
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Row 5: Per-Facility IPHS Scorecards */}
                    <div className="bg-white rounded border border-slate-300 shadow-sm">
                        <div className="gov-card-header flex items-center justify-between">
                            <span>{txt.scorecardTitle}</span>
                            <span className="text-[10px] font-normal normal-case text-slate-600">{txt.scorecardSub}</span>
                        </div>

                        {/* Focusable, so a keyboard user can scroll the wide table too. */}
                        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={txt.scorecardTitle}>
                            <table className="gov-table">
                                <thead>
                                    <tr>
                                        <th>{txt.colFacility}</th>
                                        <th>{txt.colTier}</th>
                                        <th>{txt.colScore}</th>
                                        {scorecards[0]?.components.map(c => (
                                            <th key={c.label} className="hidden lg:table-cell">{c.label}</th>
                                        ))}
                                        <th>{txt.colGaps}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {scorecards.map(s => (
                                        <tr key={s.facilityId}>
                                            <td className="font-semibold text-[#1F3A6E]">{s.facilityName}</td>
                                            <td className="font-mono">{s.type}</td>
                                            <td>
                                                <span className={
                                                    s.grade === 'A' ? 'badge-green'
                                                        : s.grade === 'B' ? 'badge-blue'
                                                        : s.grade === 'C' ? 'badge-amber'
                                                        : 'badge-red'
                                                }>
                                                    {s.grade} · {s.score}
                                                </span>
                                            </td>
                                            {s.components.map(c => (
                                                <td key={c.label} className="hidden lg:table-cell">
                                                    <span className={
                                                        c.score >= 85 ? 'text-emerald-800 font-bold'
                                                            : c.score >= 55 ? 'text-amber-800 font-bold'
                                                            : 'text-red-800 font-bold'
                                                    }>
                                                        {c.score}
                                                    </span>
                                                    <span className="block text-[10px] text-slate-600">{c.detail}</span>
                                                </td>
                                            ))}
                                            <td className="text-[11px]">
                                                {s.gaps.length === 0
                                                    ? <span className="text-emerald-800 font-semibold">{txt.meetsNorms}</span>
                                                    : <span className="text-red-800">{s.gaps[0]}</span>}
                                                {s.gaps.length > 1 && (
                                                    <span className="block text-[10px] text-slate-600">
                                                        +{s.gaps.length - 1} {txt.moreGaps}
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                    </>)}

                </div>
            </div>
        </PortalShell>
    );
}
