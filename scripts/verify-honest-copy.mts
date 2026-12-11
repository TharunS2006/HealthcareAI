/**
 * No screen claims what the system did not do — `npx tsx scripts/verify-honest-copy.mts`
 *
 * NalamMesh does not dispatch ambulances (108 and 102 are phoned), does not
 * record teleconsultations, and saves only what it saves. Text that says
 * otherwise has reached screens before, so this checks the source:
 *
 *   1. PHRASES   app/, components/, lib/ and public/ (the install manifest's
 *                shortcuts) — and the English of the i18n tables — contain
 *                none of the dispatch / request / saved-to-profile claims
 *                below, in English, Hindi or Marathi; the teleconsult preview
 *                button does not say it saves
 *   2. TEL       every tel: link dials 108, 102, 104, 14477, 1098 or 112, or a
 *                facility's own contact number
 *   3. TRIAGE    the RED actions tell the worker to call 108 / 102 — and keep
 *                the words the capacity rules route on, since app/opd copies
 *                the action into the referral reason
 *   4. SCREENS   behaviour that was made honest stays so: the pre-arrival ETA
 *                counts from the dispatch, the accessibility statement calls
 *                the Hindi and Marathi drafts, the teleconsult preview shows
 *                no live-call signs and no success toast for what it did not do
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

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) out.push(...sourceFiles(p));
        else if (/\.(tsx?|mts|js|json)$/.test(name)) out.push(p);
    }
    return out;
}
const files = ['app', 'components', 'lib', 'public'].flatMap(d => sourceFiles(join(ROOT, d)));
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
check('the scan has the source to read', files.length > 100, `${files.length} files`);

// ---------------------------------------------------------------------------
console.log('\n1. PHRASES');
// ---------------------------------------------------------------------------
const BANNED: Array<[RegExp, string, RegExp?]> = [
    [/ambulance (has been|was) (requested|dispatched|booked)/i, 'claims an ambulance was requested or dispatched'],
    // Allowed: the policy telling citizens not to rely on the portal for it.
    [/emergency dispatch/i, 'names the app an emergency dispatcher', /Do not rely on this portal for emergency dispatch/],
    // The noun, not a note that an ambulance was dispatched (by 108 / 102, after a call).
    [/ambulance (dispatch|control)\b/i, 'claims the app dispatches or controls ambulances'],
    [/एम्बुलेंस नियंत्रण|रुग्णवाहिका नियंत्रण|आपातकालीन डिस्पैच/, 'says ambulance control or dispatch in Hindi or Marathi'],
    [/Save & Finali[sz]e/i, 'labels a preview as saving'],
    [/dispatched by NalamMesh/i, 'claims NalamMesh dispatched something'],
    [/request\w* (sent|reached) (to )?10[28]/i, 'claims a request reached 108 / 102'],
    [/Immediate 10[28].*dispatch/i, 'reads as if the app dispatches 108 / 102'],
    [/record(ing)? (saved|stored) to (the )?patient profile/i, 'claims a record was saved to the patient profile'],
];
for (const [pattern, what, allowed] of BANNED) {
    const hits: string[] = [];
    for (const f of files) {
        const lines = readFileSync(f, 'utf8').split('\n');
        lines.forEach((line, i) => { if (pattern.test(line) && !allowed?.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1}`); });
    }
    check(`no source line ${what} (${pattern})`, hits.length === 0, hits.join(', '));
}
{
    // The tables also hold text built from several source lines; check every English value as a whole.
    const { STAFF_TEXT } = await import('../lib/i18n.staff');
    const { DICTIONARY } = await import('../lib/i18n');
    const english = [
        ...Object.entries(STAFF_TEXT as Record<string, { en: string }>).map(([k, v]) => [`STAFF_TEXT ${k}`, v.en] as const),
        ...Object.entries((DICTIONARY as Record<string, Record<string, string>>).en ?? {}).map(([k, v]) => [`DICTIONARY ${k}`, v] as const),
    ];
    const hits = english.filter(([, v]) => BANNED.some(([p, , allowed]) => p.test(v) && !allowed?.test(v))).map(([k]) => k);
    check(`no English interface string (${english.length}) makes any of those claims`, english.length > 500 && hits.length === 0, hits.join(', '));
    const staff = STAFF_TEXT as Record<string, { en: string }>;
    check('the emergency screen says saving the record is all it did — 108 / 102 are called separately',
        /Saved on this device\. Calling 108\/102 is separate — use the Call button; NalamMesh does not contact them\./.test(staff['emg.queuedText']?.en ?? ''));
    check('the teleconsult preview says plainly that nothing was saved, attached or ended',
        ['tele.toastSaved', 'tele.toastVitals', 'tele.toastEnded'].every(k => /^Preview only — .*\bno(thing)?\b/.test(staff[k]?.en ?? '')),
        ['tele.toastSaved', 'tele.toastVitals', 'tele.toastEnded'].map(k => staff[k]?.en).join(' | '));
    // The button whose click says "nothing was saved" must not say it saves.
    const finalize = (staff as Record<string, { en: string; hi: string; mr: string }>)['tele.finalize'];
    check('the teleconsult preview button says it is a preview and saves nothing — in every language',
        Boolean(finalize) && !/\bSave\b/.test(finalize.en) && !finalize.en.startsWith('✓') && /^Preview\b.*\(not saved\)$/.test(finalize.en)
        && finalize.hi.includes('सहेजा नहीं') && finalize.mr.includes('जतन होत नाही') && ![finalize.hi, finalize.mr].some(v => v.startsWith('✓')),
        JSON.stringify(finalize));
    const manifest = JSON.parse(read('public/manifest.json')) as { shortcuts?: Array<{ url: string; description?: string }> };
    const sos = manifest.shortcuts?.find(s => s.url === '/emergency');
    check('the install shortcut to /emergency says what the screen does: call 108 / 102, raise the referral', /call 108 \/ 102/i.test(sos?.description ?? '') && /referral/i.test(sos?.description ?? ''), sos?.description);
}

// ---------------------------------------------------------------------------
console.log('\n2. TEL');
// ---------------------------------------------------------------------------
const NUMBERS = new Set(['108', '102', '104', '14477', '1098', '112']);
// A tel: target built from a variable is allowed only where the variable is
// known: listed here with how to read the numbers it can hold.
const VARIABLES: Record<string, () => string[] | 'FACILITY'> = {
    // KIND's `call` per emergency type.
    'app/emergency/page.tsx|call': () => [...read('app/emergency/page.tsx').matchAll(/\bcall: '(\d+)'/g)].map(m => m[1]),
    // The helpline table.
    'components/gov/PortalAside.tsx|num': () => [...read('components/gov/PortalAside.tsx').matchAll(/\['[^']+', '(\d+)'\]/g)].map(m => m[1]),
    // The receiving facility's own number.
    'components/referrals/ReferralDetail.tsx|toFacility.contact.replace(/[^\\d+]/g, \'\')': () => 'FACILITY',
};
const targets: string[] = [];
const unknown: string[] = [];
for (const f of files) {
    const rel = relative(ROOT, f);
    for (const m of readFileSync(f, 'utf8').matchAll(/tel:(\$\{([^}]*)\}|[^"'`\s<>)]*)/g)) {
        targets.push(`${rel}: ${m[1]}`);
        if (m[2] !== undefined) {
            const known = VARIABLES[`${rel}|${m[2].trim()}`];
            const numbers = known?.();
            if (!numbers) unknown.push(`${rel}: tel:${m[1]} (variable not on the list)`);
            else if (numbers !== 'FACILITY' && (numbers.length === 0 || numbers.some(n => !NUMBERS.has(n)))) unknown.push(`${rel}: tel:${m[1]} can dial ${numbers.join('/') || 'nothing found'}`);
        } else if (!NUMBERS.has(m[1])) {
            unknown.push(`${rel}: tel:${m[1]}`);
        }
    }
}
check('the scan finds the 108 / 102 call buttons', targets.some(t => t.endsWith(': 108')) && targets.some(t => t.endsWith(': 102')), targets.join(', '));
check('every tel: link dials a national helpline or the facility\'s own number', unknown.length === 0, unknown.join('; '));

// ---------------------------------------------------------------------------
console.log('\n3. TRIAGE ACTION');
// ---------------------------------------------------------------------------
{
    const { classifyByRules } = await import('../lib/triage/model');
    const { requirementsFor } = await import('../lib/capacity/requirements');
    const healthy = { spo2: 98, heartRate: 76, bloodPressure: { systolic: 118, diastolic: 76 }, temperature: 98.4, respiratoryRate: 16, bloodGlucose: 95, consciousness: 'ALERT' as const, injuryType: 'routine check-up' };
    const maternal = classifyByRules({ ...healthy, isPregnant: true, bloodPressure: { systolic: 168, diastolic: 112 }, injuryType: 'severe headache' });
    const child = classifyByRules({ ...healthy, childAgeMonths: 18, spo2: 89 });
    const adult = classifyByRules({ ...healthy, spo2: 84 });
    check('fixtures are RED maternal, child and adult cases', maternal.status === 'RED' && child.status === 'RED' && adult.status === 'RED', [maternal, child, adult].map(r => r.status).join(','));
    check('maternal RED: "Call 102 (Janani Shishu) now", not a dispatch', maternal.recommendedAction.startsWith('Call 102 (Janani Shishu) now for transport'), maternal.recommendedAction);
    check('child RED: "Call 108 now"', child.recommendedAction.startsWith('Call 108 now for transport'), child.recommendedAction);
    check('adult RED: tells the worker to call 108', /Call 108 now/.test(adult.recommendedAction) && !/\(108 ambulance\)/.test(adult.recommendedAction), adult.recommendedAction);
    // The referral reason alone (as the receiving device reads it) still routes the same way.
    const route = (action: string) => requirementsFor({ reason: `${action} — severe vitals`, priority: 'EMERGENCY' });
    check('…and the maternal action still routes to obstetrics (CEmONC kept)', route(maternal.recommendedAction).bed?.ward === 'MATERNITY'
        && route(maternal.recommendedAction).specialists.some(s => s.specialty === 'OBSTETRICS'), JSON.stringify(route(maternal.recommendedAction)));
    check('…the child action to paediatrics (SNCU/NRC kept)', route(child.recommendedAction).bed?.ward === 'PEDIATRIC', JSON.stringify(route(child.recommendedAction)));
    check('…and the adult action to the emergency ward', route(adult.recommendedAction).bed?.ward === 'EMERGENCY', JSON.stringify(route(adult.recommendedAction)));
}

// ---------------------------------------------------------------------------
console.log('\n4. SCREENS');
// ---------------------------------------------------------------------------
{
    const incoming = read('app/incoming/page.tsx');
    const etaFn = incoming.slice(incoming.indexOf('function etaLabel'));
    const estimateLine = etaFn.split('\n').find(l => l.includes('arrivalEstimate(')) ?? '';
    check('the pre-arrival ETA counts down from the dispatch time (arrivalEstimate(dispatchedAt(...)))',
        /arrivalEstimate\(dispatchedAt\(referral\)/.test(estimateLine) && !/raised_at|referredAt/.test(estimateLine), estimateLine.trim());
    const beforeNotDispatched = etaFn.slice(0, etaFn.indexOf("estimate.kind === 'NOT_DISPATCHED'"));
    check('…and the time the referral was raised is used only to say how long ago it was raised, never for the ETA',
        etaFn.includes("estimate.kind === 'NOT_DISPATCHED'") && !/raised_at|referredAt/.test(beforeNotDispatched));

    const { POLICIES } = await import('../lib/data/policies');
    const a11y = POLICIES.accessibility.sections.flatMap(s => s.body).join(' ') + ' ' + POLICIES.accessibility.intro;
    check('the accessibility statement does not claim content is published in Hindi and Marathi',
        !/(published|available) in [^.]*(Hindi|Marathi)/i.test(a11y), a11y.match(/[^.]*(published|available) in [^.]*\./i)?.[0]);
    check('…and says the Hindi and Marathi translations are unreviewed drafts', /Hindi[\s\S]*Marathi[\s\S]*unreviewed drafts/.test(a11y));

    const tele = read('app/teleconsult/page.tsx');
    check('the teleconsult preview shows no live-call signs (no pulsing dot, no recording dot)', !tele.includes('animate-ping') && !tele.includes('record-dot'));
    check('…its timer is labelled as the time the preview has been open, not a call',
        tele.includes("tx('tele.previewClock'") && /not a call timer/.test((await import('../lib/i18n.staff')).STAFF_TEXT['tele.previewClock' as never]?.['en' as never] ?? ''));
    check('…and nothing it did not do is toasted as a success', !/toast\.success\(tx\('tele\.toast(Saved|Vitals|Ended)'/.test(tele) && /toast\(tx\('tele\.toastSaved'\)\)/.test(tele));
}

console.log(failures === 0 ? '\nverify-honest-copy — all checks passed' : `\nverify-honest-copy — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
