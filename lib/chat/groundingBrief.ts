/**
 * NalamMesh Assistant — grounding brief for Layer 2 (cloud LLM).
 *
 * The FastAPI reporting service has no copy of facility/scheme/threshold data —
 * duplicating it in Python would create a second place for it to drift. Instead
 * the client renders this compact text brief from the same TypeScript data
 * modules the rest of the app uses, and sends it with every cloud chat request;
 * the backend's system prompt instructs the model never to contradict it.
 *
 * ABOUT_THIS_SYSTEM rides along for a different reason. Most questions the
 * assistant cannot answer offline are not clinical at all — they are someone
 * asking what this thing is: an evaluator, a visiting officer, a worker on
 * their first day. Without these facts the model would either refuse or invent
 * an architecture, and an invented answer about a medical system is worse than
 * no answer. With them it can describe the platform accurately, including the
 * parts it deliberately does not do.
 */

import type { Language } from '@/stores/languageStore';
import type { FacilityType } from '@/types/facility';
import { CLINICAL_THRESHOLDS, listFacilities, REFERRAL_PATHWAY, entitlementsAt, localize } from './knowledgeBase';
import { authorityAttribution } from '@/lib/config/deployment';

/**
 * What NalamMesh is, in the model's own working memory.
 *
 * Kept as prose rather than assembled from the data modules on purpose: this
 * describes design decisions and their reasons, which live in no data file.
 * Every line here must stay true of the running app — it is quoted to people
 * evaluating the system, so a stale claim is a false claim.
 */
export const ABOUT_THIS_SYSTEM = `NalamMesh is an offline-first digital public healthcare platform for rural and underserved areas, built for Smart India Hackathon 2026, Problem Statement 26133 ("Accessibility and quality of public healthcare services, particularly in rural and underserved areas"). This instance is configured for the ${authorityAttribution('en')} (config/district.json). Interface languages: English, Hindi, Marathi.

THE PROBLEM IT ADDRESSES: rural facilities lose connectivity for hours or days; a paper referral arrives with the patient rather than ahead of them, so the receiving hospital starts preparing only once the patient is at the door; and nobody at district level can see across facilities to know where the load is.

ARCHITECTURE, in three tiers. Each works without the one above it:
1. DEVICE (the clinical source of truth): Next.js 15 App Router as a static export, React 19, TypeScript, all patient/queue/referral/inventory data in the browser's IndexedDB. Runs with no network at all. Packaged for Android with Capacitor. A signed-in session locks after a period of inactivity and asks for the PIN again.
2. MESH RELAY (optional): a Socket.io server that forwards referrals between facilities on a shared LAN, or a hosted HTTPS relay that devices poll, for the continuum of care Sub-Centre → PHC → CHC → District Hospital. It also checks staff PINs and issues the signed session tokens that the relay and the district service require, with role-based access on every request. The app shows ONLINE or STANDALONE honestly and works either way.
3. DISTRICT CLOUD (optional): a FastAPI + SQLModel service (SQLite locally, Postgres on a host) that holds the pre-arrival record sync described below, readable only with a staff session token and the right role. It also has endpoints for de-identified district analytics, which the app does not feed yet.

TRIAGE: fixed IPHS danger-sign rules decide RED, YELLOW or GREEN from the readings, the danger signs ticked on the form and those reported in the complaint. They run on the device with no network, give the same result for the same readings, and name the finding behind each result. There is no artificial intelligence in triage. The limits have not yet been reviewed by clinicians or tried on real patients.

PRE-ARRIVAL RECORD SYNC (the answer to "prepare before the patient arrives"): when a case is referred, including an emergency referral from /emergency, the device queues the full patient record in an outbox. If there is no connectivity the case still moves, and the record waits. The moment connectivity returns the record uploads to the district cloud, and the receiving facility's pre-arrival board at /incoming shows it: patient, age, sex, vitals, gestational status, and the triage engine's risk flags, with the referral's priority and origin facility. The receiving team can ready equipment, blood, or a theatre before the ambulance arrives. Nothing about this blocks care: if the cloud is unreachable, the referral and the 108 / 102 phone call go ahead exactly as they would have, and the record uploads later.

THIS ASSISTANT: two layers. Layer 1 runs entirely offline in the browser and composes answers out of the app's own data: triage thresholds, referral routing, which facility has which service or equipment, scheme entitlements, clinic days, and where a screen is. It cannot hallucinate because it only reports what is in the app. Layer 2 (this one) is a cloud language model, on the department's own server or a third-party service, used only when Layer 1 finds no confident match and the device is online, and it is given the brief above as ground truth. Phone, Aadhaar and ABHA numbers are removed from a question before it leaves the device, and again on the server.

MAIN SCREENS: /opd (registration and rule-based triage), /dashboard (district command: facility census, KPIs, high-risk list), /referrals (referral board: each referral's status from sent to discharged, with the 108/102 transport and vehicle number the sender records; the app does not dispatch or track ambulances, and 108 and 102 are called by phone), /incoming (receiving facility's pre-arrival board), /emergency (call 108 or 102 and raise the emergency referral; the app never dispatches a vehicle itself), /queue (live OPD token queue with a TV waiting-room mode), /teleconsult (low-bandwidth specialist consult), /medicine (essential medicine stock), /facilities (four-tier directory), /followup (high-risk ANC, SAM and NCD recall), /record, /appointments, /diagnostics (lab tests), /services, /audit, and the citizen-facing GIGW pages (/accessibility, /privacy, /terms, /rti, /copyright, /feedback).

WHAT IT DELIBERATELY DOES NOT DO: it does not diagnose, and it never recommends a medicine dose. The pre-arrival sync carries the identified record on purpose, because a receiving clinician needs it, and only signed-in staff whose role and posting allow it can read it there. The cloud is a courier, never a dependency: with every server switched off, triage, registration, referral, recording a dispatch and the offline assistant all still work.`

export function buildGroundingBrief(language: Language): string {
    const t = CLINICAL_THRESHOLDS;
    const facilities = listFacilities()
        .map((f) => `- ${f.name} (${f.tier}): services [${f.services.join(', ')}]; equipment [${f.equipment.join(', ')}]; ${f.ambulanceAvailable} ambulances; ${f.bedsOccupied}/${f.bedsTotal} beds occupied; hours ${f.operatingHours}.`)
        .join('\n');

    const entitlementLines = (['PHC', 'CHC', 'DH'] as FacilityType[])
        .map((tier) => `${tier}: ${entitlementsAt(tier).lines.map(line => `${localize(line.what, language)}: ${localize(line, language)}`).join(' ')}`)
        .join('\n');

    return [
        'REFERRAL PATHWAY: ' + REFERRAL_PATHWAY.join(' → '),
        '',
        'FACILITIES:',
        facilities,
        '',
        'TRIAGE THRESHOLDS (the exact values the app\'s triage rules use; never give different ones):',
        `RED: SpO2<${t.spo2.criticalBelow}%, HR>${t.heartRate.criticalAbove} or <${t.heartRate.criticalBelow}, systolic<=${t.systolic.criticalBelowOrEqual} or >=${t.systolic.criticalAboveOrEqual}, diastolic>=${t.diastolic.criticalAboveOrEqual}, RR>=${t.respiratoryRate.criticalAboveOrEqual} or <=${t.respiratoryRate.criticalBelowOrEqual}, glucose<=${t.glucose.criticalBelowOrEqual} or >=${t.glucose.criticalAboveOrEqual}.`,
        `YELLOW: SpO2<${t.spo2.cautionBelow}%, HR>${t.heartRate.cautionAbove}, systolic>=${t.systolic.cautionAboveOrEqual} or diastolic>=${t.diastolic.cautionAboveOrEqual}, RR>=${t.respiratoryRate.cautionAboveOrEqual}, temp>=${t.temperature.cautionAboveOrEqual}F, glucose>=${t.glucose.cautionAboveOrEqual}.`,
        '',
        'ENTITLEMENTS BY TIER:',
        entitlementLines,
        '',
        'ABOUT THIS SYSTEM (use this to answer questions about NalamMesh itself):',
        ABOUT_THIS_SYSTEM,
    ].join('\n');
}
