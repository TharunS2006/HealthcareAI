/**
 * Maharashtra Public Healthcare Infrastructure & Seed Datasets
 * District Focus: Ahilyanagar — Sangamner taluka
 * Facility Tier Hierarchy: Sub-Centre (SC) -> PHC -> CHC -> Sub-District Hospital (SDH) -> District Hospital (DH)
 */

import { Facility, MedicineStockItem, DiagnosticOrder, QueueEntry, TeleconsultSession } from '@/types/facility';
import type { Appointment } from '@/types/appointment';
import { Patient } from '@/types/patient';

/**
 * The phone numbers have the right area codes (02425 for Sangamner, 0241 for
 * Ahilyanagar), but go on with a 0, which no number in India does: a call made
 * from the demonstration reaches nobody. The Super Admin enters the real ones.
 */
export const FACILITY_NETWORK: Facility[] = [
    // 1. District Hospital (Apex Facility in District)
    {
        id: 'dh-district',
        name: 'District Hospital, Ahilyanagar',
        nameMarathi: 'जिल्हा रुग्णालय, अहिल्यानगर',
        type: 'DH',
        district: 'Ahilyanagar',
        tehsil: 'Ahilyanagar',
        location: {
            lat: 19.0952,
            lng: 74.7496,
            address: 'Civil Hospital Campus, Ahilyanagar',
        },
        contact: '+91-241-0232108',
        medicalOfficerInCharge: 'Dr. Pramod Shinde (Civil Surgeon)',
        staff: {
            doctors: 24,
            nurses: 65,
            ashaWorkers: 0,
            anmWorkers: 8,
            pharmacists: 6,
            labTechnicians: 8,
        },
        beds: {
            total: 300,
            occupied: 235,
            icu: { total: 20, occupied: 16 },
            maternity: { total: 60, occupied: 52 },
            emergency: { total: 25, occupied: 18 },
        },
        services: ['General Medicine', 'General Surgery', 'Obstetrics & Gynaecology', 'Pediatrics & SNCU', 'Orthopedics', 'Blood Bank', 'CT Scan', 'Dialysis', '24x7 Emergency'],
        equipment: ['Ventilators (12)', 'CT Scanner', 'Digital X-Ray', 'Ultrasound Color Doppler', 'Automated Cell Counter', 'ECG Machines', 'Central Oxygen Plant'],
        operatingHours: '24 Hours Open',
        ambulanceAvailable: 6,
        isOnline: true,
    },

    // 2. Sub-District Hospital (SDH)
    {
        id: 'sdh-aheri',
        name: 'Sub-District Hospital, Sangamner',
        nameMarathi: 'उपजिल्हा रुग्णालय, संगमनेर',
        type: 'SDH',
        parentFacilityId: 'dh-district',
        district: 'Ahilyanagar',
        tehsil: 'Sangamner',
        location: {
            lat: 19.5771,
            lng: 74.2080,
            address: 'Nashik–Pune Highway, Sangamner, Ahilyanagar',
        },
        contact: '+91-2425-022722',
        medicalOfficerInCharge: 'Dr. Nitin Jadhav (Medical Superintendent)',
        staff: {
            doctors: 12,
            nurses: 30,
            ashaWorkers: 0,
            anmWorkers: 4,
            pharmacists: 3,
            labTechnicians: 4,
        },
        beds: {
            total: 100,
            occupied: 74,
            icu: { total: 6, occupied: 4 },
            maternity: { total: 30, occupied: 24 },
            emergency: { total: 10, occupied: 7 },
        },
        services: ['First Referral Unit (FRU)', 'Emergency Obstetric Care (CEmONC)', 'Blood Storage Unit', 'General Surgery', 'Newborn Stabilization Unit (NBSU)'],
        equipment: ['Semi-automated Biochemistry Analyzer', 'Mobile X-Ray', 'Ultrasound', 'Phototherapy Units', 'Oxygen Concentrators'],
        operatingHours: '24 Hours Open',
        ambulanceAvailable: 3,
        isOnline: true,
    },

    // 3. Community Health Centre (CHC)
    {
        id: 'chc-etapalli',
        name: 'Community Health Centre, Sakur',
        nameMarathi: 'ग्रामीण रुग्णालय (CHC), साकूर',
        type: 'CHC',
        parentFacilityId: 'sdh-aheri',
        district: 'Ahilyanagar',
        tehsil: 'Sangamner',
        location: {
            lat: 19.3330,
            lng: 74.2950,
            address: 'Main Road, Sakur, Tal. Sangamner, Ahilyanagar',
        },
        contact: '+91-2425-064100',
        medicalOfficerInCharge: 'Dr. Sachin Wakchaure (Medical Officer)',
        staff: {
            doctors: 4,
            nurses: 14,
            ashaWorkers: 0,
            anmWorkers: 4,
            pharmacists: 2,
            labTechnicians: 2,
        },
        beds: {
            total: 30,
            occupied: 21,
            maternity: { total: 12, occupied: 9 },
            emergency: { total: 4, occupied: 2 },
        },
        services: ['24x7 Delivery Care (BEmONC)', 'Basic Emergency Care', 'Routine Diagnostics', 'Immunization', 'Inpatient Care', 'Teleconsultation Link'],
        equipment: ['Radiant Warmers', 'Semi-Auto Lab Analyzer', 'Suction Machine', 'Defibrillator', 'Nebulizers', 'Oxygen Cylinders'],
        operatingHours: '24 Hours Open',
        ambulanceAvailable: 2,
        isOnline: true,
    },

    // 4. Primary Health Centre (PHC) — Primary Demo Focus
    {
        id: 'phc-bhamragad',
        name: 'Primary Health Centre, Dhandarphal',
        nameMarathi: 'प्राथमिक आरोग्य केंद्र, धांदरफळ',
        type: 'PHC',
        parentFacilityId: 'chc-etapalli',
        district: 'Ahilyanagar',
        tehsil: 'Sangamner',
        location: {
            lat: 19.5600,
            lng: 74.1500,
            address: 'Near Gram Panchayat, Dhandarphal, Tal. Sangamner, Ahilyanagar',
        },
        contact: '+91-2425-020335',
        medicalOfficerInCharge: 'Dr. Suresh Thorat (Medical Officer)',
        staff: {
            doctors: 2,
            nurses: 5,
            ashaWorkers: 28,
            anmWorkers: 6,
            pharmacists: 1,
            labTechnicians: 1,
        },
        beds: {
            total: 10,
            occupied: 6,
            maternity: { total: 4, occupied: 3 },
        },
        services: ['OPD Registration', 'Normal Deliveries', 'Antenatal & Postnatal Care', 'Sickle Cell Screening', 'Malaria & TB Diagnostics', 'Assisted Teleconsultation'],
        equipment: ['Hemoglobinometer', 'Rapid Diagnostic Kits (Malaria/Sickle)', 'Microscope', 'Delivery Table', 'Fetal Doppler', 'Solar Power Backup'],
        operatingHours: 'OPD: 8 AM - 2 PM, Emergency 24x7',
        ambulanceAvailable: 1,
        isOnline: true,
    },

    // 5. Primary Health Centre (PHC 2)
    {
        id: 'phc-perimili',
        name: 'Primary Health Centre, Jawale Baleshwar',
        nameMarathi: 'प्राथमिक आरोग्य केंद्र, जवळे बाळेश्वर',
        type: 'PHC',
        parentFacilityId: 'chc-etapalli',
        district: 'Ahilyanagar',
        tehsil: 'Sangamner',
        location: {
            lat: 19.4300,
            lng: 74.1800,
            address: 'Jawale Baleshwar, Tal. Sangamner, Ahilyanagar',
        },
        contact: '+91-2425-089122',
        medicalOfficerInCharge: 'Dr. Anjali Kanawade',
        staff: {
            doctors: 1,
            nurses: 4,
            ashaWorkers: 22,
            anmWorkers: 4,
            pharmacists: 1,
            labTechnicians: 1,
        },
        beds: {
            total: 6,
            occupied: 3,
            maternity: { total: 2, occupied: 1 },
        },
        services: ['OPD', 'Maternal Health', 'Vector Borne Disease Control', 'Childhood Immunization'],
        equipment: ['Microscope', 'BP Apparatus', 'Glucometers', 'Cold Chain Refrigerator'],
        operatingHours: 'OPD: 9 AM - 4 PM',
        ambulanceAvailable: 1,
        isOnline: true,
    },

    // 6. Sub-Centre (Ayushman Arogya Mandir)
    {
        id: 'sc-kothi',
        name: 'Sub-Centre / Ayushman Arogya Mandir, Pemgiri',
        nameMarathi: 'आरोग्य उपकेंद्र, पेमगिरी',
        type: 'SC',
        parentFacilityId: 'phc-bhamragad',
        district: 'Ahilyanagar',
        tehsil: 'Sangamner',
        location: {
            lat: 19.5100,
            lng: 74.2700,
            address: 'Pemgiri Gram Panchayat, Tal. Sangamner',
        },
        contact: '+91-2425-088991',
        medicalOfficerInCharge: 'Sunita Gunjal (ANM)',
        staff: {
            doctors: 0,
            nurses: 0,
            ashaWorkers: 6,
            anmWorkers: 1,
            pharmacists: 0,
            labTechnicians: 0,
        },
        beds: { total: 0, occupied: 0 },
        services: ['First Contact Care', 'NCD Screening (BP/Sugar)', 'ANC Check-up', 'Immunization Day', 'ASHA Field Kit'],
        equipment: ['Digital BP Monitor', 'Pulse Oximeter', 'Weighing Scale', 'RDT Malaria Kits', 'NalamMesh Offline PWA Device'],
        operatingHours: '9:00 AM - 1:00 PM (Field Visits 2-5 PM)',
        ambulanceAvailable: 0,
        isOnline: false,
    },

    // 7. Sub-Centre Sawargaon Ghule
    {
        id: 'sc-govindpur',
        name: 'Sub-Centre, Sawargaon Ghule',
        nameMarathi: 'आरोग्य उपकेंद्र, सावरगाव घुले',
        type: 'SC',
        parentFacilityId: 'phc-bhamragad',
        district: 'Ahilyanagar',
        tehsil: 'Sangamner',
        location: {
            lat: 19.4800,
            lng: 74.2300,
            address: 'Sawargaon Ghule, Tal. Sangamner',
        },
        contact: '+91-2425-088992',
        medicalOfficerInCharge: 'Ramesh Bhalerao (MPW) / Kavita Wakchaure (ANM)',
        staff: {
            doctors: 0,
            nurses: 0,
            ashaWorkers: 5,
            anmWorkers: 1,
            pharmacists: 0,
            labTechnicians: 0,
        },
        beds: { total: 0, occupied: 0 },
        services: ['Basic Triage', 'Maternal Follow-up', 'Child Malnutrition Screening'],
        equipment: ['Pulse Oximeter', 'Infantometer', 'MUAC Tape', 'Oral Rehydration Point'],
        operatingHours: '9:00 AM - 1:00 PM',
        ambulanceAvailable: 0,
        isOnline: true,
    },
];

/** A past day in clinic hours: counted back from now, an old visit could read "4:24 am". */
function clinicTime(daysBefore: number, hour: number, minute: number): string {
    const day = new Date();
    day.setDate(day.getDate() - daysBefore);
    day.setHours(hour, minute, 0, 0);
    return day.toISOString();
}

/**
 * Realistic initial patients dataset representing primary rural challenges */
export const SEED_PATIENTS: Patient[] = [
    {
        id: 'p-gad-1001',
        registeredAtFacilityId: 'sc-kothi',
        abhaId: '91-4417-2093-6628',
        aadhaarLast4: '4821',
        name: 'Savita Phatangare',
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
            injuryType: 'High-risk pregnancy. Severe gestational hypertension with severe headache and blurred vision',
        },
        triageStatus: 'RED',
        triagePriority: 'EMERGENCY',
        transportStatus: 'IN_TRANSIT',
        gps: { lat: 19.5100, lng: 74.2700 },
        isSynced: true,
        timestamp: new Date(Date.now() - 65 * 60000).toISOString(),
        chw_id: 'ASHA-PEM-01',
        chw_name: 'Lakshmi Kale (ASHA)',
        notes: 'Advised immediate transfer to CHC Sakur for parenteral antihypertensives and fetal monitoring. 102 ambulance dispatched.',
        highRiskFlags: [
            {
                type: 'MATERNAL',
                severity: 'HIGH',
                identifiedDate: clinicTime(3, 11, 20),
                nextFollowUpDate: new Date(Date.now() + 2 * 86400000).toISOString(),
                notes: 'Pre-eclampsia risk. Systolic BP above 150 on two readings',
                overdueDays: 0,
            },
            {
                type: 'NCD_HYPERTENSION',
                severity: 'HIGH',
                identifiedDate: clinicTime(30, 10, 45),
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
                date: clinicTime(14, 10, 30),
                chiefComplaint: 'Third ANC check-up',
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
                attendingStaff: 'Sunita Gunjal (ANM)',
            }
        ]
    },
    {
        id: 'p-gad-1002',
        registeredAtFacilityId: 'sc-govindpur',
        abhaId: '91-2085-7714-3906',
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
            injuryType: 'Uncontrolled type 2 diabetes. Ulcer on the sole of the right foot (grade 2), not healing for 3 weeks',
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
                identifiedDate: clinicTime(90, 11, 5),
                nextFollowUpDate: new Date(Date.now() - 5 * 86400000).toISOString(),
                notes: 'Random blood sugar above 280 mg/dL, diabetic foot ulcer',
                overdueDays: 5,
            }
        ],
    },
    {
        id: 'p-gad-1003',
        registeredAtFacilityId: 'phc-perimili',
        abhaId: '91-6630-1842-5579',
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
            injuryType: 'Severe acute malnutrition (SAM) with fast breathing and high fever, pneumonia suspected',
        },
        triageStatus: 'RED',
        triagePriority: 'EMERGENCY',
        transportStatus: 'IN_TRANSIT',
        gps: { lat: 19.4300, lng: 74.1800 },
        isSynced: true,
        timestamp: new Date(Date.now() - 195 * 60000).toISOString(),
        chw_id: 'ASHA-JAW-01',
        chw_name: 'Sharda Pawar (ASHA)',
        highRiskFlags: [
            {
                type: 'CHILD_U5',
                severity: 'HIGH',
                identifiedDate: clinicTime(10, 10, 10),
                nextFollowUpDate: new Date(Date.now()).toISOString(),
                notes: 'MUAC under 11.5 cm, severe wasting, breathing 48 a minute',
                overdueDays: 1,
            },
            {
                type: 'MALNUTRITION',
                severity: 'HIGH',
                identifiedDate: clinicTime(30, 10, 45),
                nextFollowUpDate: new Date(Date.now()).toISOString(),
            }
        ]
    },
    {
        id: 'p-gad-1004',
        registeredAtFacilityId: 'phc-bhamragad',
        abhaId: '91-3958-0261-7743',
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
            injuryType: 'Lung TB, month 3 of treatment. Cough is better, sputum test due',
        },
        triageStatus: 'GREEN',
        triagePriority: 'ROUTINE',
        gps: { lat: 19.5600, lng: 74.1500 },
        isSynced: true,
        timestamp: new Date(Date.now() - 27 * 60 * 60000).toISOString(),
        highRiskFlags: [
            {
                type: 'TB',
                severity: 'MEDIUM',
                identifiedDate: clinicTime(75, 12, 15),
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
        village: 'Dhandarphal',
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
          injuryType: 'Fever 5 days, RDT malaria positive (Pf), repeated vomiting, cannot retain oral ACT' },
        { lat: 19.5100, lng: 74.2700 }, 'Sunita Gunjal (ANM)'),
    seedPatient('p-gad-1008', 'Sanjay Varpe', 22, 'M', 'Jawale Baleshwar', 'phc-perimili', 'RED', 'EMERGENCY', 155,
        { spo2: 97, heartRate: 118, bloodPressure: { systolic: 112, diastolic: 70 }, consciousness: 'ALERT',
          injuryType: 'Road traffic accident. Closed fracture of the right tibia, deformity and swelling, distal pulse present' },
        { lat: 19.4300, lng: 74.1800 }),
    seedPatient('p-gad-1009', 'Pooja Kale', 24, 'F', 'Sawargaon Ghule', 'sc-govindpur', 'YELLOW', 'URGENT', 2 * 24 * 60 + 20,
        { spo2: 98, heartRate: 108, bloodPressure: { systolic: 96, diastolic: 62 }, temperature: 99.1, consciousness: 'ALERT',
          injuryType: 'Acute gastroenteritis with moderate dehydration, 9 loose stools since morning' },
        { lat: 19.4800, lng: 74.2300 }, 'Kavita Wakchaure (ANM)'),
    seedPatient('p-gad-1010', 'Vitthal Dighe', 58, 'M', 'Dhandarphal', 'phc-bhamragad', 'RED', 'EMERGENCY', 165,
        { spo2: 93, heartRate: 96, bloodPressure: { systolic: 150, diastolic: 94 }, consciousness: 'ALERT',
          injuryType: 'Central chest pain 2 hours, sweating; ECG shows ST elevation in V2 to V4 (cardiac event suspected)' },
        { lat: 19.5600, lng: 74.1500 }),
    seedPatient('p-gad-1011', 'Kamla Gaikwad', 70, 'F', 'Jawale Baleshwar', 'phc-perimili', 'YELLOW', 'URGENT', 5 * 60,
        { spo2: 94, heartRate: 116, bloodPressure: { systolic: 100, diastolic: 60 }, consciousness: 'ALERT',
          injuryType: 'Severe anaemia (Hb 5.8 g/dL) with breathlessness on walking, needs transfusion' },
        { lat: 19.4300, lng: 74.1800 }),

    // Waiting in the OPD at Dhandarphal (SEED_QUEUE below).
    seedPatient('p-gad-1012', 'Baban Ganpat Shinde', 61, 'M', 'Dhandarphal', 'phc-bhamragad', 'YELLOW', 'URGENT', 25,
        { spo2: 93, heartRate: 104, bloodPressure: { systolic: 146, diastolic: 92 }, temperature: 99.4, respiratoryRate: 24, consciousness: 'ALERT',
          injuryType: 'Breathless on walking for 3 days, cough for 2 weeks' },
        { lat: 19.5600, lng: 74.1500 }),
    seedPatient('p-gad-1013', 'Aradhya Santosh Kadam', 3, 'F', 'Dhandarphal', 'phc-bhamragad', 'RED', 'EMERGENCY', 15,
        { spo2: 94, heartRate: 152, bloodPressure: { systolic: 92, diastolic: 58 }, temperature: 104.2, respiratoryRate: 46, weight: 12.5, consciousness: 'VOICE', childAgeMonths: 40,
          injuryType: 'High fever for 2 days. Had a fit 20 minutes ago, drowsy now' },
        { lat: 19.5600, lng: 74.1500 }),
    seedPatient('p-gad-1014', 'Anita Ganesh Wakchaure', 22, 'F', 'Dhandarphal', 'phc-bhamragad', 'GREEN', 'ROUTINE', 5,
        { spo2: 99, heartRate: 80, bloodPressure: { systolic: 112, diastolic: 72 }, temperature: 98.2, respiratoryRate: 16, weight: 51, consciousness: 'ALERT', isPregnant: true, gestationalWeeks: 10,
          injuryType: 'First pregnancy check-up, 10 weeks. No complaints' },
        { lat: 19.5600, lng: 74.1500 }),
];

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
        chiefComplaint: 'TB follow-up, sputum result',
        status: 'IN_CONSULTATION',
        consultingDoctor: 'Dr. Suresh Thorat',
        roomNo: 'Room 2 (General OPD)',
    },
    {
        id: 'q-039',
        tokenNumber: 'T-039',
        sequence: 39,
        patientId: 'p-gad-1012',
        patientName: 'Baban Ganpat Shinde',
        patientAge: 61,
        patientGender: 'M',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 25 * 60000).toISOString(),
        priority: 'URGENT',
        chiefComplaint: 'Breathless on walking, cough for 2 weeks',
        status: 'WAITING',
    },
    {
        id: 'q-040',
        tokenNumber: 'T-040',
        sequence: 40,
        patientId: 'p-gad-1013',
        patientName: 'Aradhya Santosh Kadam',
        patientAge: 3,
        patientGender: 'F',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 15 * 60000).toISOString(),
        priority: 'EMERGENCY',
        chiefComplaint: 'Fever for 2 days, had a fit 20 minutes ago',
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
        chiefComplaint: 'Fever and body ache',
        status: 'WAITING',
    },
    {
        id: 'q-042',
        tokenNumber: 'T-042',
        sequence: 42,
        patientId: 'p-gad-1014',
        patientName: 'Anita Ganesh Wakchaure',
        patientAge: 22,
        patientGender: 'F',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        registeredAt: new Date(Date.now() - 5 * 60000).toISOString(),
        priority: 'ROUTINE',
        chiefComplaint: 'First ANC visit, 10 weeks',
        status: 'WAITING',
    }
];

/**
 * Dates on the demonstration stock are counted from today. Fixed ones went out
 * of date with the calendar, and every medicine read as expired.
 */
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** The last day of the month, `months` from now, as printed on a pack. */
const expiresIn = (months: number) => isoDay(new Date(new Date().getFullYear(), new Date().getMonth() + months + 1, 0));
const daysAgo = (days: number) => isoDay(new Date(Date.now() - days * 86_400_000));

/**
 * Essential Medicines Dataset based on Indian Public Health Standards (IPHS) for PHC/CHC */
export const SEED_MEDICINES: MedicineStockItem[] = [
    {
        id: 'med-01',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Tab. Paracetamol 500 mg',
        category: 'Analgesic',
        dosageForm: 'Tablet',
        currentStock: 450,
        unit: 'tabs',
        minimumRequiredStock: 200,
        isEssentialIPHS: true,
        batchNumber: 'PT24K118',
        expiryDate: expiresIn(11),
        status: 'ADEQUATE',
        lastRestocked: daysAgo(18),
    },
    {
        id: 'med-02',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Cap. Amoxicillin 250 mg',
        category: 'Antibiotic',
        dosageForm: 'Capsule',
        currentStock: 24,
        unit: 'caps',
        minimumRequiredStock: 100,
        isEssentialIPHS: true,
        batchNumber: 'AX4092',
        expiryDate: expiresIn(5),
        status: 'LOW',
        lastRestocked: daysAgo(74),
    },
    {
        id: 'med-03',
        facilityId: 'sc-kothi',
        facilityName: 'Sub-Centre Pemgiri',
        name: 'Tab. Iron and Folic Acid (IFA red)',
        category: 'Maternal/ANC',
        dosageForm: 'Tablet',
        currentStock: 0,
        unit: 'tabs',
        minimumRequiredStock: 500,
        isEssentialIPHS: true,
        batchNumber: 'IFL-2317',
        expiryDate: expiresIn(8),
        status: 'OUT_OF_STOCK',
        lastRestocked: daysAgo(121),
    },
    {
        id: 'med-04',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Oral Rehydration Salts (ORS), WHO formula',
        category: 'Rehydration',
        dosageForm: 'Packet',
        currentStock: 140,
        unit: 'packs',
        minimumRequiredStock: 80,
        isEssentialIPHS: true,
        batchNumber: 'OR25A06',
        expiryDate: expiresIn(13),
        status: 'ADEQUATE',
        lastRestocked: daysAgo(12),
    },
    {
        id: 'med-05',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Tab. Metformin 500 mg',
        category: 'Anti-diabetic',
        dosageForm: 'Tablet',
        currentStock: 18,
        unit: 'tabs',
        minimumRequiredStock: 150,
        isEssentialIPHS: true,
        batchNumber: 'MTF41022',
        expiryDate: expiresIn(4),
        status: 'LOW',
        lastRestocked: daysAgo(88),
    },
    {
        id: 'med-06',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Inj. Insulin (soluble) 40 IU/ml',
        category: 'Anti-diabetic',
        dosageForm: 'Injection',
        currentStock: 0,
        unit: 'vials',
        minimumRequiredStock: 10,
        isEssentialIPHS: true,
        batchNumber: 'B4387',
        expiryDate: expiresIn(6),
        status: 'OUT_OF_STOCK',
        lastRestocked: daysAgo(140),
    },
    {
        id: 'med-07',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Inj. Oxytocin 5 IU/ml',
        category: 'Maternal/ANC',
        dosageForm: 'Injection',
        currentStock: 6,
        unit: 'amps',
        minimumRequiredStock: 25,
        isEssentialIPHS: true,
        batchNumber: 'OX2406B',
        expiryDate: expiresIn(1),
        status: 'NEAR_EXPIRY',
        lastRestocked: daysAgo(96),
    },
    {
        id: 'med-08',
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        name: 'Tab. Artemether and Lumefantrine (ACT)',
        category: 'Antimalarial',
        dosageForm: 'Tablet',
        currentStock: 85,
        unit: 'kits',
        minimumRequiredStock: 40,
        isEssentialIPHS: true,
        batchNumber: 'ALU24077',
        expiryDate: expiresIn(15),
        status: 'ADEQUATE',
        lastRestocked: daysAgo(25),
    }
];

/** The next `weekday` after today (0 is Sunday), as the appointment book writes a day. */
const nextDay = (weekday: number) => {
    const d = new Date();
    d.setDate(d.getDate() + ((weekday - d.getDay() + 7) % 7 || 7));
    return isoDay(d);
};

const booking = (id: string, patientId: string, patientName: string, department: string, requestedDate: string, slot: string, status: Appointment['status'], tokenId?: string): Appointment => ({
    id,
    patientId,
    patientName,
    facilityId: 'phc-bhamragad',
    facilityName: 'PHC Dhandarphal',
    department,
    requestedDate,
    slot,
    status,
    createdVia: status === 'REQUESTED' ? 'SELF_REQUESTED' : 'ASHA_BOOKED',
    createdAt: clinicTime(3, 11, 40),
    ...(tokenId ? { tokenId } : {}),
});

/** Appointments at PHC Dhandarphal: today's OPD, then the clinic days (lib/data/patientServices.ts). */
export const SEED_APPOINTMENTS: Appointment[] = [
    booking('appt-seed-1', 'p-gad-1004', 'Lata B. Jadhav', 'General OPD', isoDay(new Date()), '09:00–10:00', 'CONVERTED_TO_TOKEN', 'q-038'),
    booking('appt-seed-2', 'p-gad-1002', 'Ramesh Pandu Patil', 'General OPD', isoDay(new Date()), '11:00–12:00', 'CONFIRMED'),
    booking('appt-seed-3', 'p-gad-1009', 'Pooja Kale', 'General OPD', isoDay(new Date()), '14:00–15:00', 'REQUESTED'),
    booking('appt-seed-4', 'p-gad-1012', 'Baban Ganpat Shinde', 'NCD Clinic (BP/Sugar)', nextDay(1), '10:00–11:00', 'CONFIRMED'),
    booking('appt-seed-5', 'p-gad-1002', 'Ramesh Pandu Patil', 'NCD Clinic (BP/Sugar)', nextDay(1), '11:00–12:00', 'REQUESTED'),
    booking('appt-seed-6', 'p-gad-1014', 'Anita Ganesh Wakchaure', 'ANC Clinic', nextDay(2), '09:00–10:00', 'CONFIRMED'),
    booking('appt-seed-7', 'p-gad-1003', 'Baby Aarav (s/o Meena)', 'Immunisation', nextDay(4), '10:00–11:00', 'CONFIRMED'),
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
        testName: 'HbA1c and fasting blood sugar',
        category: 'Biochemistry',
        orderedBy: 'Dr. Suresh Thorat',
        orderedAt: new Date(Date.now() - 90 * 60000).toISOString(),
        status: 'COMPLETED',
        resultSummary: 'Fasting sugar 284 mg/dL, HbA1c 9.4%',
        isAbnormal: true,
        completedAt: new Date(Date.now() - 20 * 60000).toISOString(),
        normalRange: 'Fasting sugar 70 to 100 mg/dL, HbA1c under 6.5%',
    },
    {
        id: 'diag-02',
        patientId: 'p-gad-1004',
        patientName: 'Lata B. Jadhav',
        patientAge: 42,
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        testName: 'Sputum test for TB (AFB or CBNAAT)',
        category: 'Microbiology/Sputum',
        orderedBy: 'Dr. Suresh Thorat',
        orderedAt: new Date(Date.now() - 24 * 3600000).toISOString(),
        status: 'COMPLETED',
        resultSummary: 'No TB bacilli seen on 2 smears',
        isAbnormal: false,
        completedAt: new Date(Date.now() - 45 * 60000).toISOString(),
        normalRange: 'None seen',
    },
    {
        id: 'diag-03',
        patientId: 'p-gad-1001',
        patientName: 'Savita Phatangare',
        patientAge: 26,
        facilityId: 'phc-bhamragad',
        facilityName: 'PHC Dhandarphal',
        testName: 'Urine albumin (dipstick)',
        category: 'Urine',
        orderedBy: 'Sunita Gunjal (ANM)',
        orderedAt: new Date(Date.now() - 60 * 60000).toISOString(),
        status: 'IN_PROGRESS',
        resultSummary: 'Albumin 3+',
        isAbnormal: true,
        normalRange: 'Nil',
    },
    {
        id: 'diag-04',
        patientId: 'p-gad-1003',
        patientName: 'Baby Aarav',
        patientAge: 1.5,
        facilityId: 'phc-perimili',
        facilityName: 'PHC Jawale Baleshwar',
        testName: 'Malaria rapid test (Pf/Pv)',
        category: 'Rapid Test',
        orderedBy: 'Dr. Anjali Kanawade',
        orderedAt: new Date(Date.now() - 25 * 60000).toISOString(),
        status: 'COMPLETED',
        resultSummary: 'Positive for falciparum (Pf)',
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
    patientName: 'Savita Phatangare',
    patientAge: 26,
    patientGender: 'F',
    initiatingFacilityId: 'sc-kothi',
    initiatingFacilityName: 'Sub-Centre Pemgiri',
    initiatorRole: 'ANM',
    initiatorName: 'Sunita Gunjal (ANM)',
    specialistDoctorId: 'doc-priya-dh',
    specialistDoctorName: 'Dr. Vaishali Deshmukh',
    specialistHospital: 'District Hospital, Ahilyanagar',
    specialty: 'Obstetrics & High-Risk Maternal Care',
    scheduledTime: new Date(Date.now() - 15 * 60000).toISOString(),
    status: 'IN_PROGRESS',
    reasonForConsult: '32 weeks pregnant with severe headache, BP 160/102, urine protein 3+.',
    currentVitals: {
        spo2: 94,
        heartRate: 104,
        bloodPressure: { systolic: 160, diastolic: 102 },
        temperature: 99.2,
        respiratoryRate: 22,
        consciousness: 'ALERT',
        injuryType: 'Preeclampsia warning signs',
    },
    consultationNotes: 'Impending eclampsia. Magnesium sulphate loading dose as per national protocol if available, or labetalol 100 mg stat. Refer at once by 102, left lateral position.',
    specialistDiagnosis: 'Severe Preeclampsia in 3rd Trimester (32w)',
    prescriptionGenerated: [
        { medicine: 'Tab. Labetalol', dosage: '100 mg', frequency: 'Stat', duration: 'one dose' },
        { medicine: 'Inj. Magnesium sulphate 50%', dosage: '4 g IV, slowly over 10 min', frequency: 'Loading dose', duration: 'under monitoring' },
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
