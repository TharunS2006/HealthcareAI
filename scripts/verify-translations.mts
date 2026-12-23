/**
 * Every text on the screens, in the three languages — `npm run verify:translations`
 *
 * A text is written with its Hindi and Marathi beside the English: as
 * say(en, hi, mr) (lib/hooks/useSay.ts), or as { en, hi, mr } in a table. This
 * reads them all from the source and checks:
 *
 *   1. COMPLETE     none is empty, and the Hindi and Marathi are in Devanagari,
 *                   not the English copied across
 *   2. VALUES       the values put into a text (a name, a count, a time) are
 *                   the same in the three
 *   3. WRITING      digits are 0-9 in every language; a Hindi sentence ends
 *                   with "।" and a Marathi one never does
 *   4. REVIEW       lib/translationReview.ts says DRAFT, or REVIEWED with the
 *                   reviewer and the date
 *
 * It cannot tell whether a translation is right. That needs a person who reads
 * the language, and until one has read them the app says so.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
const list = (found: string[], n = 8) => found.slice(0, n).join('\n        ') + (found.length > n ? `\n        … and ${found.length - n} more` : '');

const ROOT = fileURLToPath(new URL('..', import.meta.url));
function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap(name => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return sourceFiles(path);
        return /\.tsx?$/.test(name) ? [path] : [];
    });
}

/** Written the same in every language. */
const SAME = new Set(['SpO2', 'SMS']);
/** Hindi abbreviations, which end with a full stop: number, per minute. */
const HINDI_ABBREVIATION = /(सं|क्र|मि)\.$/;

const LANGS = ['en', 'hi', 'mr'] as const;
interface Text { where: string; en: string; hi: string; mr: string; values: Record<(typeof LANGS)[number], string[]> }
const texts: Text[] = [];

for (const file of ['app', 'components', 'lib', 'stores'].flatMap(d => sourceFiles(join(ROOT, d)))) {
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);

    /** The words of a text, without the values put into it; null when it is not written out here. */
    const words = (node: ts.Expression): string | null =>
        ts.isStringLiteralLike(node) ? node.text
        : ts.isTemplateExpression(node) ? node.head.text + node.templateSpans.map(span => (choice(span.expression) ?? ' ') + span.literal.text).join('')
        : ts.isParenthesizedExpression(node) ? words(node.expression)
        : null;
    /** A choice between words, such as count === 1 ? 'try' : 'tries'. */
    const choice = (node: ts.Expression): string | null => {
        if (!ts.isConditionalExpression(node)) return null;
        const either = [words(node.whenTrue), words(node.whenFalse)];
        return either.includes(null) ? null : either.join(' ');
    };
    /** The values, as the source writes them, without what only the grammar of one language needs. */
    const values = (node: ts.Expression): string[] =>
        !ts.isTemplateExpression(node) ? []
        : [...new Set(node.templateSpans
            .map(span => span.expression)
            .filter(e => !ts.isConditionalExpression(e) && !ts.isBinaryExpression(e))
            .map(e => e.getText(source)
                .replace(/^plural\((\w+), .*\)$/, '$1')
                .replace(/\.toLowerCase\(\)$/, '')
                .replace(/\.join\([^)]*\)$/, '.join()')
                // name(id, 'hi') and time.hi are the same value in the reader's language.
                .replace(/(['"])(en|hi|mr)\1|\b(en|hi|mr)\b/g, 'LANG')))].sort();

    const add = (at: ts.Node, parts: readonly (ts.Expression | undefined)[]) => {
        const [en, hi, mr] = parts.map(part => part && words(part));
        if (typeof en !== 'string' || typeof hi !== 'string' || typeof mr !== 'string') return;
        const line = source.getLineAndCharacterOfPosition(at.getStart(source)).line + 1;
        texts.push({ where: `${relative(ROOT, file)}:${line}`, en, hi, mr, values: { en: values(parts[0]!), hi: values(parts[1]!), mr: values(parts[2]!) } });
    };
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && node.arguments.length === 3 && ts.isIdentifier(node.expression) && (node.expression.text === 'say' || node.expression.text === 'sayNow')) {
            add(node, node.arguments);
        } else if (ts.isObjectLiteralExpression(node)) {
            const by = new Map(node.properties.filter(ts.isPropertyAssignment).map(p => [p.name.getText(source).replace(/['"]/g, ''), p.initializer]));
            if (LANGS.every(l => by.has(l))) add(node, LANGS.map(l => by.get(l)));
        }
        ts.forEachChild(node, visit);
    };
    visit(source);
}

console.log('\n1. COMPLETE');
check('the scan finds the texts', texts.length > 2000, `${texts.length} found`);
const each = texts.flatMap(t => (['hi', 'mr'] as const).map(l => ({ where: t.where, language: l, en: t.en, text: t[l] })));
const empty = each.filter(t => t.en.trim() !== '' && t.text.trim() === '');
check('none is empty in Hindi or Marathi', empty.length === 0, list(empty.map(t => `${t.where} ${t.language}`)));
const letters = (text: string) => /[A-Za-z]{2}/.test(text);
const copied = each.filter(t => letters(t.en) && !SAME.has(t.en) && !/[ऀ-ॿ]/.test(t.text));
check('the Hindi and Marathi are in Devanagari', copied.length === 0, list(copied.map(t => `${t.where} ${t.language}: ${t.text}`)));
const mixed = texts.filter(t => /[ऀ-ॿ]/.test(t.en));
check('the English is in English', mixed.length === 0, list(mixed.map(t => `${t.where}: ${t.en}`)));

console.log('\n2. VALUES');
const uneven = texts.filter(t => new Set(LANGS.map(l => t.values[l].join(' | '))).size > 1);
check('a text puts in the same values in every language', uneven.length === 0, list(uneven.map(t => `${t.where} en {${t.values.en}} hi {${t.values.hi}} mr {${t.values.mr}}`)));

console.log('\n3. WRITING');
const digits = each.filter(t => /[०-९]/.test(t.text));
check('digits are 0-9 in Hindi and Marathi too', digits.length === 0, list(digits.map(t => `${t.where} ${t.language}: ${t.text}`)));
const stops = texts.filter(t => /[ऀ-ॿ]\.$/.test(t.hi.trim()) && !HINDI_ABBREVIATION.test(t.hi.trim()));
check('a Hindi sentence ends with "।"', stops.length === 0, list(stops.map(t => `${t.where}: ${t.hi}`)));
const dandas = texts.filter(t => t.mr.includes('।'));
check('a Marathi sentence ends with a full stop', dandas.length === 0, list(dandas.map(t => `${t.where}: ${t.mr}`)));

console.log('\n4. REVIEW');
const { INTERFACE_TEXT_REVIEW, CLINICAL_TEXT_REVIEW } = await import('../lib/translationReview');
for (const [name, review] of [['the screens', INTERFACE_TEXT_REVIEW], ['the danger signs', CLINICAL_TEXT_REVIEW]] as const) {
    check(`${name}: DRAFT, or REVIEWED with the reviewer and the date`, review.status === 'DRAFT' || Boolean(review.reviewedBy && review.reviewedOn), JSON.stringify(review));
}
if (INTERFACE_TEXT_REVIEW.status === 'DRAFT') console.log(` NOTE ${texts.length} texts in Hindi and Marathi that nobody has reviewed; the department's language cell has to before real use`);

console.log(failures === 0 ? '\nverify:translations — all checks passed' : `\nverify:translations — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
