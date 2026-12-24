/**
 * Sample patients for a presentation on the evaluation build: one arrives every
 * ten seconds, from a fixed list, so a walkthrough can be repeated. Never on by
 * itself, and refused in a production build. They live near the facilities of
 * the demonstration district; on another district's list, near its first PHC.
 */

import { v4 as uuidv4 } from 'uuid';
import toast from 'react-hot-toast';
import { levelWord } from '@/components/ui/Tag';
import { DEPLOYMENT } from '@/lib/config/deployment';
import { PRODUCTION } from '@/lib/config/mode';
import { placeOf } from '@/lib/data/levels';
import { facilityById, firstFacilityId, getFacilities } from '@/lib/facilities/directory';
import { sayNow } from '@/lib/hooks/useSay';
import { usePatientStore } from '@/stores/patientStore';
import type { Patient } from '@/types/patient';

let demoInterval: NodeJS.Timeout | null = null;

type Sample = Pick<Patient, 'name' | 'age' | 'gender' | 'village' | 'triageStatus' | 'triagePriority' | 'vitals'>;

const SAMPLES: Sample[] = [
    {
        name: 'Savita Rama Wakchaure',
        age: 24,
        gender: 'F',
        village: 'Pemgiri',
        triageStatus: 'RED',
        triagePriority: 'EMERGENCY',
        vitals: {
            spo2: 92,
            heartRate: 118,
            bloodPressure: { systolic: 165, diastolic: 108 },
            temperature: 99.4,
            consciousness: 'ALERT',
            isPregnant: true,
            gestationalWeeks: 34,
            injuryType: 'Pregnant, 34 weeks. Severe headache, blurred vision',
        },
    },
    {
        name: 'Bandu Soma Thorat',
        age: 48,
        gender: 'M',
        village: 'Sawargaon Ghule',
        triageStatus: 'YELLOW',
        triagePriority: 'URGENT',
        vitals: {
            spo2: 95,
            heartRate: 92,
            bloodPressure: { systolic: 146, diastolic: 92 },
            bloodGlucose: 240,
            temperature: 101.2,
            consciousness: 'ALERT',
            injuryType: 'Sickle cell disease, joint pain and fever since yesterday',
        },
    },
    {
        name: 'Anaya Radha Kedar',
        age: 2,
        gender: 'F',
        village: 'Jawale Baleshwar',
        triageStatus: 'RED',
        triagePriority: 'EMERGENCY',
        vitals: {
            spo2: 89,
            heartRate: 145,
            bloodPressure: { systolic: 80, diastolic: 50 },
            respiratoryRate: 52,
            temperature: 103.0,
            consciousness: 'ALERT',
            childAgeMonths: 24,
            injuryType: 'Fever and cough, chest indrawing, very thin, not feeding',
        },
    },
    {
        name: 'Ganesh Devrao Bhalerao',
        age: 38,
        gender: 'M',
        village: 'Dhandarphal',
        triageStatus: 'GREEN',
        triagePriority: 'ROUTINE',
        vitals: {
            spo2: 98,
            heartRate: 74,
            bloodPressure: { systolic: 120, diastolic: 80 },
            temperature: 98.6,
            consciousness: 'ALERT',
            injuryType: 'Came for BP and sugar check',
        },
    },
];

let next = 0;

export function startDemoMode(onPatientGenerated?: (p: Patient) => void) {
    if (demoInterval) return;
    // A production device holds real patients, and these would join them as
    // ordinary records and queue for upload to the district service. The button
    // is hidden there too; this is the backstop.
    if (PRODUCTION) {
        toast.error(sayNow('Sample patients are not part of this build', 'इस संस्करण में नमूना मरीज़ नहीं हैं', 'या आवृत्तीत नमुना रुग्ण नाहीत'));
        return;
    }

    toast(sayNow('Sample patients: one every 10 seconds', 'नमूना मरीज़: हर 10 सेकंड में एक', 'नमुना रुग्ण: दर 10 सेकंदांनी एक'));

    const addPatient = async () => {
        const sample = SAMPLES[next % SAMPLES.length];
        // Within a few hundred metres of the health centre in the patient's village.
        const facilities = getFacilities();
        const near = facilities.find(f => placeOf(f, 'en') === sample.village);
        const home = near ?? facilityById(firstFacilityId('PHC', facilities), facilities);
        const { lat, lng } = home?.location ?? { lat: 0, lng: 0 };
        next++;
        const digits = () => Math.floor(1000 + Math.random() * 9000);
        const patient: Patient = {
            ...sample,
            id: `p-demo-${uuidv4().slice(0, 6)}`,
            abhaId: `91-${digits()}-${digits()}-${digits()}`,
            village: near ? sample.village : home?.tehsil ?? '',
            tehsil: home?.tehsil ?? '',
            district: home?.district ?? DEPLOYMENT.district.en,
            state: DEPLOYMENT.state.en,
            gps: {
                lat: lat + (Math.random() * 0.004 - 0.002),
                lng: lng + (Math.random() * 0.004 - 0.002),
                accuracy: 10,
            },
            timestamp: new Date().toISOString(),
            isSynced: true,
            chw_name: 'Lakshmi Kale (ASHA)',
            notes: 'A sample patient made for a demonstration',
        };

        await usePatientStore.getState().addPatient(patient);
        onPatientGenerated?.(patient);

        const message = `${patient.name}, ${patient.village}: ${levelWord(patient.triageStatus, sayNow)}`;
        if (patient.triageStatus === 'RED') toast.error(message, { duration: 5000 });
        else toast(message, { duration: 3000 });
    };

    void addPatient();
    demoInterval = setInterval(() => void addPatient(), 10000);
}

/** Stop the arrivals. Safe to call when none are running. */
export function stopDemoMode() {
    if (!demoInterval) return;
    clearInterval(demoInterval);
    demoInterval = null;
    toast(sayNow('Sample patients stopped', 'नमूना मरीज़ बंद किए गए', 'नमुना रुग्ण थांबवले'));
}

export function isDemoRunning(): boolean {
    return demoInterval !== null;
}
