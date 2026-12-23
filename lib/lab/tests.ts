/**
 * The tests a worker can order, which levels of centre do them, and how long
 * the result takes. A reference list for this district: the page asks staff to
 * confirm with the lab before sending a patient.
 */

import { roadDistanceKm } from '@/lib/analytics/facilityMetrics';
import { facilitiesInUse, getFacilities } from '@/lib/facilities/directory';
import type { Language } from '@/stores/languageStore';
import type { DiagnosticOrder, Facility } from '@/types/facility';

type Words = Record<Language, string>;

export interface LabTest {
    code: string;
    name: Words;
    category: DiagnosticOrder['category'];
    /** The levels of centre that do the test. */
    doneAt: Facility['type'][];
    takes: Words;
    /** Levels that only take the sample and send it on. */
    sampleAt?: Facility['type'][];
}

const minutes = (n: number): Words => ({ en: `${n} min`, hi: `${n} मिनट`, mr: `${n} मिनिटे` });

export const LAB_TESTS: readonly LabTest[] = [
    { code: 'MALARIA_RDT', name: { en: 'Malaria rapid test (Pf/Pv)', hi: 'मलेरिया रैपिड टेस्ट (Pf/Pv)', mr: 'मलेरिया जलद चाचणी (Pf/Pv)' }, category: 'Rapid Test', doneAt: ['SC', 'PHC', 'CHC', 'SDH', 'DH'], takes: minutes(15) },
    { code: 'URINE_ALBUMIN', name: { en: 'Urine albumin (dipstick)', hi: 'पेशाब में एल्ब्यूमिन (डिपस्टिक)', mr: 'लघवीतील अल्ब्युमिन (डिपस्टिक)' }, category: 'Urine', doneAt: ['SC', 'PHC', 'CHC', 'SDH', 'DH'], takes: minutes(5) },
    { code: 'SICKLE_CELL', name: { en: 'Sickle cell test', hi: 'सिकल सेल जाँच', mr: 'सिकलसेल चाचणी' }, category: 'Hematology', doneAt: ['PHC', 'CHC', 'SDH', 'DH'], takes: minutes(45) },
    { code: 'HBA1C', name: { en: 'HbA1c and fasting blood sugar', hi: 'HbA1c और ख़ाली पेट शुगर', mr: 'HbA1c आणि उपाशीपोटी साखर' }, category: 'Biochemistry', doneAt: ['PHC', 'CHC', 'SDH', 'DH'], takes: { en: '1 hour', hi: '1 घंटा', mr: '1 तास' } },
    { code: 'ECG_DIGITAL', name: { en: '12-lead ECG', hi: '12-लीड ईसीजी', mr: '12-लीड ईसीजी' }, category: 'Biochemistry', doneAt: ['PHC', 'CHC', 'SDH', 'DH'], takes: minutes(10) },
    { code: 'CBC', name: { en: 'Complete blood count (CBC)', hi: 'संपूर्ण रक्त गणना (CBC)', mr: 'संपूर्ण रक्त गणना (CBC)' }, category: 'Hematology', doneAt: ['CHC', 'SDH', 'DH'], takes: { en: '3 hours', hi: '3 घंटे', mr: '3 तास' } },
    { code: 'USG_OBSTETRIC', name: { en: 'Pregnancy ultrasound', hi: 'गर्भावस्था की सोनोग्राफी', mr: 'गरोदरपणातील सोनोग्राफी' }, category: 'Radiology', doneAt: ['SDH', 'DH'], takes: { en: 'Same day', hi: 'उसी दिन', mr: 'त्याच दिवशी' } },
    { code: 'SPUTUM_AFB', name: { en: 'Sputum test for TB (AFB or CBNAAT)', hi: 'TB के लिए बलगम जाँच (AFB या CBNAAT)', mr: 'TB साठी थुंकी तपासणी (AFB किंवा CBNAAT)' }, category: 'Microbiology/Sputum', doneAt: ['DH'], sampleAt: ['PHC', 'CHC', 'SDH'], takes: { en: '24 hours', hi: '24 घंटे', mr: '24 तास' } },
];

/** An order keeps the English name, so that every centre reads the same one; a test from the list shows in the reader's language. */
export function testName(name: string, language: Language): string {
    return LAB_TESTS.find(t => t.name.en === name)?.name[language] ?? name;
}

/** Where someone at this centre gets the test done: here, or the nearest centre that does it. A component passes the list from useFacilities(). */
export function nearestLab(test: LabTest, from: Facility | undefined, facilities: readonly Facility[] = getFacilities()): { facility: Facility | undefined; km: number; here: boolean } {
    if (from && test.doneAt.includes(from.type)) return { facility: from, km: 0, here: true };
    const options = facilitiesInUse(facilities)
        .filter(f => test.doneAt.includes(f.type))
        .map(f => ({ facility: f, km: from ? roadDistanceKm(from.location, f.location) : 0 }))
        .sort((a, b) => a.km - b.km);
    return { facility: options[0]?.facility, km: options[0]?.km ?? 0, here: false };
}
