/**
 * The draft-translation notice — `npx tsx scripts/verify-draft-notice.mts`
 *
 * Nobody has reviewed the app's Hindi and Marathi, nor the Hindi and Marathi
 * names of the danger signs (lib/translationReview.ts), and
 * components/shared/DraftTranslationNotice.tsx says so on screen. This pins:
 *
 *   1. WHEN      nothing in English; shown in Hindi and Marathi; the staff set
 *                only with a staff session; the clinical set with or without one
 *   2. WHAT      a note (role="note") in the chosen language with the English
 *                beside it, each half marked with its language
 *   3. WHERE     the frame puts it above every page a signed-in member of staff
 *                opens; the simulation, which anyone can open, mounts it itself;
 *                a danger sign never shows its draft name without the English
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
const { CLINICAL_TEXT_REVIEW, INTERFACE_TEXT_REVIEW } = await import('../lib/translationReview');

const LANGUAGES = [{ code: 'hi', name: 'Hindi' }, { code: 'mr', name: 'Marathi' }] as const;
const DEVANAGARI = /[\u0900-\u097F]/;

// ---------------------------------------------------------------------------
console.log('\n1. WHEN');
// ---------------------------------------------------------------------------
check('both texts are still marked as drafts (otherwise the rest of this does not apply)',
    INTERFACE_TEXT_REVIEW.status === 'DRAFT' && CLINICAL_TEXT_REVIEW.status === 'DRAFT',
    `${INTERFACE_TEXT_REVIEW.status}, ${CLINICAL_TEXT_REVIEW.status}`);
check('nothing is shown in English, signed in or not, staff or clinical',
    [draftNotice('staff', 'en', true), draftNotice('staff', 'en', false), draftNotice('clinical', 'en', true), draftNotice('clinical', 'en', false)].every(n => n === null));
check('shown in Hindi and in Marathi to a signed-in member of staff', LANGUAGES.every(l => draftNotice('staff', l.code, true) !== null));
check('the staff set waits for a staff session', LANGUAGES.every(l => draftNotice('staff', l.code, false) === null));
check('the clinical set does not wait for one', LANGUAGES.every(l => draftNotice('clinical', l.code, false) !== null));

// ---------------------------------------------------------------------------
console.log('\n2. WHAT');
// ---------------------------------------------------------------------------
for (const { code, name } of LANGUAGES) {
    const staff = draftNotice('staff', code, true)!;
    const clinical = draftNotice('clinical', code, false)!;
    check(`${name}: the English half names the language and says it is a draft nobody has reviewed`,
        staff.english.includes(name) && /\bdraft\b/.test(staff.english) && /not been reviewed/.test(staff.english), staff.english);
    check(`${name}: the clinical one says that no clinician has reviewed the danger signs`,
        clinical.english.includes(name) && /No clinician has reviewed/.test(clinical.english) && /danger signs/.test(clinical.english), clinical.english);
    check(`${name}: the local halves are in Devanagari, with no English left in them`,
        [staff.local, clinical.local].every(t => DEVANAGARI.test(t) && !/[A-Za-z]/.test(t)), `${staff.local} ${clinical.local}`);
    const html = renderToStaticMarkup(createElement(DraftNoticeView, { language: code, text: clinical }));
    check(`${name}: it is a note to a screen reader`, /^<div role="note"/.test(html), html.slice(0, 80));
    check(`${name}: each half is marked with its language`,
        new RegExp(`<span lang="${code}"[^>]*>[^<]*[\\u0900-\\u097F]`).test(html) && /<span lang="en"[^>]*>No clinician/.test(html), html);
}
const component = read('components/shared/DraftTranslationNotice.tsx');
check('the mounted component decides by draftNotice(set, language, signed in) and renders the view',
    /draftNotice\(set, language, Boolean\(session\)\)/.test(component) && /<DraftNoticeView /.test(component) && /useSession\(\)/.test(component));

// ---------------------------------------------------------------------------
console.log('\n3. WHERE');
// ---------------------------------------------------------------------------
check('the frame shows it above the page of a signed-in member of staff',
    /\{framed && <DraftTranslationNotice [^>]*\/>\}\s*\{children\}/.test(read('components/shell/AppFrame.tsx')));
check('…and every page is inside the frame', /<AppFrame>[\s\S]*\{children\}[\s\S]*<\/AppFrame>/.test(read('app/layout.tsx')));
check('the simulation shows staff screens to anyone, so it mounts the notice for a visitor',
    /\{!framed && <SessionProvider session=\{left\}><DraftTranslationNotice [^>]*\/><\/SessionProvider>\}/.test(read('app/demo/simulation/page.tsx')));

const opd = read('app/opd/page.tsx');
const ticks = read('components/opd/DangerSignTicks.tsx');
const start = ticks.indexOf("say('Danger signs'");
const signs = ticks.slice(start, ticks.indexOf('</FieldGroup>', start));
check('registration and the referral form ask for danger signs with the same ticks',
    [opd, read('components/referrals/NewReferralForm.tsx')].every(form => /<DangerSignTicks\b/.test(form)));
check('the danger signs carry the clinical notice above the list',
    start >= 0 && /<DraftTranslationNotice set="clinical"[^>]*\/>[\s\S]*signs\.map\(/.test(signs), signs.slice(0, 200));
check('…and in Hindi or Marathi each sign has its English name under the draft one',
    /\{sign\.label\[language\]\}\s*\{language !== 'en' && <span lang="en"[^>]*>\{sign\.label\.en\}<\/span>\}/.test(signs), signs.slice(-400));

console.log(failures === 0 ? '\nverify-draft-notice — all checks passed' : `\nverify-draft-notice — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
