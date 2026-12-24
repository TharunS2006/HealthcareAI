/**
 * Triage regression check — `npm run verify:triage`
 *
 * Guards the four properties the triage engine must never lose. Each was a real defect:
 *
 *   1. ACUITY        every danger sign reaches its expected acuity. Substring-matched
 *                    overrides used to miss shock, hypoglycaemia, bradypnoea and altered
 *                    sensorium entirely.
 *   2. DISCRIMINATION a healthy adult must classify GREEN. A degenerate training set once
 *                    made the network answer RED for every patient, which also made the
 *                    clinical override unreachable (an override may only escalate).
 *   3. DETERMINISM   identical vitals must yield an identical verdict. Run this twice in
 *                    separate processes and diff the output: the network is trained at
 *                    runtime, so reproducibility depends on the seeded dataset and
 *                    initialisers holding.
 *   4. RULES DECIDE  the colour is always the danger-sign rules' colour; the network's
 *                    opinion is reported beside it (modelCheck) and never changes it,
 *                    because measured against the rules it only ever over-triaged. (Earlier:
 *                    `confidence` must describe the class actually returned, never the
 *                    bare argmax of a softmax that a rule then overruled.
 *   5. FALLBACK      with the model unavailable — still training, timed out, or failed on
 *                    a low-end phone — the IPHS rules alone give every case the same
 *                    acuity, and the result says the rules decided.
 *
 * Uses tsx (already a devDependency) rather than a test framework, so it adds no deps.
 */
import type { TriageResult } from '../lib/triage/model';
import type { Vitals } from '../types/patient';

// Dynamic import: lib/ is CJS under this package.json, so named ESM bindings aren't static.
const { classifyTriage, classifyByRules, loadTriageModel } = await import('../lib/triage/model');

const healthy: Vitals = {
    spo2: 98, heartRate: 76, bloodPressure: { systolic: 118, diastolic: 76 },
    temperature: 98.4, respiratoryRate: 16, bloodGlucose: 95,
    consciousness: 'ALERT', injuryType: 'routine check-up',
};

const cases: Array<{ name: string; expect: 'RED' | 'YELLOW' | 'GREEN'; vitals: Vitals }> = [
    { name: 'healthy adult',                  expect: 'GREEN',  vitals: healthy },
    { name: 'SPO2_CRITICAL spo2 86',     expect: 'RED',    vitals: { ...healthy, spo2: 86 } },
    { name: 'TACHYCARDIA_SEVERE hr 148',      expect: 'RED',    vitals: { ...healthy, heartRate: 148 } },
    { name: 'BRADYCARDIA_SEVERE hr 42',       expect: 'RED',    vitals: { ...healthy, heartRate: 42 } },
    { name: 'HYPOTENSION_SHOCK 80/50',       expect: 'RED',    vitals: { ...healthy, bloodPressure: { systolic: 80, diastolic: 50 } } },
    { name: 'HYPERTENSION_SEV 176/104',     expect: 'RED',    vitals: { ...healthy, bloodPressure: { systolic: 176, diastolic: 104 } } },
    { name: 'HYPOGLYCEMIA glu 48',      expect: 'RED',    vitals: { ...healthy, bloodGlucose: 48 } },
    { name: 'HYPERGLYCEMIA_CRIT glu 320',     expect: 'RED',    vitals: { ...healthy, bloodGlucose: 320 } },
    { name: 'RESP_RATE_CRITICAL rr 40',       expect: 'RED',    vitals: { ...healthy, respiratoryRate: 40 } },
    { name: 'RESP_RATE_LOW rr 7',        expect: 'RED',    vitals: { ...healthy, respiratoryRate: 7 } },
    { name: 'CONSCIOUSNESS AVPU=PAIN',   expect: 'RED',    vitals: { ...healthy, consciousness: 'PAIN' } },
    { name: 'HIGH_RISK_MATERNAL 158/98 +hdc', expect: 'RED',    vitals: { ...healthy, isPregnant: true, bloodPressure: { systolic: 158, diastolic: 98 }, injuryType: 'severe headache' } },
    // Children are judged against limits for their age (IMNCI fast breathing, age pulse and BP ranges).
    { name: 'child 18mo fast breathing rr 46', expect: 'YELLOW', vitals: { ...healthy, childAgeMonths: 18, respiratoryRate: 46 } },
    { name: 'child 18mo very fast rr 72',     expect: 'RED',    vitals: { ...healthy, childAgeMonths: 18, respiratoryRate: 72 } },
    { name: 'young infant 1mo rr 64',         expect: 'RED',    vitals: { ...healthy, childAgeMonths: 1, respiratoryRate: 64, heartRate: 150, bloodPressure: { systolic: 75, diastolic: 45 } } },
    { name: 'infant 6mo age-normal vitals',   expect: 'GREEN',  vitals: { ...healthy, childAgeMonths: 6, heartRate: 135, respiratoryRate: 36, bloodPressure: { systolic: 90, diastolic: 55 } } },
    { name: 'child 30mo age-normal vitals',   expect: 'GREEN',  vitals: { ...healthy, childAgeMonths: 30, heartRate: 120, respiratoryRate: 28, bloodPressure: { systolic: 95, diastolic: 60 } } },
    { name: 'child 3y low BP 68/40',          expect: 'RED',    vitals: { ...healthy, childAgeMonths: 36, heartRate: 120, respiratoryRate: 28, bloodPressure: { systolic: 68, diastolic: 40 } } },
    { name: 'HIGH_RISK_PEDIATRIC newborn 0mo spo2 91', expect: 'RED', vitals: { ...healthy, childAgeMonths: 0, spo2: 91 } },
    // 5-17 years: judged on limits for their age, not an adult's (vitalLimits).
    { name: 'child 7y age-normal vitals',     expect: 'GREEN',  vitals: { ...healthy, ageYears: 7, heartRate: 95, respiratoryRate: 22, bloodPressure: { systolic: 100, diastolic: 62 } } },
    { name: 'child 7y hr 128 rr 32 (adult-normal)', expect: 'YELLOW', vitals: { ...healthy, ageYears: 7, heartRate: 128, respiratoryRate: 32, bloodPressure: { systolic: 100, diastolic: 62 } } },
    { name: 'child 7y hr 146',                expect: 'RED',    vitals: { ...healthy, ageYears: 7, heartRate: 146, respiratoryRate: 24, bloodPressure: { systolic: 100, diastolic: 62 } } },
    { name: 'child 7y systolic 80 (adult shock is 85)', expect: 'RED', vitals: { ...healthy, ageYears: 7, heartRate: 100, respiratoryRate: 22, bloodPressure: { systolic: 80, diastolic: 50 } } },
    { name: 'child 9y BP 142/92',             expect: 'RED',    vitals: { ...healthy, ageYears: 9, heartRate: 90, respiratoryRate: 20, bloodPressure: { systolic: 142, diastolic: 92 } } },
    { name: 'adolescent 15y age-normal',      expect: 'GREEN',  vitals: { ...healthy, ageYears: 15, heartRate: 84, respiratoryRate: 18, bloodPressure: { systolic: 112, diastolic: 70 } } },
    { name: 'adolescent 15y BP 134/84',       expect: 'YELLOW', vitals: { ...healthy, ageYears: 15, bloodPressure: { systolic: 134, diastolic: 84 } } },
    { name: 'adolescent 15y systolic 88',     expect: 'RED',    vitals: { ...healthy, ageYears: 15, bloodPressure: { systolic: 88, diastolic: 56 } } },
    { name: 'adult 40y, same limits as before', expect: 'GREEN', vitals: { ...healthy, ageYears: 40 } },
    // A reading that could not be taken is never assumed normal.
    { name: 'adult, SpO2 not measured',       expect: 'YELLOW', vitals: { ...healthy, spo2: 0, notMeasured: ['spo2'] } },
    { name: 'adult, BP and RR not measured',  expect: 'YELLOW', vitals: { spo2: 98, heartRate: 76, consciousness: 'ALERT', injuryType: 'routine check-up', notMeasured: ['bloodPressure', 'respiratoryRate'] } },
    { name: 'adult, BP not measured, hr 150', expect: 'RED',    vitals: { spo2: 98, heartRate: 150, respiratoryRate: 16, consciousness: 'ALERT', injuryType: '' } },
    // Adults: complaint-based danger signs with normal readings.
    { name: 'adult chest pain, normal vitals', expect: 'RED',   vitals: { ...healthy, injuryType: 'chest pain since one hour, sweating' } },
    { name: 'adult ticked stroke signs',      expect: 'RED',    vitals: { ...healthy, injuryType: '', dangerSigns: ['STROKE_SIGNS'] } },
    { name: 'adult snake bite (Hindi)',       expect: 'RED',    vitals: { ...healthy, injuryType: 'सांप ने काटा' } },
    { name: 'adult "no chest pain"',          expect: 'GREEN',  vitals: { ...healthy, injuryType: 'cough 3 days, no chest pain, no breathlessness' } },
    { name: 'SPO2_LOW spo2 93',     expect: 'YELLOW', vitals: { ...healthy, spo2: 93 } },
    { name: 'TACHYCARDIA hr 118',      expect: 'YELLOW', vitals: { ...healthy, heartRate: 118 } },
    { name: 'HYPERTENSION 146/92',      expect: 'YELLOW', vitals: { ...healthy, bloodPressure: { systolic: 146, diastolic: 92 } } },
    { name: 'RESP_RATE_HIGH rr 30',       expect: 'YELLOW', vitals: { ...healthy, respiratoryRate: 30 } },
    { name: 'HIGH_FEVER 103.2 F',     expect: 'YELLOW', vitals: { ...healthy, temperature: 103.2 } },
    { name: 'HYPERGLYCEMIA glu 210',     expect: 'YELLOW', vitals: { ...healthy, bloodGlucose: 210 } },
    { name: 'CONSCIOUSNESS AVPU=VOICE',  expect: 'YELLOW', vitals: { ...healthy, consciousness: 'VOICE' } },
];

let pass = 0;
const failures: string[] = [];
const sources = new Set<string>();

// Trained first: the app gives the network four seconds and then goes on without
// it, and a busy machine takes longer. What is checked here is not its speed.
if (!(await loadTriageModel())) failures.push('the model did not load');

for (const c of cases) {
    const r: TriageResult = await classifyTriage(c.vitals);
    const again: TriageResult = await classifyTriage(c.vitals);

    const problems: string[] = [];
    if (r.status !== c.expect) problems.push(`expected ${c.expect}, got ${r.status}`);
    if (r.status !== again.status || JSON.stringify(r.modelCheck) !== JSON.stringify(again.modelCheck)) problems.push('non-deterministic');
    // The rules decide; the network's opinion may differ but never changes the colour.
    const rules = classifyByRules(c.vitals);
    if (r.status !== rules.status) problems.push(`status ${r.status} differs from the rules' ${rules.status}`);
    if (r.decisionSource !== 'RULE_ENGINE') problems.push(`decision source ${r.decisionSource}`);
    // The network is for complete adult records only.
    const minor = c.vitals.childAgeMonths !== undefined || (c.vitals.ageYears !== undefined && c.vitals.ageYears < 18);
    const incomplete = !(c.vitals.spo2 > 0) || !c.vitals.bloodPressure || !c.vitals.respiratoryRate;
    const off = minor || incomplete;
    if (off ? r.modelCheck.ran : !r.modelCheck.ran) problems.push(off ? 'model check ran for a minor or an incomplete record' : 'model check did not run');
    if (incomplete && !/Not measured/.test(r.reasoning)) problems.push('missing reading not reported');
    if (r.status === 'RED' && r.priority !== 'EMERGENCY') problems.push(`RED but priority ${r.priority}`);

    sources.add(r.decisionSource);
    const ok = problems.length === 0;
    if (ok) pass++;
    else failures.push(`${c.name}: ${problems.join('; ')}`);

    console.log(
        `${ok ? 'PASS' : 'FAIL'} ${c.name.padEnd(28)} -> ${String(r.status).padEnd(6)} ` +
        `${r.decisionSource.padEnd(12)} model ${r.modelCheck.ran ? `${r.modelCheck.status} (${r.modelCheck.agreement})` : 'off'} ` +
        `${r.recommendedFacilityTier.padEnd(3)} ${r.flagsDetected.join(',') || '-'}`
    );
}

// The fallback: on some devices the only triage there is.
let fallbackPass = 0;
for (const c of cases) {
    const r = classifyByRules(c.vitals);
    const problems: string[] = [];
    if (r.status !== c.expect) problems.push(`expected ${c.expect}, got ${r.status}`);
    if (r.decisionSource !== 'RULE_ENGINE') problems.push(`decision source ${r.decisionSource}`);
    if (r.status === 'RED' && r.priority !== 'EMERGENCY') problems.push(`RED but priority ${r.priority}`);
    if (r.modelCheck.ran) problems.push('rules-only result claims a model check');
    sources.add(r.decisionSource);
    if (problems.length === 0) fallbackPass++;
    else failures.push(`rules only — ${c.name}: ${problems.join('; ')}`);
}
console.log(`\nRules alone (model unavailable): ${fallbackPass}/${cases.length} cases at the expected acuity`);

console.log(`\n${pass}/${cases.length} passed · decision paths exercised: ${[...sources].sort().join(', ')}`);
for (const f of failures) console.log(` FAIL ${f}`);

process.exit(failures.length === 0 ? 0 : 1);
