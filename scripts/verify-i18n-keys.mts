/**
 * Interface-text key coverage — `npm run verify:i18n-keys`
 *
 * Checks both halves of the i18n system:
 *   lib/i18n.ts        DICTIONARY (navigation, OPD, citizen pages)
 *   lib/i18n.staff.ts  STAFF_TEXT (staff screens: referrals, pre-arrival board,
 *                      ANM dashboard, patient record, teleconsult, facility
 *                      resources, administration, audit, data inspector)
 *
 *   1. COMPLETE      every STAFF_TEXT key has non-empty en, hi and mr text
 *   2. PLACEHOLDERS  the {name} placeholders are the same set in en, hi and mr
 *   3. TRANSLATED    hi and mr are Devanagari text, not English copied across
 *   4. DICTIONARY    DICTIONARY.en / .hi / .mr carry exactly the same keys, none empty
 *   5. USED KEYS     every tx('…') / staffT('…') key used in app/ and components/ exists
 *   6. REVIEW STATE  STAFF_TEXT_REVIEW is DRAFT, or REVIEWED with reviewer and date;
 *                    while DRAFT the number of unreviewed hi/mr strings is printed
 *   7. LOOKUP        staffT fills placeholders and falls back to English, never another language
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
const list = (xs: string[], n = 8) => xs.slice(0, n).join(', ') + (xs.length > n ? ` … (+${xs.length - n} more)` : '');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LANGS = ['en', 'hi', 'mr'] as const;

const staff = await import('../lib/i18n.staff');
const { STAFF_TEXT, STAFF_TEXT_REVIEW, staffT } = staff;
const entries = Object.entries(STAFF_TEXT as Record<string, Record<string, unknown>>);

// 1. COMPLETE
const incomplete = entries
    .filter(([, e]) => LANGS.some(l => typeof e[l] !== 'string' || !(e[l] as string).trim()))
    .map(([k]) => k);
check(`staff text: all ${entries.length} keys have en, hi and mr`, incomplete.length === 0, list(incomplete));

// 2. PLACEHOLDERS
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
const badPlaceholders = entries
    .filter(([, e]) => typeof e.en === 'string' && LANGS.some(l => typeof e[l] === 'string' && placeholders(e[l] as string) !== placeholders(e.en as string)))
    .map(([k]) => k);
check('staff text: placeholders match across en, hi and mr', badPlaceholders.length === 0, list(badPlaceholders));

// 3. TRANSLATED — hi/mr must contain Devanagari and must not be the English text.
const DEVANAGARI = /[ऀ-ॿ]/;
const untranslated: string[] = [];
for (const [k, e] of entries) {
    for (const l of ['hi', 'mr'] as const) {
        const v = e[l];
        if (typeof v !== 'string' || !v.trim()) continue; // reported by COMPLETE
        if (!DEVANAGARI.test(v) || v === e.en) untranslated.push(`${k}.${l}`);
    }
}
check('staff text: hi and mr are Devanagari, not English copied across', untranslated.length === 0, list(untranslated));

// 4. DICTIONARY
try {
    const { DICTIONARY } = await import('../lib/i18n');
    const dict = DICTIONARY as Record<string, Record<string, unknown>>;
    const en = Object.keys(dict.en ?? {});
    for (const l of ['hi', 'mr'] as const) {
        const keys = new Set(Object.keys(dict[l] ?? {}));
        const missing = en.filter(k => !keys.has(k));
        const extra = [...keys].filter(k => !(k in (dict.en ?? {})));
        check(`dictionary: ${l} has every en key (${en.length})`, missing.length === 0, list(missing));
        check(`dictionary: ${l} has no key that en lacks`, extra.length === 0, list(extra));
    }
    const empty = LANGS.flatMap(l => Object.entries(dict[l] ?? {}).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => `${l}.${k}`));
    check('dictionary: no empty values', empty.length === 0, list(empty));
} catch (err) {
    check('dictionary: lib/i18n.ts loads', false, String(err));
}

// 5. USED KEYS
function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
        else if (/\.(tsx?|mts)$/.test(name)) out.push(p);
    }
    return out;
}
const files = ['app', 'components'].flatMap(d => sourceFiles(join(ROOT, d)));
const unknownKeys: string[] = [];
let used = 0;
const usedKeys = new Set<string>();
for (const f of files) {
    const src = readFileSync(f, 'utf8');
    if (!/useStaffText|staffText|staffT\b/.test(src)) continue;
    for (const m of src.matchAll(/\b(?:tx|staffT)\(\s*'([\w.]+)'/g)) {
        used += 1;
        usedKeys.add(m[1]);
        if (!(m[1] in STAFF_TEXT)) unknownKeys.push(`${relative(ROOT, f)}: ${m[1]}`);
    }
}
check(`used keys: all ${used} literal tx()/staffT() lookups name an existing key`, unknownKeys.length === 0, list(unknownKeys));
check('used keys: the staff screens actually use the staff text', usedKeys.size > 100, `${usedKeys.size} distinct keys found`);

// 6. REVIEW STATE
const review = STAFF_TEXT_REVIEW as { status: string; reviewedBy: string | null; reviewedOn: string | null };
check(
    'review state: DRAFT, or REVIEWED with reviewer and date',
    review.status === 'DRAFT' || (review.status === 'REVIEWED' && !!review.reviewedBy && !!review.reviewedOn),
    `status=${review.status} reviewedBy=${review.reviewedBy} reviewedOn=${review.reviewedOn}`,
);
if (review.status === 'DRAFT') {
    console.log(` NOTE ${entries.length * 2} Hindi/Marathi staff strings (${entries.length} keys × hi, mr) are UNREVIEWED drafts — language-cell review required before use`);
}

// 7. LOOKUP
const someKey = entries.find(([, e]) => typeof e.en === 'string' && /\{\w+\}/.test(e.en as string));
if (someKey) {
    const [k, e] = someKey;
    const names = [...(e.en as string).matchAll(/\{(\w+)\}/g)].map(m => m[1]);
    const vars = Object.fromEntries(names.map(n => [n, 'X7']));
    const out = staffT(k as never, 'hi', vars);
    check('lookup: placeholders are filled', !/\{\w+\}/.test(out) && out.includes('X7'), out);
}
const first = entries[0];
check('lookup: an unknown language falls back to English', staffT(first[0] as never, 'xx' as never) === first[1].en);
check('lookup: an unknown key returns the key, not another language', staffT('no.such.key' as never, 'mr') === 'no.such.key');

console.log(failures === 0 ? '\nverify:i18n-keys — all checks passed' : `\nverify:i18n-keys — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
