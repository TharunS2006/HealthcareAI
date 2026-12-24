/**
 * NalamMesh Assistant — grounded knowledge base (Layer 1).
 *
 * The chat assistant must never invent a fact — a wrong "which facility has a
 * blood bank" answer sends a RED referral to the wrong place. So this module
 * builds every answerable fact directly from the same data modules the rest of
 * the app renders from (lib/data/facilities.ts, lib/data/patientServices.ts),
 * rather than hand-written prose that can drift from the seed data.
 *
 * The one exception is CLINICAL_THRESHOLDS below: those numbers are a literal
 * copy of the boundaries enforced in assessClinically() (lib/triage/model.ts),
 * because that function does not export them. A copy can drift, so
 * scripts/verify-chat-thresholds.ts asserts these against classifyTriage()
 * directly — run it after touching either file.
 */

import { getFacilities } from '@/lib/facilities/directory';
import { getEntitlements, TIER_SERVICE_SCHEDULE, nextOccurrence, type Entitlement } from '@/lib/data/patientServices';
import { fullName } from '@/lib/data/levels';
import { isStaffRole } from '@/lib/auth/permissions';
import { navFor } from '@/lib/nav';
import type { FacilityType } from '@/types/facility';
import type { Language } from '@/stores/languageStore';

/**
 * Mirrors assessClinically() in lib/triage/model.ts exactly. Keep in sync —
 * verified by scripts/verify-chat-thresholds.ts.
 */
export const CLINICAL_THRESHOLDS = {
    spo2: { criticalBelow: 90, cautionBelow: 95 },
    heartRate: { criticalAbove: 130, criticalBelow: 48, cautionAbove: 105 },
    systolic: { criticalBelowOrEqual: 85, criticalAboveOrEqual: 160, cautionAboveOrEqual: 140 },
    diastolic: { criticalAboveOrEqual: 100, cautionAboveOrEqual: 90 },
    respiratoryRate: { criticalAboveOrEqual: 36, criticalBelowOrEqual: 8, cautionAboveOrEqual: 27 },
    temperature: { cautionAboveOrEqual: 102.5 },
    glucose: { criticalBelowOrEqual: 55, criticalAboveOrEqual: 280, cautionAboveOrEqual: 180 },
} as const;

export const REFERRAL_PATHWAY: FacilityType[] = ['SC', 'PHC', 'CHC', 'SDH', 'DH'];

interface Localized {
    en: string;
    hi: string;
    mr: string;
}

export interface FacilitySummary {
    id: string;
    name: string;
    /** "Primary Health Centre, Dhandarphal", in each language. */
    title: Localized;
    tier: FacilityType;
    services: string[];
    equipment: string[];
    operatingHours: string;
    ambulanceAvailable: number;
    bedsTotal: number;
    bedsOccupied: number;
    contact: string;
}

/** Every facility on this device's list, reduced to what the assistant is allowed to state. */
export function listFacilities(): FacilitySummary[] {
    return getFacilities().map((f) => ({
        id: f.id,
        name: f.name,
        title: { en: fullName(f, 'en'), hi: fullName(f, 'hi'), mr: fullName(f, 'mr') },
        tier: f.type,
        services: f.services,
        equipment: f.equipment,
        operatingHours: f.operatingHours,
        ambulanceAvailable: f.ambulanceAvailable,
        bedsTotal: f.beds.total,
        bedsOccupied: f.beds.occupied,
        contact: f.contact,
    }));
}

/** Facilities offering a service whose name contains `query` (case-insensitive). */
export function findFacilitiesByService(query: string): FacilitySummary[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return listFacilities().filter((f) =>
        f.services.some((s) => s.toLowerCase().includes(needle)) ||
        f.equipment.some((e) => e.toLowerCase().includes(needle))
    );
}

/** Where a red, yellow or green case goes, in a sentence. Mirrors getRecommendedFacility(). */
export function referralGuidance(priority: 'RED' | 'YELLOW' | 'GREEN'): { tier: FacilityType; action: Localized } {
    if (priority === 'RED') {
        return {
            tier: 'DH',
            action: {
                en: 'Red case: refer immediately to the nearest hospital with 24-hour emergency services (Sub-District Hospital or District Hospital). Call 108.',
                hi: 'लाल केस: 24 घंटे आपातकालीन सेवा वाले निकटतम अस्पताल (उप-जिला या जिला अस्पताल) को तुरंत रेफर करें। 108 पर कॉल करें।',
                mr: 'लाल रुग्ण: 24 तास आपत्कालीन सेवा असलेल्या सर्वात जवळच्या रुग्णालयाकडे (उपजिल्हा किंवा जिल्हा रुग्णालय) तत्काळ संदर्भित करा. 108 वर कॉल करा.',
            },
        };
    }
    if (priority === 'YELLOW') {
        return {
            tier: 'CHC',
            action: {
                en: 'Yellow case: refer to a CHC or a higher facility within 48 hours, for consultation with a Medical Officer and tests.',
                hi: 'पीला केस: चिकित्सा अधिकारी के परामर्श और जाँच के लिए 48 घंटे के भीतर CHC या उससे बड़े केंद्र को रेफर करें।',
                mr: 'पिवळा रुग्ण: वैद्यकीय अधिकाऱ्यांचा सल्ला व तपासण्यांसाठी 48 तासांच्या आत CHC किंवा त्यापेक्षा मोठ्या संस्थेकडे संदर्भित करा.',
            },
        };
    }
    return {
        tier: 'PHC',
        action: {
            en: 'Green case: routine OPD at the PHC. Urgent referral not required.',
            hi: 'हरा केस: PHC की सामान्य ओपीडी। तुरंत रेफर करना आवश्यक नहीं।',
            mr: 'हिरवा रुग्ण: PHC ची नेहमीची ओपीडी. तातडीने संदर्भित करणे आवश्यक नाही.',
        },
    };
}

export interface EntitlementSummary {
    tier: FacilityType;
    lines: Entitlement[];
}

export function entitlementsAt(tier: FacilityType): EntitlementSummary {
    return { tier, lines: getEntitlements(tier).lines };
}

export interface ScheduleSummary {
    tier: FacilityType;
    entries: { label: Localized; time: string; next: Date }[];
}

/** The clinic days at a level of care, each with the date it next falls on. */
export function scheduleAt(tier: FacilityType): ScheduleSummary {
    const entries = TIER_SERVICE_SCHEDULE[tier].map((entry) => ({
        label: entry.label,
        time: entry.time,
        next: nextOccurrence(entry.weekday),
    }));
    return { tier, entries };
}

/** What people call a screen besides its name in the menu. */
const ALSO_CALLED: Record<string, string> = {
    '/my-dashboard': 'today',
    '/opd': 'register registering patient triage vitals',
    '/queue': 'token tokens waiting',
    '/appointments': 'booking bookings',
    '/followup': 'recall followup',
    '/teleconsult': 'specialist esanjeevani',
    '/incoming': 'arriving ambulance',
    '/facility-resources': 'ventilators oxygen staff',
    '/medicine': 'medicines dispense dispensing',
    '/diagnostics': 'test tests result results sample diagnostics',
    '/dashboard': 'district dashboard',
    '/facilities': 'directory facility',
    '/services-info': 'scheme schemes',
};

export interface RouteEntry {
    path: string;
    label: Localized;
    /** Lower-case English words that may stand for this screen in a question. */
    words: string[];
}

/** The screens a role can open: the same list, under the same names, as the menu. */
export function routesForRole(role: string | null): RouteEntry[] {
    return navFor(isStaffRole(role) ? role : null)
        .flatMap(group => group.items)
        .map(({ href, label }) => ({
            path: href,
            label,
            words: `${label.en} ${ALSO_CALLED[href] ?? ''}`.toLowerCase().split(/[^a-z0-9]+/).filter(word => word.length > 3),
        }));
}

/** The text in the reader's language, or in English where there is none. */
export function localize(text: Localized, language: Language): string {
    return text[language] ?? text.en;
}
