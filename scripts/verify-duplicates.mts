/**
 * Duplicate-patient detection and the registration desk's search
 * (lib/patients/duplicates.ts).
 *
 *   npm run verify:duplicates
 */
import { likelyDuplicates, namesAlike, normalisePhone, searchPatients } from '../lib/patients/duplicates';
import type { Patient } from '../types/patient';

let failed = 0;
let total = 0;
const check = (label: string, ok: boolean, detail = '') => {
    total += 1;
    if (!ok) failed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : ` — ${detail}`}`);
};

const person = (id: string, name: string, age: number, gender: string, village: string, phone = '', extra: Partial<Patient> = {}): Patient => ({
    id, name, age, gender, village, phone,
    vitals: { spo2: 98, heartRate: 78, injuryType: '' },
    timestamp: '2026-11-01T08:00:00.000Z',
    ...extra,
} as unknown as Patient);

const onFile = [
    person('PAT-A1', 'Sunita Ramesh Pawar', 28, 'female', 'Manchar', '9876543210', { abhaId: '91-1234-5678-9012', updatedAt: '2026-11-05T08:00:00.000Z' }),
    person('PAT-B2', 'Sunita Pawar', 61, 'female', 'Ghodegaon', '9811111111', { updatedAt: '2026-11-09T08:00:00.000Z' }),
    person('PAT-C3', 'Ramesh Pawar', 31, 'male', 'Manchar', '9876543210'),
    person('PAT-D4', 'Mohammed Irfan Shaikh', 45, 'male', 'Narayangaon', '9822222222'),
    person('PAT-E5', 'सुनीता जाधव', 34, 'female', 'मंचर', '9833333333'),
];
const ids = (m: Array<{ patient: Patient }>) => m.map(x => x.patient.id).join();

console.log('1. NAMES AND PHONES');
check('+91 and a leading 0 are the same phone', normalisePhone('+91 98765 43210') === '9876543210' && normalisePhone('09876543210') === '9876543210');
check('a short number is not a phone', normalisePhone('12345') === '');
check('word order does not matter', namesAlike('Pawar Sunita Ramesh', 'Sunita Ramesh Pawar'));
check('a missing middle name still matches', namesAlike('Sunita Pawar', 'Sunita Ramesh Pawar'));
check('a two-letter spelling slip still matches', namesAlike('Mohamad Irfan Shaikh', 'Mohammed Irfan Shaikh'));
check('Devanagari names compare', namesAlike('सुनीता  जाधव', 'सुनीता जाधव'));
check('a shared first name alone is not a match', !namesAlike('Sunita Jadhav', 'Sunita Pawar'));
check('short different names are not a match', !namesAlike('Ravi', 'Raju'));

console.log('\n2. LIKELY DUPLICATES AT REGISTRATION');
check('same person re-registered (name, gender, age, village)', ids(likelyDuplicates({ name: 'sunita pawar', age: 29, gender: 'female', village: 'manchar' }, onFile)) === 'PAT-A1');
check('…and the screen is told what matched', likelyDuplicates({ name: 'sunita pawar', age: 29, gender: 'female', village: 'manchar' }, onFile)[0]?.why === 'NAME_AND_VILLAGE'
    && likelyDuplicates({ name: 'Suneeta', age: 28, gender: 'female', abhaId: '91123456789012' }, onFile)[0]?.why === 'ABHA');
check('same phone and similar name', ids(likelyDuplicates({ name: 'Sunita R Pawar', age: 40, gender: 'female', phone: '+91 9876543210', village: 'Pune' }, onFile)).includes('PAT-A1'));
check('same ABHA number, different spelling', ids(likelyDuplicates({ name: 'Suneeta', age: 28, gender: 'female', abhaId: '91123456789012' }, onFile)) === 'PAT-A1');
check('a child on the household phone is NOT a duplicate of a parent', likelyDuplicates({ name: 'Aarav Pawar', age: 4, gender: 'male', phone: '9876543210', village: 'Manchar' }, onFile).length === 0);
check('same name in another village, 30 years older, is NOT flagged', ids(likelyDuplicates({ name: 'Sunita Pawar', age: 28, gender: 'female', village: 'Manchar' }, onFile)) === 'PAT-A1');
check('a stranger matches nobody', likelyDuplicates({ name: 'Kavita Deshmukh', age: 52, gender: 'female', village: 'Junnar', phone: '9800000000' }, onFile).length === 0);
check('a record is not a duplicate of itself', likelyDuplicates({ name: 'Sunita Ramesh Pawar', age: 28, gender: 'female', village: 'Manchar' }, onFile, 'PAT-A1').length === 0);
check('Devanagari registration matches', ids(likelyDuplicates({ name: 'सुनीता जाधव', age: 35, gender: 'female', village: 'मंचर' }, onFile)) === 'PAT-E5');

console.log('\n3. SEARCH');
check('search by phone', ids(searchPatients('98222', onFile).map(patient => ({ patient }))) === 'PAT-D4');
check('a shared phone returns everyone on it', searchPatients('9876543210', onFile).length === 2);
check('search by name returns every match, latest first', searchPatients('sunita', onFile).map(p => p.id).join() === 'PAT-B2,PAT-A1');
check('search by village', searchPatients('narayangaon', onFile).map(p => p.id).join() === 'PAT-D4');
check('search by record id', searchPatients('pat-c3', onFile).map(p => p.id).join() === 'PAT-C3');
check('search by ABHA digits', searchPatients('5678-9012', onFile).map(p => p.id).join() === 'PAT-A1');
check('one letter searches nothing', searchPatients('s', onFile).length === 0);
// Registered this month, with today's longer ids.
const numbered = [
    person('PAT-9F86D081884C7D65', 'Kavita Rahane', 30, 'female', 'Pemgiri', '9844441001'),
    person('PAT-9F86D081AAAA0000', 'Kavita Gunjal', 44, 'female', 'Pemgiri', '9855555555'),
    person('p-gad-1001', 'Asha Rahane', 52, 'female', 'Pemgiri', '9866666666'),
];
check('a registration number opens one record, with or without its spaces',
    ['9F86 D081 884C 7D65', '9f86d081884c7d65'].every(q => searchPatients(q, numbered).map(p => p.id).join() === 'PAT-9F86D081884C7D65'));
check('part of a number lists every record it fits', searchPatients('9F86 D081', numbered).length === 2);
check('a whole number wins over a phone that ends in the same digits', searchPatients('1001', numbered).map(p => p.id).join() === 'p-gad-1001');
check('an ABHA number typed without its dashes opens one record', searchPatients('91123456789012', onFile).map(p => p.id).join() === 'PAT-A1');

console.log(`\n${total - failed}/${total} duplicate-detection checks passed`);
process.exit(failed ? 1 : 0);
