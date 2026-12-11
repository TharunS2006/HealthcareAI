/**
 * Live Demo Mode Controller — NalamMesh (evaluation builds only)
 * Auto-generates simulated patient flow (RED, YELLOW, GREEN) around the
 * demonstration district's sub-division (evaluation-only demo geography)
 * Triggers live socket sync, real-time map updates, and audio alerts for RED patients
 */

import { v4 as uuidv4 } from 'uuid';
import { Patient, TriageStatus, TriagePriority } from '@/types/patient';
import { usePatientStore } from '@/stores/patientStore';
import { PRODUCTION } from '@/lib/config/mode';
import { DEPLOYMENT } from '@/lib/config/deployment';
import { facilityById, firstFacilityId, getFacilities } from '@/lib/facilities/directory';
import toast from 'react-hot-toast';

let demoInterval: NodeJS.Timeout | null = null;

const DEMO_PRESETS = [
    {
        name: 'Savita Rama Wakchaure',
        age: 24,
        gender: 'F' as const,
        village: 'Pemgiri',
        triageStatus: 'RED' as TriageStatus,
        triagePriority: 'EMERGENCY' as TriagePriority,
        vitals: {
            spo2: 92,
            heartRate: 118,
            bloodPressure: { systolic: 165, diastolic: 108 },
            temperature: 99.4,
            consciousness: 'ALERT' as const,
            isPregnant: true,
            gestationalWeeks: 34,
            injuryType: 'High-Risk Maternal: Severe Eclampsia with Hyperreflexia & Visual Blurring',
        },
        gpsOffset: { lat: 0.012, lng: -0.008 },
    },
    {
        name: 'Bandu Soma Thorat',
        age: 48,
        gender: 'M' as const,
        village: 'Sawargaon Ghule',
        triageStatus: 'YELLOW' as TriageStatus,
        triagePriority: 'URGENT' as TriagePriority,
        vitals: {
            spo2: 95,
            heartRate: 92,
            bloodPressure: { systolic: 146, diastolic: 92 },
            bloodGlucose: 240,
            temperature: 101.2,
            consciousness: 'ALERT' as const,
            injuryType: 'Sickle Cell Anemia Crisis with Joint Pain & Fever (RDT Positive)',
        },
        gpsOffset: { lat: -0.015, lng: 0.018 },
    },
    {
        name: 'Baby Anaya (s/o Radha)',
        age: 2,
        gender: 'F' as const,
        village: 'Jawale Baleshwar',
        triageStatus: 'RED' as TriageStatus,
        triagePriority: 'EMERGENCY' as TriagePriority,
        vitals: {
            spo2: 89,
            heartRate: 145,
            bloodPressure: { systolic: 80, diastolic: 50 },
            respiratoryRate: 52,
            temperature: 103.0,
            consciousness: 'ALERT' as const,
            childAgeMonths: 24,
            injuryType: 'Severe Acute Malnutrition (SAM) with Pneumonia & Chest Indrawing',
        },
        gpsOffset: { lat: -0.006, lng: -0.014 },
    },
    {
        name: 'Ganesh Devrao Bhalerao',
        age: 38,
        gender: 'M' as const,
        village: 'Dhandarphal',
        triageStatus: 'GREEN' as TriageStatus,
        triagePriority: 'ROUTINE' as TriagePriority,
        vitals: {
            spo2: 98,
            heartRate: 74,
            bloodPressure: { systolic: 120, diastolic: 80 },
            temperature: 98.6,
            consciousness: 'ALERT' as const,
            injuryType: 'Routine NCD Screening: Blood Pressure & Sugar Normal',
        },
        gpsOffset: { lat: 0.008, lng: 0.022 },
    },
];

let presetIndex = 0;

/**
 * Begin generating demo patients on an interval, for presentation only.
 *
 * Cycles through fixed presets so a walkthrough is reproducible rather than random.
 * Records created this way are ordinary patients and are clearly the product of an
 * explicitly started demo — this is never on by default.
 */
export function startDemoMode(onPatientGenerated?: (p: Patient) => void) {
    if (demoInterval) return;
    // A production device holds real patients, and these would join them as
    // ordinary records (with made-up ABHA numbers) and queue for upload to the
    // district service. The toggle is hidden there too; this is the backstop.
    if (PRODUCTION) {
        toast.error('Demonstration patients are not available in a production build');
        return;
    }

    toast(`${DEPLOYMENT.state.en ? `${DEPLOYMENT.state.en} ` : ''}Rural Public Health Live Demo Mode Activated`, {
        duration: 4000,
        style: { background: '#0E7D6B', color: '#fff', fontWeight: 'bold' },
    });

    const generatePatient = async () => {
        const preset = DEMO_PRESETS[presetIndex % DEMO_PRESETS.length];
        presetIndex++;

        // Around the district's first PHC, in its tehsil and district, as the
        // seeded patients are — not a hard-coded place another district lacks.
        const facilities = getFacilities();
        const home = facilityById(firstFacilityId('PHC', facilities), facilities);
        const baseLat = home?.location.lat ?? 0;
        const baseLng = home?.location.lng ?? 0;

        const patient: Patient = {
            id: `p-demo-${uuidv4().slice(0, 6)}`,
            abhaId: `ABHA-${Math.floor(1000 + Math.random() * 9000)}-${Math.floor(1000 + Math.random() * 9000)}`,
            name: preset.name,
            age: preset.age,
            gender: preset.gender,
            village: preset.village,
            tehsil: home?.tehsil ?? '',
            district: home?.district ?? DEPLOYMENT.district.en,
            state: DEPLOYMENT.state.en,
            vitals: preset.vitals,
            triageStatus: preset.triageStatus,
            triagePriority: preset.triagePriority,
            gps: {
                lat: baseLat + preset.gpsOffset.lat + (Math.random() * 0.004 - 0.002),
                lng: baseLng + preset.gpsOffset.lng + (Math.random() * 0.004 - 0.002),
                accuracy: 10,
            },
            timestamp: new Date().toISOString(),
            isSynced: true,
            chw_name: 'Lakshmi Kale (ASHA)',
            notes: 'Auto-generated via NalamMesh Demonstration Engine',
        };

        await usePatientStore.getState().addPatient(patient);

        if (onPatientGenerated) onPatientGenerated(patient);

        if (patient.triageStatus === 'RED') {
            toast.error(`EMERGENCY: ${patient.name} (${patient.vitals.injuryType})`, {
                duration: 5000,
            });
        } else {
            toast.success(`Live Demo: New ${patient.triageStatus} patient triaged at ${patient.village}`, {
                duration: 3000,
            });
        }
    };

    generatePatient();
    demoInterval = setInterval(generatePatient, 10000);
}

/** Stop demo generation and clear the interval. Safe to call when not running. */
export function stopDemoMode() {
    if (demoInterval) {
        clearInterval(demoInterval);
        demoInterval = null;
        toast('Demo Mode Stopped');
    }
}

/** Whether demo generation is currently active — drives the toggle's state. */
export function isDemoRunning(): boolean {
    return demoInterval !== null;
}
