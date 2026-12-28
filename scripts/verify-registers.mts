/**
 * Writing a patient down once — `npm run verify:registers`
 *
 *   1. CARD      the QR code on an ABHA card fills the form, and what is not an
 *                ABHA card, or is not understood, fills nothing
 *   2. REGISTER  a month's referrals as the centre's own book has them, with
 *                what became of each patient and "Not known" where nobody has said
 *   3. FILE      a spreadsheet opens it, in Marathi too, and runs nothing in it
 */

import './full-scope.mts';
import { ageFrom, readAbhaCard } from '../lib/patients/abhaCard';
import { monthOf, opdRegister, recentMonths, referralRegister, registerCsv } from '../lib/registers';
import * as wf from '../lib/referrals/workflow';
import { SEED_USERS } from '../lib/auth/users';
import { FACILITY_NETWORK } from '../lib/data/facilities';
import type { QueueEntry } from '../types/facility';
import type { Patient, ReferralRecord } from '../types/patient';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
    if (!ok) failures += 1;
    console.log(` ${ok ? 'PASS' : 'FAIL'} ${label}${ok || !detail ? '' : `: ${detail}`}`);
}
const today = new Date(2026, 11, 28);

console.log('\n1. CARD');
{
    const card = readAbhaCard(JSON.stringify({ hidn: '91-1234-5678-9012', hid: 'savita@abdm', name: '  Savita   Phatangare ', gender: 'F', dob: '14/08/2000', mobile: '+91 98220 12345', district_name: 'Gadchiroli' }), today);
    check('name, age, sex, number and phone', JSON.stringify(card) === JSON.stringify({ name: 'Savita Phatangare', age: 26, gender: 'F', abhaNumber: '91-1234-5678-9012', phone: '9822012345' }), JSON.stringify(card));
    check('the other spelling of the same fields', readAbhaCard('{"abhaNumber":"91123456789012","Full Name":"Ravi","yearOfBirth":"1980","sex":"Male"}', today)?.gender === 'M');
    const older = readAbhaCard('{"hid":"ravi@abdm","name":"Ravi","dob":"-","mobile":"12345"}', today);
    check('what is missing or wrong is left for the worker', older?.name === 'Ravi' && !('age' in older) && !('phone' in older) && !('gender' in older) && !('abhaNumber' in older), JSON.stringify(older));
    for (const [what, text] of [['a web address', 'https://example.org'], ['a referral slip', 'NMR1:{"a":1}'], ['other JSON with a name in it', '{"name":"Parcel 12","weight":3}'], ['a list', '[1,2]'], ['null', 'null'], ['a number', '12'], ['a very long code', JSON.stringify({ hidn: '91123456789012', name: 'x'.repeat(5000) })]])
        check(`${what} is not an ABHA card`, readAbhaCard(text, today) === null);
    check('a birthday still to come this year is not counted', ageFrom('29/12/2000', today) === 25 && ageFrom('28/12/2000', today) === 26 && ageFrom('2000-12-28', today) === 26);
    check('an impossible date of birth gives no age', [ageFrom('14/13/2000', today), ageFrom('01/01/2030', today), ageFrom('01/01/1800', today), ageFrom('last year', today), ageFrom('', today)].every(a => a === undefined));
}

const say = (en: string) => en;
const inMarathi = (_en: string, _hi: string, mr: string) => mr;
const user = (id: string) => {
    const u = SEED_USERS.find(x => x.id === id)!;
    return { userId: u.id, name: u.name, role: u.role, facilityId: u.facilityId, facilityName: FACILITY_NETWORK.find(f => f.id === u.facilityId)?.name ?? '' };
};
const place = (id: string) => FACILITY_NETWORK.find(f => f.id === id)!;
const SC = 'sc-kothi';
const PHC = 'phc-bhamragad';
const CHC = FACILITY_NETWORK.find(f => f.type === 'CHC')!.id;
const at = (day: number, hour = 10) => new Date(2026, 11, day, hour).toISOString();
let serial = 0;
function act(ref: ReferralRecord, action: string, by: string, when: string, extra: object = {}): ReferralRecord {
    serial += 1;
    const done = wf.applyAction(ref, { action, actor: user(by), at: when, eventId: `e${serial}`, ...extra } as Parameters<typeof wf.applyAction>[1]);
    if (!done.ok) throw new Error(`${action}: ${JSON.stringify(done)}`);
    return done.referral;
}
function sent(name: string, day: number, priority: 'EMERGENCY' | 'ROUTINE' = 'ROUTINE', month = 11): ReferralRecord {
    serial += 1;
    const when = new Date(2026, month, day, 10).toISOString();
    const made = wf.createReferral({
        id: `REF-2612${String(day).padStart(2, '0')}-${String(serial).padStart(10, '0')}`, eventId: `c${serial}`, at: when,
        patient: { id: `PAT-${name}`, name, age: 26, gender: 'F' }, from: place(SC), to: place(PHC),
        reason: 'Severe anaemia', priority, transportMode: 'AMBULANCE_108',
    }, user('u-anm-kothi'));
    if (!made.ok) throw new Error(JSON.stringify(made));
    return act(made.referral, 'SEND', 'u-anm-kothi', when, { sentVia: 'RELAY' });
}

console.log('\n2. REGISTER');
const patients = [{ id: 'PAT-Asha', village: 'Kothi', phone: '9822012345', abhaId: '91-1234-5678-9012' }] as unknown as Patient[];
{
    const silent = sent('Asha', 20, 'EMERGENCY');
    const phoned = act(sent('Bharati', 5), 'REPORT', 'u-anm-kothi', at(6), { report: { code: 'ADMITTED', source: 'FAMILY', text: 'two units of blood' } });
    const lastMonth = sent('Chhaya', 30, 'ROUTINE', 10);
    const declined = act(act(act(sent('Durga', 12), 'OPEN', 'u-mo-bhamragad', at(12, 11)), 'REJECT', 'u-mo-bhamragad', at(12, 12), { reject: { code: 'NO_BED' } }), 'REROUTE', 'u-anm-kothi', at(12, 13), { reroute: { id: CHC, name: place(CHC).name, type: 'CHC' } });
    const referrals = [silent, phoned, lastMonth, declined];
    const make = (kind: 'SENT' | 'RECEIVED' | 'ALL', facilityId: string | null, month = '2026-12') => referralRegister(kind, { referrals, patients, facilityId, month }, say, 'en');
    const cell = (r: ReturnType<typeof make>, name: string, column: string) => r.rows.find(x => x.cells.includes(name))?.cells[r.columns.indexOf(column)];

    const book = make('SENT', SC);
    check('one line per referral of the month, oldest first, numbered', book.rows.map(r => `${r.cells[0]} ${r.cells[3]}`).join() === '1 Bharati,2 Durga,3 Asha', book.rows.map(r => r.cells.join('|')).join('\n'));
    check('as many cells as columns, and no column named twice', book.rows.every(r => r.cells.length === book.columns.length) && new Set(book.columns).size === book.columns.length);
    check('last month has its own', make('SENT', SC, '2026-11').rows.map(r => r.cells[3]).join() === 'Chhaya');
    check('the village comes from the patient\'s record, and is blank where there is none', cell(book, 'Asha', 'Village') === 'Kothi' && cell(book, 'Bharati', 'Village') === '');
    check('nobody has said what happened: "Not known"', cell(book, 'Asha', 'Outcome') === 'Not known', cell(book, 'Asha', 'Outcome'));
    const told = cell(book, 'Bharati', 'Outcome')!;
    check('what the family said is there with the date and who said it', /^Admitted, 6 Dec\. .*family.*\. two units of blood$/i.test(told), told);
    const received = make('RECEIVED', PHC);
    check('the hospital\'s book has those it sent on, with its own reason', /^Not taken here: .*bed/i.test(cell(received, 'Durga', 'Outcome') ?? ''), cell(received, 'Durga', 'Outcome'));
    check('the next hospital\'s book has them as its own', make('RECEIVED', CHC).rows.length === 1 && cell(make('RECEIVED', CHC), 'Durga', 'Outcome') === 'Not known');
    check('another centre\'s book has none of them', make('SENT', CHC).rows.length === 0 && make('RECEIVED', SC).rows.length === 0);
    check('the district\'s has them all', make('ALL', null).rows.length === 3 && make('ALL', null).columns.includes('Referred from') && make('ALL', null).columns.includes('Referred to'));

    const visits = [
        { id: 'q1', patientId: 'PAT-Asha', patientName: 'Asha', patientAge: 26, patientGender: 'F', tokenNumber: 'A-1', facilityId: SC, registeredAt: at(20, 9), chiefComplaint: 'Breathless' },
        { id: 'q2', patientId: 'PAT-Esha', patientName: 'Esha', patientAge: 40, patientGender: 'F', tokenNumber: 'A-2', facilityId: PHC, registeredAt: at(20, 9), chiefComplaint: 'Fever' },
    ] as unknown as QueueEntry[];
    const opd = opdRegister({ visits, patients, referrals, facilityId: SC, month: '2026-12' }, say, 'en');
    check('the OPD register: this centre\'s visits, and where the patient was referred that day', opd.rows.length === 1 && cell(opd, 'Asha', 'Phone number') === '9822012345' && Boolean(cell(opd, 'Asha', 'Referred to')), opd.rows.map(r => r.cells.join('|')).join());
    check('twelve months to choose from, across the new year', recentMonths(new Date(2027, 0, 31).getTime()).slice(0, 3).join() === '2027-01,2026-12,2026-11' && recentMonths(today.getTime()).length === 12);
    check('a broken date is in no month', monthOf('') === '');

    console.log('\n3. FILE');
    const trap = { ...silent, patientName: '=HYPERLINK("http://bad.example")' };
    const csv = registerCsv(referralRegister('SENT', { referrals: [trap, phoned], patients, facilityId: SC, month: '2026-12' }, inMarathi, 'mr'));
    check('starts with the mark Excel needs for Devanagari', csv.startsWith('\ufeffक्र.,'));
    check('a formula in a name is text', csv.includes(`"'=HYPERLINK(""http://bad.example"")"`), csv);
    check('one line each, and the headings', csv.trim().split('\r\n').length === 3);
}

console.log(failures ? `\nregisters: ${failures} failed` : '\nregisters: all checks passed');
process.exit(failures ? 1 : 0);
