/**
 * The registers a centre keeps, made from what is already on this device, so
 * that a patient entered in the app is not written into a book as well. Set out
 * as the paper ones are: a serial number, the date, who, why, where, and what
 * became of them. app/registers/page.tsx shows one, prints it and saves it as a
 * file for a spreadsheet.
 *
 *   SENT      referrals this centre made
 *   RECEIVED  referrals to this centre, the ones it declined included
 *   ALL       every referral of the district
 *   OPD       every visit registered (only in the full app)
 *
 * A row per referral or visit, in the month it was made, oldest first. Whatever
 * is not known stays a blank or says so. Nothing is filled in for the reader.
 */

import { csvCell } from '@/lib/csv';
import type { Say } from '@/lib/hooks/useSay';
import { reasonWord, referralNumber, reportSourceWord, standingWord, transportWord } from '@/lib/referrals/words';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime, fullDate, shortDate } from '@/lib/utils/time';
import type { Language } from '@/stores/languageStore';
import type { QueueEntry } from '@/types/facility';
import type { Patient, ReferralRecord } from '@/types/patient';

export type RegisterKind = 'SENT' | 'RECEIVED' | 'ALL' | 'OPD';

export interface Register {
    columns: string[];
    rows: { id: string; cells: string[] }[];
}

/** 2026-12, in the device's own time zone. */
export function monthOf(moment: Date | string | number): string {
    const d = new Date(moment);
    return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** This month and the eleven before it, latest first. */
export function recentMonths(now: number): string[] {
    const d = new Date(now);
    return Array.from({ length: 12 }, (_, i) => monthOf(new Date(d.getFullYear(), d.getMonth() - i, 1)));
}

const byDate = (at: (row: never) => unknown) => (a: unknown, b: unknown) => Date.parse(String(at(a as never))) - Date.parse(String(at(b as never)));

const age = (years: number, sex: Patient['gender'], say: Say) =>
    `${years}, ${sex === 'F' ? say('F', 'म', 'स्त्री') : sex === 'M' ? say('M', 'पु', 'पु') : say('Other', 'अन्य', 'इतर')}`;

const when = (at: Date | string, language: Language) => `${fullDate(at, language)}, ${clockTime(at, language)}`;

/** What became of the patient, when, and who said so if the hospital did not record it. */
function outcome(ref: ReferralRecord, say: Say, language: Language): string {
    if (!wf.outcomeKnown(ref) && !wf.needsAnotherFacility(ref)) return say('Not known', 'पता नहीं', 'माहीत नाही');
    const told = wf.tellingReport(ref);
    const at = told ? told.event.at : ref.dischargedAt ?? ref.admittedAt ?? ref.arrivedAt ?? ref.rejectedAt;
    const words = standingWord(ref, language);
    return [at ? `${words}, ${shortDate(at, language)}` : words, told && reportSourceWord(told.report.source, language), told?.report.text].filter(Boolean).join('. ');
}

export function referralRegister(kind: Exclude<RegisterKind, 'OPD'>, data: {
    referrals: readonly ReferralRecord[];
    patients: readonly Patient[];
    facilityId: string | null;
    month: string;
}, say: Say, language: Language): Register {
    const passedOn = (r: ReferralRecord) => r.toFacilityId !== data.facilityId && r.routeHistory?.find(h => h.facilityId === data.facilityId);
    const rows = data.referrals
        .filter(r => monthOf(r.referredAt) === data.month)
        .filter(r => kind === 'ALL' || (kind === 'SENT' ? r.fromFacilityId === data.facilityId : r.toFacilityId === data.facilityId || passedOn(r)))
        .sort(byDate((r: ReferralRecord) => r.referredAt));
    const villages = new Map(data.patients.map(p => [p.id, p.village]));
    const from = (r: ReferralRecord) => centreLabel(r.fromFacilityId, r.fromFacilityName, language);
    const to = (r: ReferralRecord) => centreLabel(r.toFacilityId, r.toFacilityName, language);

    const columns: [string, (r: ReferralRecord) => string][] = [
        [say('Date', 'तारीख़', 'दिनांक'), r => when(r.referredAt, language)],
        [say('Referral No.', 'रेफरल क्र.', 'संदर्भ क्र.'), r => referralNumber(r.id)],
        [say('Name', 'नाम', 'नाव'), r => r.patientName],
        [say('Age, sex', 'आयु, लिंग', 'वय, लिंग'), r => age(r.patientAge, r.patientGender, say)],
        [say('Village', 'गाँव', 'गाव'), r => villages.get(r.patientId) ?? ''],
        [say('Reason for referral', 'रेफर का कारण', 'संदर्भाचे कारण'), r => r.reason],
        ...(kind !== 'SENT' ? [[say('Referred from', 'कहाँ से रेफर', 'कोठून संदर्भित'), from] as [string, (r: ReferralRecord) => string]] : []),
        ...(kind !== 'RECEIVED' ? [[say('Referred to', 'कहाँ रेफर', 'कोठे संदर्भित'), to] as [string, (r: ReferralRecord) => string]] : []),
        ...(kind === 'SENT' ? [[say('Transport', 'वाहन', 'वाहतूक'), (r: ReferralRecord) => transportWord(r.transportMode, language)] as [string, (r: ReferralRecord) => string]] : []),
        [say('Outcome', 'परिणाम', 'परिणाम'), r => {
            const declined = kind === 'RECEIVED' && passedOn(r);
            return declined ? `${say('Not taken here', 'यहाँ नहीं लिया गया', 'येथे घेतले नाही')}: ${reasonWord(declined.code, language)}` : outcome(r, say, language);
        }],
    ];
    return {
        columns: [say('No.', 'क्र.', 'क्र.'), ...columns.map(([name]) => name)],
        rows: rows.map((r, i) => ({ id: r.id, cells: [String(i + 1), ...columns.map(([, cell]) => cell(r))] })),
    };
}

export function opdRegister(data: {
    visits: readonly QueueEntry[];
    patients: readonly Patient[];
    referrals: readonly ReferralRecord[];
    facilityId: string | null;
    month: string;
}, say: Say, language: Language): Register {
    const visits = data.visits
        .filter(v => v.facilityId === data.facilityId && monthOf(v.registeredAt) === data.month)
        .sort(byDate((v: QueueEntry) => v.registeredAt));
    const people = new Map(data.patients.map(p => [p.id, p]));
    const sameDay = (a: Date | string, b: Date | string) => new Date(a).toDateString() === new Date(b).toDateString();
    return {
        columns: [
            say('No.', 'क्र.', 'क्र.'), say('Date', 'तारीख़', 'दिनांक'), say('Token', 'टोकन', 'टोकन'), say('Name', 'नाम', 'नाव'), say('Age, sex', 'आयु, लिंग', 'वय, लिंग'),
            say('Village', 'गाँव', 'गाव'), say('Phone number', 'फ़ोन नंबर', 'फोन क्रमांक'), say('ABHA number', 'ABHA नंबर', 'ABHA क्रमांक'),
            say('Complaint', 'शिकायत', 'तक्रार'), say('Referred to', 'कहाँ रेफर', 'कोठे संदर्भित'),
        ],
        rows: visits.map((v, i) => {
            const person = people.get(v.patientId);
            const sent = data.referrals.find(r => r.patientId === v.patientId && r.fromFacilityId === v.facilityId && sameDay(r.referredAt, v.registeredAt));
            return {
                id: v.id,
                cells: [
                    String(i + 1), when(v.registeredAt, language), v.tokenNumber, v.patientName, age(v.patientAge, v.patientGender, say),
                    person?.village ?? '', person?.phone ?? '', person?.abhaId ?? '',
                    v.chiefComplaint, sent ? centreLabel(sent.toFacilityId, sent.toFacilityName, language) : '',
                ],
            };
        }),
    };
}

/** For a spreadsheet. The mark at the start tells Excel that the text is UTF-8, or it breaks Marathi and Hindi. */
export function registerCsv(register: Register): string {
    return `\ufeff${[register.columns, ...register.rows.map(r => r.cells)].map(line => line.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
