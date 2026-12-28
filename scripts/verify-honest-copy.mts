/**
 * No screen claims what the system did not do — `npx tsx scripts/verify-honest-copy.mts`
 *
 * NalamMesh does not dispatch ambulances (108 and 102 are phoned), does not
 * hold teleconsultations, and saves only what it saves. Text that says
 * otherwise has reached screens before, so this checks the source:
 *
 *   1. PHRASES   app/, components/, lib/ and public/ (the install manifest's
 *                shortcuts) contain none of the dispatch / request /
 *                saved-to-profile claims below, in English, Hindi or Marathi
 *   2. TEL       every tel: link dials 108, 102, 104, 14416, 1098 or 112, or a
 *                facility's or a patient's own number
 *   3. TRIAGE    the RED actions tell the worker to call 108 / 102 — and keep
 *                the words the capacity rules route on, since app/opd copies
 *                the action into the referral reason
 *   4. SCREENS   behaviour that was made honest stays so: the emergency page
 *                leaves the ambulance to a phone call and says "sent" only
 *                after the upload, the pre-arrival board counts from the
 *                departure, the accessibility statement calls the Hindi and
 *                Marathi drafts, the teleconsultation example shows no signs of
 *                a live call and no success message
 */

import './full-scope.mts';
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
    [/emergency dispatch/i, 'names the app an emergency dispatcher'],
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
    const manifest = JSON.parse(read('public/manifest.json')) as { shortcuts?: Array<{ url: string; description?: string }> };
    const sos = manifest.shortcuts?.find(s => s.url === '/emergency');
    check('the install shortcut to /emergency says what the screen does: call 108 / 102, raise the referral', /call 108 or 102/i.test(sos?.description ?? '') && /referral/i.test(sos?.description ?? ''), sos?.description);
}

// ---------------------------------------------------------------------------
console.log('\n2. TEL');
// ---------------------------------------------------------------------------
const NUMBERS = new Set(['108', '102', '104', '14416', '1098', '112']);
// A tel: target built from a variable is allowed only where the variable is
// known: listed here with how to read the numbers it can hold.
const helplines = async () => (await import('../lib/data/helplines')).HELPLINES.map(h => h.number);
const VARIABLES: Record<string, () => string[] | 'OWN' | Promise<string[]>> = {
    // The table of national helplines.
    'app/emergency/page.tsx|line.number': helplines,
    'components/shell/Footer.tsx|line.number': helplines,
    'components/shell/Header.tsx|line.number': helplines,
    // KIND's `call` per emergency type.
    'app/emergency/page.tsx|call': () => [...read('app/emergency/page.tsx').matchAll(/\bcall: '(\d+)'/g)].map(m => m[1]),
    // The receiving facility's own number, and the patient's.
    'components/referrals/ReferralSlip.tsx|phone.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'components/referrals/ReferralDetail.tsx|phone.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'app/my-dashboard/page.tsx|phone.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'app/my-dashboard/page.tsx|family.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'app/reply/page.tsx|referral.from.phone.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'components/dashboard/PatientDetailClient.tsx|patient.phone.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'app/emergency/page.tsx|target.facility.contact.replace(/[^\\d+]/g, \'\')': () => 'OWN',
    'app/followup/page.tsx|task.phone.replace(/[^\\d+]/g, \'\')': () => 'OWN',
};
const targets: string[] = [];
const unknown: string[] = [];
const seen = new Set<string>();
for (const f of files) {
    const rel = relative(ROOT, f);
    for (const m of readFileSync(f, 'utf8').matchAll(/tel:(\$\{([^}]*)\}|[^"'`\s<>)]*)/g)) {
        targets.push(`${rel}: ${m[1]}`);
        if (m[2] !== undefined) {
            const key = `${rel}|${m[2].trim()}`;
            seen.add(key);
            const numbers = await VARIABLES[key]?.();
            if (!numbers) unknown.push(`${rel}: tel:${m[1]} (variable not on the list)`);
            else if (numbers !== 'OWN' && (numbers.length === 0 || numbers.some(n => !NUMBERS.has(n)))) unknown.push(`${rel}: tel:${m[1]} can dial ${numbers.join('/') || 'nothing found'}`);
        } else if (!NUMBERS.has(m[1])) {
            unknown.push(`${rel}: tel:${m[1]}`);
        }
    }
}
check('the scan finds the 108 / 102 call buttons', targets.some(t => t.endsWith(': 108')) && targets.some(t => t.endsWith(': 102')), targets.join(', '));
check('every tel: link dials a national helpline, or the facility\'s or the patient\'s own number', unknown.length === 0, unknown.join('; '));
const gone = Object.keys(VARIABLES).filter(k => !seen.has(k));
check('…and the list above names only links that are still there', gone.length === 0, gone.join('; '));

// ---------------------------------------------------------------------------
console.log('\n3. TRIAGE ACTION');
// ---------------------------------------------------------------------------
{
    const { classifyTriage } = await import('../lib/triage/rules');
    const { requirementsFor } = await import('../lib/capacity/requirements');
    const healthy = { spo2: 98, heartRate: 76, bloodPressure: { systolic: 118, diastolic: 76 }, temperature: 98.4, respiratoryRate: 16, bloodGlucose: 95, consciousness: 'ALERT' as const, injuryType: 'routine check-up' };
    const maternal = classifyTriage({ ...healthy, isPregnant: true, bloodPressure: { systolic: 168, diastolic: 112 }, injuryType: 'severe headache' });
    const child = classifyTriage({ ...healthy, childAgeMonths: 18, spo2: 89 });
    const adult = classifyTriage({ ...healthy, spo2: 84 });
    check('fixtures are RED maternal, child and adult cases', maternal.status === 'RED' && child.status === 'RED' && adult.status === 'RED', [maternal, child, adult].map(r => r.status).join(','));
    check('maternal RED: "Call 102 for an ambulance now", not a dispatch', maternal.recommendedAction.startsWith('Call 102 for an ambulance now.'), maternal.recommendedAction);
    check('child RED: "Call 108 for an ambulance now"', child.recommendedAction.startsWith('Call 108 for an ambulance now.'), child.recommendedAction);
    check('adult RED: "Call 108 for an ambulance now"', adult.recommendedAction.startsWith('Call 108 for an ambulance now'), adult.recommendedAction);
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
    const emergency = read('app/emergency/page.tsx');
    const form = emergency.slice(0, emergency.indexOf('function Raised('));
    const raised = emergency.slice(emergency.indexOf('function Raised('));
    check('the emergency form says the ambulance still has to be called after sending', /say\(`After sending, call \$\{call\} for the ambulance\.`/.test(form));
    check('…and once it is sent, the call is the title of the page', /<PageHead title=\{say\(`Call \$\{call\} for the ambulance`/.test(raised));
    const uploaded = raised.slice(raised.indexOf("if (status === 'UPLOADED')"), raised.indexOf("if (status === 'BLOCKED')"));
    check('"Record sent." is on the screen only after the upload', uploaded.includes("say('Record sent.'") && emergency.split("'Record sent.'").length === 2);
    check('…until then it says that the record is on this device and not yet sent', raised.includes("say('Saved on this device. Not yet sent.'"));

    const incoming = read('app/incoming/page.tsx');
    const etaFn = incoming.slice(incoming.indexOf('function arrival('));
    const estimateLine = etaFn.split('\n').find(l => l.includes('arrivalEstimate(')) ?? '';
    check('the pre-arrival board counts down from the departure (arrivalEstimate(dispatchedAt(...)))',
        /arrivalEstimate\(dispatchedAt\(referral\)/.test(estimateLine) && !/raised_at|referredAt/.test(estimateLine), estimateLine.trim());
    const wording = etaFn.slice(etaFn.indexOf('switch (estimate.kind)'));
    check('…says so when no departure is recorded, and never counts from when the referral was raised',
        /case 'NOT_DISPATCHED': return say\('Departure not recorded'/.test(wording) && !/raised_at|referredAt/.test(wording));

    const { POLICIES } = await import('../lib/data/policies');
    const a11y = POLICIES.accessibility.sections.flatMap(s => s.body).join(' ') + ' ' + POLICIES.accessibility.intro;
    check('the accessibility statement says the Hindi and Marathi are drafts nobody has reviewed',
        /Hindi[^.]*Marathi[^.]*drafts[^.]*not (yet )?been reviewed/.test(a11y), a11y.match(/[^.]*Marathi[^.]*\./g)?.join(' | '));

    const tele = read('app/teleconsult/page.tsx');
    check('the teleconsultation example calls itself a sample, and says where consultations are held',
        tele.includes("note={say('Sample case. Consultations are held on eSanjeevani.'"));
    check('…it shows no sign of a live call: no clock, no pulsing or recording dot', !/animate-ping|animate-pulse|record-dot|setInterval/.test(tele));
    check('…and no success message; the referral is announced only once it is created',
        !tele.includes('toast.success(') && /if \(result\.ok\) setRaised\(result\.value\);/.test(tele) && /\{raised \? \(/.test(tele));
}

console.log(failures === 0 ? '\nverify-honest-copy — all checks passed' : `\nverify-honest-copy — ${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
