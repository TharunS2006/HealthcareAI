/**
 * The QR code on a patient's ABHA card: their name, age, sex and ABHA number,
 * so that a worker does not type again what is printed on the card.
 *
 * The code is JSON. No official description of it is published; the names below
 * are those seen on real cards and in the ABDM developers' forum
 * (devforum.abdm.gov.in), so several spellings are accepted and whatever is not
 * understood is left out for the worker to fill. Nothing in it is signed:
 * anybody can print one. It fills a form that the worker checks with the
 * patient, and proves nothing about who they are.
 */

export interface AbhaCard {
    name?: string;
    /** Completed years today. */
    age?: number;
    gender?: 'M' | 'F' | 'O';
    /** 14 digits, written 12-3456-7890-1234. */
    abhaNumber?: string;
    /** Ten digits. */
    phone?: string;
}

const MAX_CODE = 4000;

/** The first of these keys that holds text or a number, tidied. */
function field(card: Record<string, unknown>, keys: string[]): string {
    for (const key of keys) {
        const value = card[key];
        // eslint-disable-next-line no-control-regex
        const text = typeof value === 'string' || typeof value === 'number' ? String(value).replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : '';
        if (text && text !== '-') return text;
    }
    return '';
}

/** Completed years from 14/08/1998, 14-8-1998, 1998-08-14 or 1998 alone. */
export function ageFrom(born: string, today: Date): number | undefined {
    const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(born);
    const yearFirst = /^(\d{4})(?:[/.-](\d{1,2})[/.-](\d{1,2}))?$/.exec(born);
    const [year, month, day] = (dayFirst ? [dayFirst[3], dayFirst[2], dayFirst[1]] : yearFirst ? yearFirst.slice(1) : []).map(Number);
    if (!year) return undefined;
    // With the year only, the age is what it is at the end of this year at most.
    const birthday = month && day ? new Date(today.getFullYear(), month - 1, day) : new Date(today.getFullYear(), 0, 1);
    if (month && (month > 12 || day > 31)) return undefined;
    const age = today.getFullYear() - year - (birthday > today ? 1 : 0);
    return age >= 0 && age <= 120 ? age : undefined;
}

/** What the card says, or null when the code is not an ABHA card's. */
export function readAbhaCard(text: string, today = new Date()): AbhaCard | null {
    let parsed: unknown;
    try {
        parsed = text.length <= MAX_CODE ? JSON.parse(text) : null;
    } catch {
        return null;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const card = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key.toLowerCase().replace(/[\s_]/g, ''), value]));
    const number = field(card, ['hidn', 'abhanumber', 'healthidnumber']).replace(/\D/g, '');
    const address = field(card, ['hid', 'phr', 'abhaaddress', 'healthid']);
    // Some other JSON, a delivery label say, may have a name in it.
    if (number.length !== 14 && !/^[\w.]+@\w+$/.test(address)) return null;
    const sex = field(card, ['gender', 'sex']).toUpperCase();
    const phone = field(card, ['mobile', 'phone', 'mobilenumber']).replace(/\D/g, '').slice(-10);
    const age = ageFrom(field(card, ['dob', 'dateofbirth', 'yearofbirth', 'yob']), today);
    const name = field(card, ['name', 'fullname']).slice(0, 80);
    return {
        ...(name ? { name } : {}),
        ...(age !== undefined ? { age } : {}),
        ...(/^(M|MALE)$/.test(sex) ? { gender: 'M' as const } : /^(F|FEMALE)$/.test(sex) ? { gender: 'F' as const } : /^(O|T|OTHER|TRANSGENDER)$/.test(sex) ? { gender: 'O' as const } : {}),
        ...(number.length === 14 ? { abhaNumber: number.replace(/^(\d{2})(\d{4})(\d{4})(\d{4})$/, '$1-$2-$3-$4') } : {}),
        ...(/^[6-9]\d{9}$/.test(phone) ? { phone } : {}),
    };
}
