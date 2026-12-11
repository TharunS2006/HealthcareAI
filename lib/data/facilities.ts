/**
 * Public Healthcare Infrastructure & Seed Datasets
 * Facilities come from config/district.json. The seed patients, queue, stock and
 * teleconsult below are evaluation-only demonstration data set in Sangamner
 * taluka, Ahilyanagar (the demonstration district)
 * Facility Tier Hierarchy: Sub-Centre (SC) -> PHC -> CHC -> Sub-District Hospital (SDH) -> District Hospital (DH)
 */

import { Facility, FacilityType, MedicineStockItem, DiagnosticOrder, QueueEntry, TeleconsultSession } from '@/types/facility';
import { Patient } from '@/types/patient';
import { PRODUCTION } from '@/lib/config/mode';
import districtConfig from '@/config/district.json';

/**
 * The district's facilities — read from config/district.json, the one file a
 * deployment edits to serve another district (docs/DEPLOYING_A_DISTRICT.md).
 * `npm run verify:district-config` checks the file before a build.
 *
 * Screens read the device's list through lib/facilities/directory.ts, never
 * this constant: this is the first-run seed and the fallback before the
 * device's own list has loaded.
 */
export const FACILITY_NETWORK: Facility[] = districtConfig.facilities as Facility[];

/**
 * The facilities the evaluation demo is set in, and the tier each must have.
 * The seeded patients, referrals, accounts, queue, stock and bed reports are
 * written by hand for these. Another district's list will not have them, and
 * then gets no demo records rather than a build that throws on import.
 */
export const DEMO_FACILITY_TYPES: Readonly<Record<string, FacilityType>> = {
    'dh-district': 'DH',
    'sdh-aheri': 'SDH',
    'chc-etapalli': 'CHC',
    'phc-bhamragad': 'PHC',
    'phc-perimili': 'PHC',
    'sc-kothi': 'SC',
    'sc-govindpur': 'SC',
};

/**
 * Why `facilities` cannot carry the evaluation demo records, or null when it
 * can. Every caller of seedPatients() / seedReferrals() checks this first.
 */
export function demoSeedProblem(facilities: readonly Pick<Facility, 'id' | 'type'>[] = FACILITY_NETWORK): string | null {
    const missing = Object.entries(DEMO_FACILITY_TYPES)
        .filter(([id, type]) => facilities.find(f => f.id === id)?.type !== type)
        .map(([id, type]) => `${id} (${type})`);
    if (missing.length === 0) return null;
    return `the facility list has no ${missing.join(', ')}; the demonstration records are written for those facilities`;
}

/** The first facility of a tier in `facilities`, else the first at all: a default where no session names one. */
export function firstFacilityId(type: FacilityType, facilities: readonly Facility[] = FACILITY_NETWORK): string {
    return facilities.find(f => f.type === type)?.id ?? facilities[0]?.id ?? '';
}

let seededPatients: Patient[] | null = null;

/**
 * The evaluation demo's patients, built on the first call and the same array
 * after it (so a stored copy compares equal to the seed). Throws when a patient
 * names a facility this build does not list: check demoSeedProblem() first. A
 * production build never calls this.
 */
export function seedPatients(): Patient[] {
    seededPatients ??= buildSeedPatients();
    return seededPatients;
}

/** Seeded patients' record pages to prerender: none in a production build, or where the demo does not fit. */
export function demoPatientRouteIds(): string[] {
    if (PRODUCTION || demoSeedProblem()) return [];
    return seedPatients().map(p => p.id);
}

/**
 * Realistic initial patients dataset representing primary rural challenges */
function buildSeedPatients(): Patient[] {
    return [
        {
            id: 'p-gad-1001',
            registeredAtFacilityId: 'sc-kothi',
            abhaId: 'ABHA-9128-4421-8890',
            aadhaarLast4: '4821',
            name: 'Sunita M. Devi',
            age: 26,
            gender: 'F',
            phone: '+91-98765-43210',
            village: 'Pemgiri',
            tehsil: 'Sangamner',
            district: 'Ahilyanagar',
            languagePreference: 'mr',
            vitals: {
                spo2: 94,
                heartRate: 104,
                bloodPressure: { systolic: 160, diastolic: 102 },
                temperature: 99.2,
                respiratoryRate: 22,
                bloodGlucose: 110,
                weight: 54,
                consciousness: 'ALERT',
                isPregnant: true,
                gestationalWeeks: 32,
                injuryType: 'High-risk Antenatal: Severe gestational hypertension with severe frontal headache and visual blurring',
            },
            triageStatus: 'RED',
            triagePriority: 'EMERGENCY',
            transportStatus: 'IN_TRANSIT',
            gps: { lat: 19.5100, lng: 74.2700 },
            isSynced: true,
            timestamp: new Date(Date.now() - 45 * 60000).toISOString(),
            chw_id: 'ASHA-PEM-01',
            chw_name: 'Lakshmi Kale (ASHA)',
            notes: 'Advised immediate transfer to CHC Sakur for parenteral antihypertensives and fetal monitoring. 102 ambulance dispatched.',
            highRiskFlags: [
                {
                    type: 'MATERNAL',
                    severity: 'HIGH',
                    identifiedDate: new Date(Date.now() - 3 * 86400000).toISOString(),
                    nextFollowUpDate: new Date(Date.now() + 2 * 86400000).toISOString(),
                    notes: 'Preeclampsia risk: Systolic BP > 150 consistently on 2 readings',
                    overdueDays: 0,
                },
                {
                    type: 'NCD_HYPERTENSION',
                    severity: 'HIGH',
                    identifiedDate: new Date(Date.now() - 30 * 86400000).toISOString(),
                    nextFollowUpDate: new Date(Date.now() + 2 * 86400000).toISOString(),
                    notes: 'Pregnancy-induced hypertension',
                }
            ],
            visits: [
                {
                    visitId: 'v-101',
                    patientId: 'p-gad-1001',
                    facilityId: 'sc-kothi',
                    facilityName: 'Sub-Centre Pemgiri',
                    facilityType: 'SC',
                    date: new Date(Date.now() - 14 * 86400000).toISOString(),
                    chiefComplaint: 'Routine 3rd ANC checkup',
                    vitals: {
                        spo2: 98,
                        heartRate: 82,
                        bloodPressure: { systolic: 138, diastolic: 88 },
                        temperature: 98.4,
                        injuryType: 'Mild swelling over feet',
                    },
                    triageStatus: 'YELLOW',
                    diagnosis: 'ANC 30 weeks with mild pedal edema',
                    prescription: [
                        { id: 'rx-1', medicine: 'Iron & Folic Acid (IFA)', dosage: '100mg elemental iron', frequency: '1-0-0', duration: '30 days', dispensed: true },
                        { id: 'rx-2', medicine: 'Calcium Carbonate', dosage: '500mg', frequency: '0-1-0', duration: '30 days', dispensed: true }
                    ],
                    attendingStaff: 'Sunita Gunjal (CHO)',
                }
            ]
        },
        {
            id: 'p-gad-1002',
            registeredAtFacilityId: 'sc-govindpur',
            abhaId: 'ABHA-7741-2309-1123',
            aadhaarLast4: '1904',
            name: 'Ramesh Pandu Patil',
            age: 54,
            gender: 'M',
            phone: '+91-94218-77112',
            village: 'Sawargaon Ghule',
            tehsil: 'Sangamner',
            district: 'Ahilyanagar',
            languagePreference: 'mr',
            vitals: {
                spo2: 97,
                heartRate: 88,
                bloodPressure: { systolic: 154, diastolic: 96 },
                temperature: 98.6,
                respiratoryRate: 18,
                bloodGlucose: 284,
                weight: 68,
                consciousness: 'ALERT',
                injuryType: 'Uncontrolled Type-2 Diabetes with non-healing ulcer on right plantar foot (grade 2) for 3 weeks',
            },
            triageStatus: 'YELLOW',
            triagePriority: 'URGENT',
            transportStatus: 'PENDING',
            gps: { lat: 19.4800, lng: 74.2300 },
            isSynced: true,
            timestamp: new Date(Date.now() - 90 * 60000).toISOString(),
            chw_id: 'ASHA-SAW-02',
            chw_name: 'Kavita Wakchaure (ANM)',
            highRiskFlags: [
                {
                    type: 'NCD_DIABETES',
                    severity: 'HIGH',
                    identifiedDate: new Date(Date.now() - 90 * 86400000).toISOString(),
                    nextFollowUpDate: new Date(Date.now() - 5 * 86400000).toISOString(),
                    notes: 'Random blood sugar > 280 mg/dL, diabetic foot ulcer',
                    overdueDays: 5,
                }
            ],
        },
        {
            id: 'p-gad-1003',
            registeredAtFacilityId: 'phc-perimili',
            abhaId: 'ABHA-3319-8802-9914',
            name: 'Baby Aarav (s/o Meena)',
            age: 1.5,
            gender: 'M',
            village: 'Jawale Baleshwar',
            tehsil: 'Sangamner',
            district: 'Ahilyanagar',
            languagePreference: 'mr',
            vitals: {
                spo2: 91,
                heartRate: 138,
                bloodPressure: { systolic: 85, diastolic: 55 },
                temperature: 102.4,
                respiratoryRate: 48,
                weight: 7.1,
                consciousness: 'ALERT',
                childAgeMonths: 18,
                injuryType: 'Severe Acute Malnutrition (SAM) with Fast Breathing & High Fever (Pneumonia suspect)',
            },
            triageStatus: 'RED',
            triagePriority: 'EMERGENCY',
            transportStatus: 'IN_TRANSIT',
            gps: { lat: 19.4300, lng: 74.1800 },
            isSynced: true,
            timestamp: new Date(Date.now() - 20 * 60000).toISOString(),
            chw_id: 'ASHA-PER-01',
            chw_name: 'Sharda Pawar (ASHA)',
            highRiskFlags: [
                {
                    type: 'CHILD_U5',
                    severity: 'HIGH',
                    identifiedDate: new Date(Date.now() - 10 * 86400000).toISOString(),
                    nextFollowUpDate: new Date(Date.now()).toISOString(),
                    notes: 'MUAC < 11.5 cm, Severe wasting, fast breathing (48/min)',
                    overdueDays: 1,
                },
                {
                    type: 'MALNUTRITION',
                    severity: 'HIGH',
                    identifiedDate: new Date(Date.now() - 30 * 86400000).toISOString(),
                    nextFollowUpDate: new Date(Date.now()).toISOString(),
                }
            ]
        },
        {
            id: 'p-gad-1004',
            registeredAtFacilityId: 'phc-bhamragad',
            abhaId: 'ABHA-5520-1194-6632',
            name: 'Lata B. Jadhav',
            age: 42,
            gender: 'F',
            phone: '+91-91300-44982',
            village: 'Dhandarphal',
            tehsil: 'Sangamner',
            district: 'Ahilyanagar',
            languagePreference: 'mr',
            vitals: {
                spo2: 96,
                heartRate: 78,
                bloodPressure: { systolic: 118, diastolic: 76 },
                temperature: 99.0,
                respiratoryRate: 16,
                weight: 48,
                consciousness: 'ALERT',
                injuryType: 'Pulmonary Tuberculosis Month-3 Follow-up: Chronic cough reduced, sputum check needed',
            },
            triageStatus: 'GREEN',
            triagePriority: 'ROUTINE',
            gps: { lat: 19.5600, lng: 74.1500 },
            isSynced: true,
            timestamp: new Date(Date.now() - 180 * 60000).toISOString(),
            highRiskFlags: [
                {
                    type: 'TB',
                    severity: 'MEDIUM',
                    identifiedDate: new Date(Date.now() - 75 * 86400000).toISOString(),
                    nextFollowUpDate: new Date(Date.now() + 4 * 86400000).toISOString(),
                    notes: 'Nikshay ID: NK-MH-ANR-29402, DOTS regimen adherence good',
                }
            ]
        },
        {
            id: 'p-gad-1005',
            registeredAtFacilityId: 'phc-bhamragad',
            name: 'Devendra Somu Yadav',
            age: 34,
            gender: 'M',
            village: 'Nainer',
            tehsil: 'Sangamner',
            district: 'Ahilyanagar',
            languagePreference: 'hi',
            vitals: {
                spo2: 98,
                heartRate: 74,
                bloodPressure: { systolic: 122, diastolic: 80 },
                temperature: 98.4,
                respiratoryRate: 14,
                bloodGlucose: 98,
                consciousness: 'ALERT',
                injuryType: 'Mild seasonal viral fever and body ache since 2 days. No danger signs.',
            },
            triageStatus: 'GREEN',
            triagePriority: 'ROUTINE',
            gps: { lat: 19.4500, lng: 74.2000 },
            isSynced: true,
            timestamp: new Date(Date.now() - 240 * 60000).toISOString(),
        },

        // Patients behind the seeded referrals below — one per lifecycle state the
        // referral screens need to show on first open.
        seedPatient('p-gad-1006', 'Mangesh Rahane', 38, 'M', 'Sawargaon Ghule', 'sc-govindpur', 'RED', 'EMERGENCY', 25,
            { spo2: 95, heartRate: 112, bloodPressure: { systolic: 132, diastolic: 86 }, respiratoryRate: 22, consciousness: 'ALERT',
              injuryType: 'Snake bite (suspected krait) 40 min ago while asleep on floor; early ptosis, abdominal pain' },
            { lat: 19.4800, lng: 74.2300 }, 'Kavita Wakchaure (ANM)'),
        seedPatient('p-gad-1007', 'Rukhmini Thorat', 65, 'F', 'Pemgiri', 'sc-kothi', 'YELLOW', 'URGENT', 55,
            { spo2: 96, heartRate: 104, bloodPressure: { systolic: 104, diastolic: 68 }, temperature: 102.6, consciousness: 'ALERT',
              injuryType: 'Fever 5 days, RDT malaria positive (Pf), repeated vomiting — cannot retain oral ACT' },
            { lat: 19.5100, lng: 74.2700 }, 'Sunita Gunjal (ANM)'),
        seedPatient('p-gad-1008', 'Sanjay Varpe', 22, 'M', 'Jawale Baleshwar', 'phc-perimili', 'RED', 'EMERGENCY', 140,
            { spo2: 97, heartRate: 118, bloodPressure: { systolic: 112, diastolic: 70 }, consciousness: 'ALERT',
              injuryType: 'Road traffic accident — closed fracture right tibia, deformity and swelling, distal pulse present' },
            { lat: 19.4300, lng: 74.1800 }),
        seedPatient('p-gad-1009', 'Pooja Kale', 24, 'F', 'Sawargaon Ghule', 'sc-govindpur', 'YELLOW', 'URGENT', 2 * 24 * 60,
            { spo2: 98, heartRate: 108, bloodPressure: { systolic: 96, diastolic: 62 }, temperature: 99.1, consciousness: 'ALERT',
              injuryType: 'Acute gastroenteritis with moderate dehydration — 9 loose stools since morning' },
            { lat: 19.4800, lng: 74.2300 }, 'Kavita Wakchaure (ANM)'),
        seedPatient('p-gad-1010', 'Vitthal Dighe', 58, 'M', 'Dhandarphal', 'phc-bhamragad', 'RED', 'EMERGENCY', 150,
            { spo2: 93, heartRate: 96, bloodPressure: { systolic: 150, diastolic: 94 }, consciousness: 'ALERT',
              injuryType: 'Central chest pain 2 hours, sweating; ECG shows ST elevation in V2–V4 (cardiac event suspected)' },
            { lat: 19.5600, lng: 74.1500 }),
        seedPatient('p-gad-1011', 'Kamla Usendi', 70, 'F', 'Jawale Baleshwar', 'phc-perimili', 'YELLOW', 'URGENT', 5 * 60,
            { spo2: 94, heartRate: 116, bloodPressure: { systolic: 100, diastolic: 60 }, consciousness: 'ALERT',
              injuryType: 'Severe anaemia (Hb 5.8 g/dL) with breathlessness on walking — needs transfusion' },
            { lat: 19.4300, lng: 74.1800 }),
    ];
}

/** A compact seed patient for the referral scenarios — same shape the OPD writes. */
function seedPatient(
    id: string,
    name: string,
    age: number,
    gender: 'M' | 'F',
    village: string,
    registeredAtFacilityId: string,
    triageStatus: Patient['triageStatus'],
    triagePriority: Patient['triagePriority'],
    minutesAgo: number,
    vitals: Patient['vitals'],
    gps: { lat: number; lng: number },
    chwName?: string
): Patient {
    // The patient lives in the registering facility's tehsil and district.
    const home = FACILITY_NETWORK.find(f => f.id === registeredAtFacilityId);
    if (!home) throw new Error(`Seed patient ${id} names unknown facility ${registeredAtFacilityId}`);
    return {
        id,
        name,
        age,
        gender,
        village,
        tehsil: home.tehsil,
        district: home.district,
        languagePreference: 'mr',
        vitals,
        triageStatus,
        triagePriority,
        gps,
        isSynced: true,
        timestamp: new Date(Date.now() - minutesAgo * 60000).toISOString(),
        registeredAtFacilityId,
        ...(chwName ? { chw_name: chwName } : {}),
    };
}

/**
 * Seed Live Queue Entries for PHC Dhandarphal
 */
export const SEED_QUEUE: QueueEntry[] = [
    {
        id: 'q-038',
        tokenNumber: 'T-038',
        sequence: 38,
        patientId: 'p-gad-1004',
        patientName: 'Lata B. Jadhav',
        patientAge: 42,
        patientGender: 'F',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 35 * 60000).toISOString(),
        calledAt: new Date(Date.now() - 12 * 60000).toISOString(),
        priority: 'ROUTINE',
        chiefComplaint: 'TB Follow-up & Sputum Result Review',
        status: 'IN_CONSULTATION',
        consultingDoctor: 'Dr. Suresh Thorat',
        roomNo: 'Room 2 (General OPD)',
    },
    {
        id: 'q-039',
        tokenNumber: 'T-039',
        sequence: 39,
        patientId: 'p-gad-1002',
        patientName: 'Ramesh Pandu Patil',
        patientAge: 54,
        patientGender: 'M',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 25 * 60000).toISOString(),
        priority: 'URGENT',
        chiefComplaint: 'Diabetic Foot Ulcer & Blood Sugar 284',
        status: 'WAITING',
    },
    {
        id: 'q-040',
        tokenNumber: 'T-040',
        sequence: 40,
        patientId: 'p-gad-1001',
        patientName: 'Sunita M. Devi',
        patientAge: 26,
        patientGender: 'F',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 15 * 60000).toISOString(),
        priority: 'EMERGENCY',
        chiefComplaint: 'Pregnancy 32w with Severe BP 160/100',
        status: 'WAITING',
    },
    {
        id: 'q-041',
        tokenNumber: 'T-041',
        sequence: 41,
        patientId: 'p-gad-1005',
        patientName: 'Devendra Somu Yadav',
        patientAge: 34,
        patientGender: 'M',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 10 * 60000).toISOString(),
        priority: 'ROUTINE',
        chiefComplaint: 'Viral Fever & Generalized Body Ache',
        status: 'WAITING',
    },
    {
        id: 'q-042',
        tokenNumber: 'T-042',
        sequence: 42,
        patientId: 'p-gad-1006',
        patientName: 'Anita Kumari Wakchaure',
        patientAge: 22,
        patientGender: 'F',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 5 * 60000).toISOString(),
        priority: 'ROUTINE',
        chiefComplaint: 'Routine 1st Trimester ANC Registration',
        status: 'WAITING',
    }
];

/**
 * Essential Medicines Dataset based on Indian Public Health Standards (IPHS) for PHC/CHC */
export const SEED_MEDICINES: MedicineStockItem[] = [
    {
        id: 'med-01',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Paracetamol Tablets 500mg',
        category: 'Analgesic',
        dosageForm: 'Tablet',
        currentStock: 450,
        unit: 'tabs',
        minimumRequiredStock: 200,
        isEssentialIPHS: true,
        batchNumber: 'PCM-2024-88',
        expiryDate: '2026-11-30',
        status: 'ADEQUATE',
        lastRestocked: '2025-07-15',
    },
    {
        id: 'med-02',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Amoxicillin Capsules 250mg',
        category: 'Antibiotic',
        dosageForm: 'Capsule',
        currentStock: 24,
        unit: 'caps',
        minimumRequiredStock: 100,
        isEssentialIPHS: true,
        batchNumber: 'AMX-2024-12',
        expiryDate: '2026-05-15',
        status: 'LOW',
        lastRestocked: '2025-06-01',
    },
    {
        id: 'med-03',
        facilityId: 'sc-kothi',
        facilityName: 'Sub-Centre Pemgiri',
        name: 'Iron & Folic Acid (IFA Large)',
        category: 'Maternal/ANC',
        dosageForm: 'Tablet',
        currentStock: 0,
        unit: 'tabs',
        minimumRequiredStock: 500,
        isEssentialIPHS: true,
        batchNumber: 'IFA-2024-04',
        expiryDate: '2026-08-30',
        status: 'OUT_OF_STOCK',
        lastRestocked: '2025-04-10',
    },
    {
        id: 'med-04',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Oral Rehydration Salts (ORS) WHO Formula',
        category: 'Rehydration',
        dosageForm: 'Packet',
        currentStock: 140,
        unit: 'packs',
        minimumRequiredStock: 80,
        isEssentialIPHS: true,
        batchNumber: 'ORS-2025-01',
        expiryDate: '2027-01-31',
        status: 'ADEQUATE',
        lastRestocked: '2025-07-20',
    },
    {
        id: 'med-05',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Metformin Tablets 500mg',
        category: 'Anti-diabetic',
        dosageForm: 'Tablet',
        currentStock: 18,
        unit: 'tabs',
        minimumRequiredStock: 150,
        isEssentialIPHS: true,
        batchNumber: 'MET-2024-91',
        expiryDate: '2026-04-30',
        status: 'LOW',
        lastRestocked: '2025-05-18',
    },
    {
        id: 'med-06',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Human Insulin Regular (100 IU/ml Vial)',
        category: 'Anti-diabetic',
        dosageForm: 'Injection',
        currentStock: 0,
        unit: 'vials',
        minimumRequiredStock: 10,
        isEssentialIPHS: true,
        batchNumber: 'INS-2024-03',
        expiryDate: '2025-12-31',
        status: 'OUT_OF_STOCK',
        lastRestocked: '2025-03-12',
    },
    {
        id: 'med-07',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Oxytocin Injection 5 IU/ml Ampoules',
        category: 'Maternal/ANC',
        dosageForm: 'Injection',
        currentStock: 6,
        unit: 'amps',
        minimumRequiredStock: 25,
        isEssentialIPHS: true,
        batchNumber: 'OXY-2024-77',
        expiryDate: '2025-09-30',
        status: 'NEAR_EXPIRY',
        lastRestocked: '2025-02-14',
    },
    {
        id: 'med-08',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Artemether-Lumefantrine (ACT Kit)',
        category: 'Emergency',
        dosageForm: 'Tablet',
        currentStock: 85,
        unit: 'kits',
        minimumRequiredStock: 40,
        isEssentialIPHS: true,
        batchNumber: 'ACT-2024-55',
        expiryDate: '2027-03-31',
        status: 'ADEQUATE',
        lastRestocked: '2025-07-01',
    }
];

/**
 * Seed Diagnostic Lab Orders */
export const SEED_DIAGNOSTICS: DiagnosticOrder[] = [
    {
        id: 'diag-01',
        patientId: 'p-gad-1002',
        patientName: 'Ramesh Pandu Patil',
        patientAge: 54,
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        testName: 'Fasting Blood Glucose (FBG) & HbA1c',
        category: 'Biochemistry',
        orderedBy: 'Dr. Suresh Thorat',
        orderedAt: new Date(Date.now() - 90 * 60000).toISOString(),
        status: 'COMPLETED',
        resultSummary: 'FBG: 284 mg/dL (High), HbA1c: 9.4% (Poor control)',
        isAbnormal: true,
        completedAt: new Date(Date.now() - 20 * 60000).toISOString(),
        normalRange: 'FBG: 70-100 mg/dL, HbA1c: < 6.5%',
    },
    {
        id: 'diag-02',
        patientId: 'p-gad-1004',
        patientName: 'Lata B. Jadhav',
        patientAge: 42,
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        testName: 'Sputum Smear for AFB (Ziehl-Neelsen)',
        category: 'Microbiology/Sputum',
        orderedBy: 'Dr. Suresh Thorat',
        orderedAt: new Date(Date.now() - 24 * 3600000).toISOString(),
        status: 'COMPLETED',
        resultSummary: 'No Acid-Fast Bacilli Seen (Negative on 2 smears)',
        isAbnormal: false,
        completedAt: new Date(Date.now() - 3 * 3600000).toISOString(),
        normalRange: 'Negative / No AFB observed',
    },
    {
        id: 'diag-03',
        patientId: 'p-gad-1001',
        patientName: 'Sunita M. Devi',
        patientAge: 26,
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        testName: 'Urine Albumin (Proteinuria Check) & Hb%',
        category: 'Urine',
        orderedBy: 'Sunita Gunjal (CHO)',
        orderedAt: new Date(Date.now() - 40 * 60000).toISOString(),
        status: 'IN_PROGRESS',
        resultSummary: 'Dipstick: Albumin +++ (3+), Hb: 9.8 g/dL (Mild Anemia)',
        isAbnormal: true,
        normalRange: 'Albumin: Nil, Hb: 11-14 g/dL',
    },
    {
        id: 'diag-04',
        patientId: 'p-gad-1003',
        patientName: 'Baby Aarav',
        patientAge: 1.5,
        facilityId: 'phc-perimili',
        facilityName: 'PHC Jawale Baleshwar',
        testName: 'Rapid Malaria Antigen (Pf/Pv RDT)',
        category: 'Rapid Test',
        orderedBy: 'Dr. Anjali Kanawade',
        orderedAt: new Date(Date.now() - 25 * 60000).toISOString(),
        status: 'COMPLETED',
        resultSummary: 'Plasmodium Falciparum (Pf) Positive (+)',
        isAbnormal: true,
        completedAt: new Date(Date.now() - 10 * 60000).toISOString(),
        normalRange: 'Negative',
    }
];

/**
 * Seed Teleconsultation Sessions */
export const SEED_TELECONSULT: TeleconsultSession = {
    id: 'tele-2025-99',
    patientId: 'p-gad-1001',
    patientName: 'Sunita M. Devi',
    patientAge: 26,
    patientGender: 'F',
    initiatingFacilityId: 'sc-kothi',
    initiatingFacilityName: 'Sub-Centre Pemgiri',
    initiatorRole: 'CHO',
    initiatorName: 'Sunita Gunjal (CHO)',
    specialistDoctorId: 'doc-priya-dh',
    specialistDoctorName: 'Dr. Priya Sharma (MD, OBGYN)',
    specialistHospital: 'District Hospital, Ahilyanagar',
    specialty: 'Obstetrics & High-Risk Maternal Care',
    scheduledTime: new Date(Date.now() - 15 * 60000).toISOString(),
    status: 'IN_PROGRESS',
    reasonForConsult: '32 weeks pregnant with severe headache, BP 160/102, urine protein 3+. Need emergency stabilization protocol before transfer.',
    currentVitals: {
        spo2: 94,
        heartRate: 104,
        bloodPressure: { systolic: 160, diastolic: 102 },
        temperature: 99.2,
        respiratoryRate: 22,
        consciousness: 'ALERT',
        injuryType: 'Preeclampsia warning signs',
    },
    consultationNotes: 'Patient is in impending eclampsia state. Initiate loading dose Magnesium Sulfate per national protocol if available or Tab Labetalol 100mg stat. Expedite transfer to CHC/DH via 102 ambulance with left lateral tilt position.',
    specialistDiagnosis: 'Severe Preeclampsia in 3rd Trimester (32w)',
    prescriptionGenerated: [
        { medicine: 'Tab Labetalol', dosage: '100mg', frequency: 'Stat (Now)', duration: '1 dose' },
        { medicine: 'Inj Magnesium Sulfate (50%)', dosage: '4g IV slowly over 10 min', frequency: 'Loading Dose', duration: 'Stat under monitoring' }
    ],
    referralRecommended: true,
    isLowBandwidthMode: false,
};

/**
 * Helper to get recommended facility based on triage status & required care tier */
export function getRecommendedFacility(
    triageStatus: 'RED' | 'YELLOW' | 'GREEN',
    serviceNeeded?: string
): Facility {
    if (triageStatus === 'RED') {
        // Find closest facility with ICU / CEmONC capability (DH or SDH)
        const dh = FACILITY_NETWORK.find(f => f.type === 'DH');
        return dh || FACILITY_NETWORK[0];
    }
    if (triageStatus === 'YELLOW') {
        // CHC or SDH for specialist / surgical / diagnostics
        const chc = FACILITY_NETWORK.find(f => f.type === 'CHC');
        return chc || FACILITY_NETWORK[1];
    }
    // PHC for routine primary care
    const phc = FACILITY_NETWORK.find(f => f.type === 'PHC');
    return phc || FACILITY_NETWORK[3];
}
