/**
 * Finding a patient who is already registered.
 *
 * A second record for the same person splits their history: the visit, the
 * high-risk flag and the referral sit on one record while the next clinician
 * opens the other. The registration desk therefore (a) searches by what a
 * patient can actually say — name, phone, village — not only by an id nobody
 * remembers, and (b) is stopped before saving a new record that looks like one
 * already on file, and asked to choose.
 *
 * Deliberately conservative: it only ever *asks*. Two different people can
 * share a name, an age and a village (and a household shares one phone), so
 * the clerk can always answer "different person".
 */

import { recordNumber } from '@/lib/utils/recordNumber';
import type { Patient } from '@/types/patient';

export interface PersonKey {
    name: string;
    age?: number;
    gender?: string;
    phone?: string;
    village?: string;
    abhaId?: string;
}

/** The last ten digits — "+91 98765 43210" and "09876543210" are one phone. */
export function normalisePhone(raw: string | undefined): string {
    const digits = (raw ?? '').replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : '';
}

/** Letters only, any script, one space between words, lower case. */
export function normaliseName(raw: string | undefined): string {
    return (raw ?? '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function editDistance(a: string, b: string): number {
    if (a === b) return 0;
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let diagonal = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const above = prev[j];
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
            diagonal = above;
        }
    }
    return prev[b.length];
}

/**
 * The same name written twice: identical, the same words in another order
 * ("Sunita Ramesh Pawar" / "Pawar Sunita Ramesh"), one a subset of the other
 * with at least two words in common ("Sunita Pawar" / "Sunita Ramesh Pawar"),
 * or a spelling slip of up to two letters in a name of six or more.
 */
export function namesAlike(a: string | undefined, b: string | undefined): boolean {
    const x = normaliseName(a);
    const y = normaliseName(b);
    if (!x || !y) return false;
    if (x === y) return true;
    const xs = x.split(' ');
    const ys = y.split(' ');
    const [small, large] = xs.length <= ys.length ? [xs, ys] : [ys, xs];
    // An initial stands for a word that starts with it ("Sunita R Pawar").
    const present = (word: string) => large.includes(word) || (word.length === 1 && large.some(w => w.startsWith(word)));
    if (small.length >= 2 && small.filter(w => w.length > 1).length >= 2 && small.every(present)) return true;
    const shorter = Math.min(x.length, y.length);
    if (shorter >= 6 && editDistance(x, y) <= 2) return true;
    return false;
}

const sameText = (a: string | undefined, b: string | undefined) => {
    const x = normaliseName(a);
    return x !== '' && x === normaliseName(b);
};

const agesClose = (a: number | undefined, b: number | undefined) =>
    typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 2;

/** What matched. The registration page puts it in words the clerk can check against the person in front of them. */
export type DuplicateReason = 'ABHA' | 'PHONE_AND_NAME' | 'PHONE_AND_AGE' | 'NAME_AND_VILLAGE';

export interface DuplicateMatch {
    patient: Patient;
    why: DuplicateReason;
}

/**
 * Records already on this device that look like the person being registered.
 *
 *   - the same ABHA number;
 *   - the same phone, with a similar name or the same gender and a close age
 *     (a household shares a phone — the phone alone is not a match);
 *   - a similar name, the same gender, an age within two years and the same
 *     village.
 */
export function likelyDuplicates(person: PersonKey, patients: readonly Patient[], excludeId?: string): DuplicateMatch[] {
    const phone = normalisePhone(person.phone);
    const abha = (person.abhaId ?? '').replace(/\D/g, '');
    const matches: DuplicateMatch[] = [];
    for (const p of patients) {
        if (excludeId && p.id === excludeId) continue;
        const alike = namesAlike(person.name, p.name);
        const sameGender = Boolean(person.gender) && person.gender === p.gender;
        const closeAge = agesClose(person.age, p.age);
        if (abha.length >= 14 && (p.abhaId ?? '').replace(/\D/g, '') === abha) {
            matches.push({ patient: p, why: 'ABHA' });
        } else if (phone && normalisePhone(p.phone) === phone && (alike || (sameGender && closeAge))) {
            matches.push({ patient: p, why: alike ? 'PHONE_AND_NAME' : 'PHONE_AND_AGE' });
        } else if (alike && sameGender && closeAge && sameText(person.village, p.village)) {
            matches.push({ patient: p, why: 'NAME_AND_VILLAGE' });
        }
    }
    return matches.slice(0, 5);
}

const compact = (text: string | undefined) => (text ?? '').toLowerCase().replace(/[\s-]+/g, '');

/**
 * The registration desk's search: name, phone, village, ABHA number,
 * registration number or record id. Every match is returned (most recently seen
 * first) — taking the first of three "Sunita Pawar"s is how the wrong record
 * gets opened. A registration or ABHA number typed in full, or a wristband's
 * code, names one person, so then only that record is.
 */
export function searchPatients(query: string, patients: readonly Patient[], limit = 8): Patient[] {
    const text = query.trim().toLowerCase();
    if (text.length < 2) return [];
    const whole = compact(text);
    const named = patients.filter(p => [p.id, recordNumber(p.id), p.abhaId].some(number => compact(number) === whole));
    if (named.length === 1) return named;
    const digits = text.replace(/\D/g, '');
    const name = normaliseName(text);
    const found = patients.filter(p =>
        (name !== '' && normaliseName(p.name).includes(name)) ||
        compact(p.id).includes(whole) ||
        (digits.length >= 4 && (p.phone ?? '').replace(/\D/g, '').includes(digits)) ||
        (digits.length >= 4 && (p.abhaId ?? '').replace(/\D/g, '').includes(digits)) ||
        (name.length >= 3 && normaliseName(p.village).includes(name)),
    );
    const when = (p: Patient) => Date.parse(String(p.updatedAt ?? p.timestamp ?? '')) || 0;
    return [...found].sort((a, b) => when(b) - when(a)).slice(0, limit);
}
