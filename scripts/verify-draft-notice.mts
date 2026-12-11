/**
 * The draft-translation notice — `npx tsx scripts/verify-draft-notice.mts`
 *
 * The Hindi and Marathi staff text and danger-sign labels are unreviewed
 * drafts (lib/i18n.staff.ts STAFF_TEXT_REVIEW, lib/triage/dangerSigns.ts).
 * components/shared/DraftTranslationNotice.tsx says so on screen. This pins:
 *
 *   1. WHEN      nothing in English; shown in Hindi and Marathi; the staff set
 *                only with a staff session (the shared frame also serves
 *                signed-out pages); the clinical set with or without one
 *   2. WHAT      a note (role="note") in the chosen language, marked with its
 *                lang, with the English beside it, marked lang="en"; the
 *                clinical set adds the clinical-review sentence
 *   3. WHERE     MobileMenu and the patient record mount it; every staff page
 *                showing staff text has one of them (or mounts the notice);
 *                the OPD danger signs never show a draft label without the
 *                English one under it
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let failures = 0;
function check(label: string, condition: boolean, detail = ''): void {
    if (condition) console.log(` PASS ${label}`);
    else {
        failures += 1;
        console.log(` FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    }
}
class MemoryStorage {
    private data = new Map<string, string>();
    getItem(key: string) { return this.data.has(key) ? this.data.get(key)! : null; }
    setItem(key: string, value: string) { this.data.set(key, String(value)); }
    removeItem(key: string) { this.data.delete(key); }
    clear() { this.data.clear(); }
    key(i: number) { return Array.from(this.data.keys())[i] ?? null; }
    get length() { return this.data.size; }
}
Object.defineProperty(globalThis, 'sessionStorage', { value: new MemoryStorage(), configurable: true });
Object.defineProperty(globalThis, 'localStorage', { value: new MemoryStorage(), configurable: true });

// tsx compiles the component's JSX to React.createElement (the app's own build uses the automatic runtime).
(globalThis as { React?: unknown }).React = React;

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const { draftNotice, DraftNoticeView } = await import('../components/shared/DraftTranslationNotice');
const { STAFF_TEXT, STAFF_TEXT_REVIEW } = await import('../lib/i18n.staff');

// ---------------------------------------------------------------------------
console.log('\n1. WHEN');
// ---------------------------------------------------------------------------
check('the staff text is still marked a draft (otherwise the rest of this does not apply)', STAFF_TEXT_REVIEW.status === 'DRAFT', STAFF_TEXT_REVIEW.status);
check('nothing is shown in English, signed in or not, staff or clinical',
    [draftNotice('staff', 'en', true), draftNotice('staff', 'en', false), draftNotice('clinical', 'en', true), draftNotice('clinical', 'en', false)].every(n => n === null));
check('shown in Hindi and in Marathi to a signed-in member of staff', draftNotice('staff', 'hi', true) !== null && draftNotice('staff', 'mr', true) !== null);
check('the staff set waits for a staff session (the frame also serves signed-out pages)', draftNotice('staff', 'hi', false) === null && draftNotice('staff', 'mr', false) === null);
check('the clinical set is shown with no session too — the danger signs are read before anyone signs in',
    draftNotice('clinical', 'hi', false) !== null && draftNotice('clinical', 'mr', false) !== null);

// ---------------------------------------------------------------------------
console.log('\n2. WHAT');
// ---------------------------------------------------------------------------
const staffHi = draftNotice('staff', 'hi', true)!;
const clinicalMr = draftNotice('clinical', 'mr', false)!;
const english = (key: string) => (STAFF_TEXT as Record<string, { en: string }>)[key].en;
check('the English half is the English notice, naming the language', staffHi.english.startsWith(english('draft.notice').split('{')[0]) && staffHi.english.includes('Hindi'), staffHi.english);
check('the local half is in Devanagari, not English copied across', /[ऀ-ॿ]/.test(staffHi.local) && staffHi.local !== staffHi.english, staffHi.local);
check('the clinical set adds the clinical-review sentence, in both halves', clinicalMr.english.includes(english('draft.clinical')) && clinicalMr.local.length > staffHi.local.length / 2, clinicalMr.english);
const html = renderToStaticMarkup(createElement(DraftNoticeView, { language: 'mr', text: clinicalMr }));
check('it renders as a note, not as decoration', /^<div role="note"/.test(html), html.slice(0, 80));
check('…the local paragraph marked lang="mr", the English one lang="en"', /<p lang="mr"[^>]*>[^<]*[ऀ-ॿ]/.test(html) && /<p lang="en"[^>]*>/.test(html), html);
const component = read('components/shared/DraftTranslationNotice.tsx');
check('the mounted component decides by draftNotice(set, language, signed in) and renders the view',
    /draftNotice\(set, language, Boolean\(session\)\)/.test(component) && /<DraftNoticeView /.test(component) && /useSession\(\)/.test(component));

// ---------------------------------------------------------------------------
console.log('\n3. WHERE');
// ---------------------------------------------------------------------------
check('MobileMenu mounts it, outside the phone-only bar', /<DraftTranslationNotice className="mb-4" \/>/.test(read('components/shared/MobileMenu.tsx')));
check('the patient record (no MobileMenu) mounts it', /<DraftTranslationNotice /.test(read('components/dashboard/PatientDetailClient.tsx')));

function files(dir: string, name: RegExp): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        if (statSync(p).isDirectory()) out.push(...files(p, name));
        else if (name.test(entry)) out.push(p);
    }
    return out;
}
// Components whose text comes from STAFF_TEXT, and the pages that show one.
const staffComponents = files(join(ROOT, 'components'), /\.tsx$/)
    .filter(f => /useStaffText\(/.test(readFileSync(f, 'utf8')))
    .map(f => relative(ROOT, f).replace(/\.tsx$/, ''));
const showsStaffText = (src: string) => /useStaffText\(/.test(src) || staffComponents.some(c => src.includes(`'@/${c}'`));
const mountsNotice = (src: string) => /<MobileMenu\b|<PatientDetailClient\b|<DraftTranslationNotice\b/.test(src);
// A page is covered by a layout above it that mounts the menu (app/staff/layout.tsx).
const coveredByLayout = (page: string) => {
    for (let dir = dirname(page); dir.startsWith(join(ROOT, 'app')); dir = dirname(dir)) {
        try { if (mountsNotice(readFileSync(join(dir, 'layout.tsx'), 'utf8'))) return true; } catch { /* no layout here */ }
    }
    return false;
};
const pages = files(join(ROOT, 'app'), /^page\.tsx$/);
const staffPages = pages.filter(p => showsStaffText(readFileSync(p, 'utf8')));
const uncovered = staffPages.filter(p => !mountsNotice(readFileSync(p, 'utf8')) && !coveredByLayout(p)).map(p => relative(ROOT, p));
check('the scan finds the staff pages, the simulation among them', staffPages.length >= 8 && staffPages.some(p => p.endsWith(join('demo', 'simulation', 'page.tsx'))), String(staffPages.length));
check('every page that shows staff text shows the notice (MobileMenu, the patient record, or the notice itself)', uncovered.length === 0, uncovered.join(', '));

const opd = read('app/opd/page.tsx');
check('the OPD danger-sign checklist mounts the clinical notice', /<DraftTranslationNotice set="clinical"/.test(opd));
const signs = opd.slice(opd.indexOf('dangerSignsFor('), opd.indexOf('</fieldset>', opd.indexOf('dangerSignsFor(')));
check('…and, in Hindi or Marathi, puts the English label (lang="en") under the draft one',
    /\{isEn \? \([\s\S]*?\) : \([\s\S]*?<span lang=\{language\}[^>]*>\{isHi \? sign\.label\.hi : sign\.label\.mr\}<\/span>[\s\S]*?<span lang="en"[^>]*>\{sign\.label\.en\}<\/span>/.test(signs),
    signs.slice(0, 200));

console.log(failures === 0 ? '\nverify-draft-notice — all checks passed' : `\nverify-draft-notice — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
