/**
 * The whole system in production mode — `npm run check:production`
 *
 * Builds the app with NEXT_PUBLIC_DEPLOYMENT_MODE=production into out/ (run
 * check:a11y and check:offline first, or rebuild after: they need an evaluation
 * build), starts a production relay with a store file and the district service
 * against throwaway state on free ports, serves the export, and drives in a
 * browser what a district does on its first day:
 *
 *   0. PRODUCTION     no demo accounts or "fictional data" banner; relay in
 *                     production on a file store; API docs hidden
 *   1. SUPER ADMIN    signs in with the bootstrap PIN; creates an ANM, an MO
 *                     and a DHO
 *   2. ANM            signs in by Staff ID on a new device; records the
 *                     data notice and consent; registers a RED patient:
 *                     token, decision-support notice, emergency referral to
 *                     the PHC above; records their own triage beside the tool's
 *   3. RECEIVING MO   the patient on the pre-arrival board (district service)
 *                     and the referral on Referrals (relay)
 *   4. DHO            the access log names the upload and the read; the data
 *                     inspector reads the district store, with the consent;
 *                     the pilot panel counts the worker's triage review
 *   5. REVOCATION     a deactivated MO cannot sign in, and their open session
 *                     is refused by the district service
 *   6. RESTART        a restarted relay still knows every account (store
 *                     file) and ignores a new bootstrap PIN
 *   7. REPLACEMENT    a patient registered while the relay is down waits on
 *                     the phone and reaches the district service once the relay
 *                     is back; when that phone is lost, a new one for the
 *                     facility offers to restore the patient, and then holds it
 *
 * Every full page load locks the records on a device (lib/security/vault.ts):
 * each user opens them with their PIN, as staff would. The check also sees the
 * records sealed at rest, the DHO's command centre taking its totals from the
 * district service, its devices panel listing the phones that checked in, and
 * a deactivated MO's PIN no longer opening their phone's records.
 *
 * The screens with real data on them are also checked with axe-core.
 * Needs the district service's Python packages and a Chromium Playwright can
 * launch, as check:a11y does.
 */

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer, connect } from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'out');
const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const TSX = require.resolve('tsx/cli');
const WORK = mkdtempSync(join(tmpdir(), 'nalammesh-production-'));
const SECRET = randomBytes(36).toString('base64url');
const STORE_FILE = join(WORK, 'state', 'relay-store.json');

const failures = [];
const check = (label, ok, detail = '') => {
    console.log(` ${ok ? 'PASS' : 'FAIL'} ${label}${ok ? '' : ` — ${String(detail).slice(0, 1000)}`}`);
    if (!ok) failures.push(label);
};

async function freePort() {
    const server = createNetServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    await new Promise(resolve => server.close(resolve));
    return port;
}
const portOpen = port => new Promise(resolve => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(condition, what, ms = 30000) {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
        if (await condition()) return;
        await new Promise(r => setTimeout(r, 250));
    }
    throw new Error(`timed out waiting for ${what}`);
}

const [relayPort, districtPort, appPort] = [await freePort(), await freePort(), await freePort()];
const APP = `http://localhost:${appPort}`;
const RELAY = `http://127.0.0.1:${relayPort}`;
const DISTRICT = `http://127.0.0.1:${districtPort}`;

// ── the build ────────────────────────────────────────────────────────────────
console.log(`\nBuilding the production app (relay :${relayPort}, district :${districtPort}, app :${appPort})…`);
const build = spawnSync('npm', ['run', 'build'], {
    cwd: ROOT, encoding: 'utf8',
    env: {
        ...process.env,
        NEXT_PUBLIC_DEPLOYMENT_MODE: 'production',
        // The first day's flow begins at the OPD desk, which only the full app has.
        NEXT_PUBLIC_APP_SCOPE: 'FULL',
        NEXT_PUBLIC_MESH_URL: `http://localhost:${relayPort}`,
        NEXT_PUBLIC_MESH_TRANSPORT: '',
        NEXT_PUBLIC_REPORTING_URL: `http://localhost:${districtPort}`,
        NEXT_PUBLIC_CHAT_URL: `http://localhost:${districtPort}`,
    },
});
if (build.status !== 0) {
    console.log(`${build.stdout}\n${build.stderr}`.slice(-3000));
    console.log('\nThe production build failed.\n');
    process.exit(1);
}

// ── the services ─────────────────────────────────────────────────────────────
// Each runs in its own process group, so stopping it stops every process it started.
const children = new Set();
function start(name, command, args, options) {
    const log = createWriteStream(join(WORK, `${name}.log`), { flags: 'a' });
    const child = spawn(command, args, { ...options, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.pipe(log);
    child.stderr.pipe(log);
    children.add(child);
    return child;
}
async function stop(child, port) {
    children.delete(child);
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    if (port) await until(async () => !(await portOpen(port)), `port ${port} to close`, 15000);
}
const startRelay = bootstrapPin => start('relay', process.execPath, [TSX, 'server/mesh-server.ts'], {
    cwd: ROOT,
    env: {
        ...process.env, PORT: String(relayPort), NALAMMESH_DEPLOYMENT_MODE: 'production',
        // This harness drives a browser over loopback: plain HTTP is stated, as a
        // production relay requires (server/relay/tls.ts).
        NALAMMESH_PLAIN_HTTP: 'behind-tls-proxy',
        NALAMMESH_BOOTSTRAP_ADMIN_PIN: bootstrapPin, NALAMMESH_BOOTSTRAP_ADMIN_NAME: 'Dr. Test Administrator',
        NALAMMESH_AUTH_SECRET: SECRET, NALAMMESH_RELAY_STORE_FILE: STORE_FILE,
        NALAMMESH_VAULT_ESCROW_SECRET: `${SECRET}-recovery`,
        UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', KV_REST_API_URL: '', KV_REST_API_TOKEN: '',
    },
});
const healthy = url => fetch(url).then(r => r.ok, () => false);

// The export's own URLs: /queue is out/queue.html.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
async function isFile(p) { try { return (await stat(p)).isFile() ? p : null; } catch { return null; } }
const appServer = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const base = join(OUT, path);
    const found = (await isFile(base)) || (await isFile(`${base}.html`)) || (await isFile(join(base, 'index.html')));
    if (!found) { res.writeHead(404, { 'content-type': TYPES['.html'] }); res.end(await readFile(join(OUT, '404.html'))); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(found)] ?? 'application/octet-stream' });
    res.end(await readFile(found));
});

let relay;
let browser;
const pageErrors = [];
const toasts = [];
try {
    start('district', 'python3', ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(districtPort)], {
        cwd: join(ROOT, 'backend'),
        env: {
            ...process.env, DATABASE_URL: `sqlite:///${join(WORK, 'district.db')}`, NALAMMESH_AUTH_SECRET: SECRET,
            NALAMMESH_RELAY_URL: RELAY, NALAMMESH_RELAY_CHECK_SECONDS: '2', API_DOCS: 'off', CORS_ORIGINS: APP,
            // Production mode: the service refuses to start half-configured, seals names and payloads
            // at rest, and refuses a token when the relay cannot vouch for it. SQLite is waived by name.
            NALAMMESH_DEPLOYMENT_MODE: 'production', NALAMMESH_PRODUCTION_WAIVE: 'database',
            NALAMMESH_RECORD_KEY: `${randomBytes(32).toString('base64url')}=`,
            CHAT_PROVIDER: '', GROQ_API_KEY: '', XAI_API_KEY: '', ANTHROPIC_API_KEY: '', CHAT_BASE_URL: '',
        },
    });
    relay = startRelay('135790');
    await new Promise(resolve => appServer.listen(appPort, '127.0.0.1', resolve));
    await until(() => healthy(`${RELAY}/health`), 'the relay');
    await until(() => healthy(`${DISTRICT}/health`), 'the district service');

    browser = await chromium.launch();
    async function device(name) {
        const context = await browser.newContext();
        const page = await context.newPage();
        page.on('pageerror', e => pageErrors.push(`${name}: ${e.message.slice(0, 160)}`));
        await page.exposeFunction('__toast', text => toasts.push(`${name}: ${text}`));
        await page.addInitScript(() => {
            new MutationObserver(() => {
                document.querySelectorAll('[role="status"]').forEach(el => {
                    const text = el.textContent.trim();
                    if (text && el.dataset.seenText !== text) { el.dataset.seenText = text; window.__toast?.(text); }
                });
            }).observe(document, { childList: true, subtree: true, characterData: true });
        });
        return { context, page };
    }
    async function signIn(page, staffId, pin) {
        await page.goto(`${APP}/staff/login`);
        await page.locator('#staff-id').fill(staffId);
        await page.locator('#staff-id-pin').fill(pin);
        await page.getByRole('button', { name: /Sign in with Staff ID/ }).click();
        await page.waitForURL(url => !url.pathname.startsWith('/staff/login'), { timeout: 20000 }).catch(() => {});
        return new URL(page.url()).pathname;
    }
    /**
     * After a full page load the records are locked: the PIN opens them.
     * 'opened', 'refused' (the lock stayed), or 'not-locked' (no lock screen came up).
     */
    async function openRecords(page, pin) {
        const field = page.locator('#session-lock-pin');
        if (!(await field.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false))) return 'not-locked';
        await field.fill(pin);
        await page.getByRole('button', { name: /^Open records$/ }).click();
        return page.locator('#nalammesh-session-lock').waitFor({ state: 'detached', timeout: 20000 }).then(() => 'opened', () => 'refused');
    }
    /** Open a page as a signed-in user: a full load, then the PIN. */
    async function go(page, path, pin) {
        await page.goto(`${APP}${path}`);
        const records = await openRecords(page, pin);
        if (records !== 'opened') throw new Error(`${path}: the records did not open with the PIN (${records})`);
    }
    /** What IndexedDB itself holds: sealed rows carry no readable field but their id. */
    const atRest = page => page.evaluate(async () => {
        const db = await new Promise((resolve, reject) => { const r = indexedDB.open('nalammesh-rural-db'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        const all = store => new Promise(resolve => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => resolve(r.result); });
        const patients = await all('patients');
        return { patients: patients.length, sealed: patients.filter(x => x._nmv === 1).length, text: JSON.stringify(patients), waiting: (await all('syncQueue')).length };
    });
    async function noViolations(page, label) {
        // Let what the page is still loading arrive, so it is measured too.
        await page.waitForTimeout(600);
        // A message fades in and out, and text measured mid-fade reads as low
        // contrast: while measuring, every fade is at its end.
        const noFades = await page.addStyleTag({ content: '*, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }' });
        await page.addScriptTag({ content: AXE });
        const found = await page.evaluate(async () =>
            // eslint-disable-next-line no-undef
            (await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }))
                .violations.map(v => `${v.id} (${v.nodes.length}): ${v.nodes.slice(0, 3).map(n => `${n.target.join(' ')} — ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? ''}`).join(' | ')}`));
        await noFades.evaluate(el => el.remove());
        check(`${label}: no WCAG 2.1 A/AA violation with real data on screen`, found.length === 0, found.join(' || ').slice(0, 900));
    }

    console.log('\n0. PRODUCTION');
    const visitor = await device('visitor');
    await visitor.page.goto(`${APP}/staff/login`);
    check('no demo-account buttons on the sign-in page',
        (await visitor.page.getByRole('button', { name: /^(District Health Officer|Medical Officer|ANM|Super Admin)/ }).count()) === 0);
    check('no "fictional data" banner', (await visitor.page.getByText(/fictional/i).count()) === 0);
    const relayHealth = await (await fetch(`${RELAY}/health`)).json();
    check('the relay runs in production on its store file', relayHealth.mode === 'production' && relayHealth.store === 'file', JSON.stringify(relayHealth));
    check('the district service hides its API docs', (await fetch(`${DISTRICT}/docs`)).status === 404);
    check('a wrong bootstrap PIN does not sign in', (await signIn(visitor.page, 'ADMIN-01', '000000')) === '/staff/login');
    await visitor.context.close();

    console.log('\n1. SUPER ADMIN');
    const admin = await device('admin');
    check('the first Super Admin signs in with the bootstrap PIN and lands on /admin', (await signIn(admin.page, 'ADMIN-01', '135790')) === '/admin');
    async function addUser(name, staffId, role, facilityId, pin) {
        const p = admin.page;
        await p.getByRole('button', { name: 'Add a user' }).click();
        await p.locator('#user-name').fill(name);
        await p.locator('#user-staff-id').fill(staffId);
        await p.locator('#user-role').selectOption(role);
        if (facilityId) await p.locator('#user-posting').selectOption(facilityId);
        await p.locator('#user-pin').fill(pin);
        await p.getByRole('button', { name: 'Add user', exact: true }).click();
        await until(async () => toasts.includes(`admin: ${name} saved on the network`), `${name} to be saved`, 10000).catch(() => {});
        return toasts.includes(`admin: ${name} saved on the network`);
    }
    const created = [
        await addUser('Test ANM Pemgiri', 'ANM-KOT-0001', 'ANM', 'sc-kothi', '482913'),
        await addUser('Test MO Dhandarphal', 'MO-BHA-0001', 'MO', 'phc-bhamragad', '615273'),
        await addUser('Test DHO', 'DHO-0001', 'DHO', null, '739104'),
    ];
    check('the Super Admin creates an ANM, an MO and a DHO', created.every(Boolean), toasts.filter(t => t.startsWith('admin')).join(' | '));

    console.log('\n2. ANM, ON A NEW DEVICE');
    const anm = await device('anm');
    check('the ANM signs in by Staff ID and lands on My work today', (await signIn(anm.page, 'ANM-KOT-0001', '482913')) === '/my-dashboard');
    const p = anm.page;
    await go(p, '/opd', '482913');
    await p.locator('#opd-name').fill('Test Patient Pemgiri');
    await p.locator('#opd-age').fill('27');
    await p.getByRole('radiogroup', { name: 'Sex' }).getByRole('radio', { name: 'Female' }).click();
    await p.locator('#opd-village').fill('Pemgiri');
    await p.getByLabel(/^SpO2/).fill('86');
    await p.getByLabel(/^Pulse/).fill('124');
    await p.getByLabel('Systolic').fill('150');
    await p.getByLabel('Diastolic').fill('96');
    await p.getByLabel(/^Respiratory rate/).fill('26');
    await p.getByRole('radiogroup', { name: /Consciousness/ }).getByRole('radio', { name: 'Alert' }).click();
    // The data notice (DPDP Act): read to the patient, who consents.
    await p.locator('input[name="opd-consent-basis"][value="CONSENT"]').check();
    await p.getByRole('button', { name: 'Run triage' }).click();
    // The slip itself: a pop-up names the token a moment before the slip is drawn.
    await p.getByText(/^See now$/).first().waitFor({ timeout: 60000 }).catch(() => {});
    const slip = await p.locator('body').innerText();
    check('SpO2 86% triages RED and gets an emergency token', /EMG-\d+/.test(slip) && /See now\s+Red\b/.test(slip), slip.slice(0, 400));
    check('the slip says triage is decision support and the health worker decides', slip.includes('Decision support only'));
    const raised = p.getByText(/^Emergency referral sent to /).first();
    await raised.waitFor({ timeout: 15000 }).catch(() => {});
    const raisedTo = (await raised.count()) ? await raised.innerText() : '';
    check('the RED patient is referred at once to the PHC above', raisedTo === 'Emergency referral sent to PHC Dhandarphal.', raisedTo || slip.slice(0, 400));
    // The pilot's reference standard: the examining worker's own triage, beside the tool's.
    await p.getByRole('group', { name: /Your triage/ }).getByRole('button', { name: 'Red', exact: true }).click().catch(() => {});
    await until(async () => toasts.includes('anm: Your triage is recorded'), 'the clinician review', 10000).catch(() => {});
    check('the worker\'s own triage is recorded beside the tool\'s', toasts.includes('anm: Your triage is recorded'), toasts.filter(t => t.startsWith('anm')).join(' | '));
    await noViolations(p, 'OPD triage slip with the worker\'s triage');
    const anmDisk = await atRest(p);
    check('the patient\'s record is encrypted on the ANM\'s phone: no name readable in its storage',
        anmDisk.patients > 0 && anmDisk.sealed === anmDisk.patients && !anmDisk.text.includes('Test Patient Pemgiri'), JSON.stringify({ ...anmDisk, text: anmDisk.text.slice(0, 120) }));

    console.log('\n3. RECEIVING MO');
    const mo = await device('mo');
    check('the MO signs in and lands on Referrals', (await signIn(mo.page, 'MO-BHA-0001', '615273')) === '/referrals');
    let onBoard = false;
    for (let i = 0; i < 20 && !onBoard; i++) {
        await go(mo.page, '/incoming', '615273');
        await mo.page.waitForTimeout(1500);
        onBoard = (await mo.page.getByText('Test Patient Pemgiri').count()) > 0;
    }
    // The board says so when it is showing only what this device already held.
    const boardIsLive = (await mo.page.getByText('This board is not live').count()) === 0;
    check('the patient is on the MO\'s pre-arrival board, from the district service', onBoard && boardIsLive, onBoard ? 'the board says it is not live' : '');
    if (onBoard) await noViolations(mo.page, 'Pre-arrival board');
    await go(mo.page, '/referrals', '615273');
    let referred = false;
    for (let i = 0; i < 20 && !referred; i++) {
        await mo.page.waitForTimeout(1000);
        referred = (await mo.page.getByText('Test Patient Pemgiri').count()) > 0;
    }
    check('the referral is on the MO\'s Referrals board, through the relay', referred);

    console.log('\n4. DISTRICT HEALTH OFFICER');
    const dho = await device('dho');
    check('the DHO signs in and lands on the command centre', (await signIn(dho.page, 'DHO-0001', '739104')) === '/dashboard');
    // The command centre's totals come from the district service, not the officer's phone.
    const dashboardTab = async name => {
        await go(dho.page, '/dashboard', '739104');
        await dho.page.getByRole('button', { name, exact: true }).click();
    };
    await dashboardTab('Figures');
    const indicators = dho.page.locator('section', { has: dho.page.getByRole('heading', { name: 'District indicators' }) }).last();
    let fromService = false;
    for (let i = 0; i < 20 && !fromService; i++) {
        fromService = /Source: district service/.test(await indicators.innerText().catch(() => ''));
        if (!fromService) await dho.page.waitForTimeout(1000);
    }
    check('the command centre\'s district totals come from the district service', fromService, (await indicators.innerText().catch(() => '')).slice(0, 300));
    if (fromService) await noViolations(dho.page, 'Command centre with the district service\'s totals');
    await dashboardTab('Devices');
    const devicesPanel = dho.page.getByRole('region', { name: 'Devices and unsent records' });
    let listed = 0;
    for (let i = 0; i < 20 && listed < 2; i++) {
        await dho.page.waitForTimeout(1500);
        if (i % 5 === 4) await dashboardTab('Devices');
        listed = await devicesPanel.locator('tbody tr').count().catch(() => 0);
    }
    check('…and its devices panel lists the phones that have checked in (the ANM\'s and the MO\'s)', listed >= 2, `${listed} device(s)`);
    if (listed) await noViolations(dho.page, 'Command centre, devices');
    await go(dho.page, '/audit', '739104');
    await dho.page.getByRole('button', { name: 'Record access log', exact: true }).click();
    const accessLog = dho.page.getByRole('region', { name: 'District record service access log' });
    await accessLog.waitFor({ timeout: 20000 }).catch(() => {});
    const logText = (await accessLog.count()) ? await accessLog.innerText() : '';
    check('the access log names the ANM\'s upload of the patient record',
        /POST \/api\/v1\/records\/patients/.test(logText) && /patient PAT-/.test(logText), logText.slice(0, 300));
    check('…and the MO reading the PHC\'s pre-arrival board', /GET \/api\/v1\/records\/incoming\?facility_id=phc-bhamragad/.test(logText));
    if (logText) await noViolations(dho.page, 'Audit screen');
    await go(dho.page, '/data', '739104');
    await dho.page.getByRole('button', { name: /Patient records\s*patient_records/ }).click({ timeout: 20000 }).catch(() => {});
    await dho.page.waitForTimeout(1000);
    check('the data page reads the district store', (await dho.page.locator('body').innerText()).includes('Test Patient Pemgiri'));
    const stored = (await dho.page.locator('body').textContent()) ?? '';
    check('…and the record there carries the patient\'s data notice and consent', stored.includes('dataConsent') && stored.includes('ANM-KOT-0001'), stored.slice(0, 200));
    await dho.page.getByRole('button', { name: 'Pilot study', exact: true }).click();
    let reviewed = false;
    for (let i = 0; i < 15 && !reviewed; i++) {
        reviewed = /Clinician reviews\s*1\s/i.test(await dho.page.locator('body').innerText());
        if (!reviewed) await dho.page.waitForTimeout(1500);
    }
    const dhoHolds = reviewed ? '' : JSON.stringify({ ...(await atRest(dho.page)), text: undefined });
    check('the DHO\'s pilot panel counts that review — an edit made after registration, carried by the relay', reviewed, `DHO device holds ${dhoHolds}`);

    console.log('\n5. REVOCATION');
    await go(admin.page, '/admin', '135790');
    await admin.page.getByRole('searchbox', { name: 'Search users' }).fill('MO-BHA-0001');
    await admin.page.getByRole('button', { name: 'Edit Test MO Dhandarphal' }).click();
    await admin.page.getByLabel('Active').uncheck();
    await admin.page.getByRole('button', { name: 'Save changes' }).click();
    await until(async () => toasts.filter(t => t === 'admin: Test MO Dhandarphal saved on the network').length >= 2, 'the deactivation to save', 10000).catch(() => {});
    check('the Super Admin deactivates the MO without resetting their PIN', toasts.filter(t => t === 'admin: Test MO Dhandarphal saved on the network').length >= 2,
        toasts.filter(t => t.startsWith('admin')).slice(-3).join(' | '));
    const moAgain = await device('mo-again');
    check('the deactivated MO cannot sign in', (await signIn(moAgain.page, 'MO-BHA-0001', '615273')) === '/staff/login');
    await mo.page.waitForTimeout(3000); // past the district service's revocation cache (2 s here)
    // Asked with the session's own token, as the pre-arrival board asks (at the address the app was built with: its CSP allows only that).
    const serviceAnswer = await mo.page.evaluate(async district => {
        const session = JSON.parse(sessionStorage.getItem('nalammesh-staff-session') ?? 'null')?.state?.session;
        if (!session?.token) return 'no session on the device';
        const r = await fetch(`${district}/api/v1/records/incoming?facility_id=phc-bhamragad`, { headers: { Authorization: `Bearer ${session.token}` } });
        return r.status;
    }, `http://localhost:${districtPort}`);
    check('the MO\'s open session is refused by the district service', serviceAnswer === 401 || serviceAnswer === 403, String(serviceAnswer));
    await mo.page.goto(`${APP}/incoming`);
    const moRecords = await openRecords(mo.page, '615273');
    await mo.page.waitForTimeout(1500);
    check('…and their PIN no longer opens the records on their phone', moRecords !== 'opened' && !(await mo.page.locator('body').innerText()).includes('Test Patient Pemgiri'), moRecords);

    console.log('\n6. RELAY RESTART');
    await stop(relay, relayPort);
    relay = startRelay('864213');
    await until(() => healthy(`${RELAY}/health`), 'the restarted relay');
    const uptime = (await (await fetch(`${RELAY}/health`)).json()).uptime;
    check('the relay really restarted', uptime < 30, `uptime ${uptime}`);
    check('the ANM still signs in: the store file kept the account', (await signIn((await device('anm-again')).page, 'ANM-KOT-0001', '482913')) === '/my-dashboard');
    check('…and the new bootstrap PIN is ignored, since a Super Admin exists', (await signIn((await device('admin-new-pin')).page, 'ADMIN-01', '864213')) === '/staff/login');

    console.log('\n7. REPLACEMENT PHONE');
    await stop(relay, relayPort);
    await go(anm.page, '/opd', '482913');
    const heldBefore = (await atRest(anm.page)).patients;
    await anm.page.locator('#opd-name').fill('Second Patient Pemgiri');
    await anm.page.locator('#opd-age').fill('41');
    await anm.page.getByRole('radiogroup', { name: 'Sex' }).getByRole('radio', { name: 'Male', exact: true }).click();
    await anm.page.locator('#opd-village').fill('Pemgiri');
    await anm.page.getByLabel(/^SpO2/).fill('98');
    await anm.page.getByLabel(/^Pulse/).fill('78');
    await anm.page.getByLabel('Systolic').fill('118');
    await anm.page.getByLabel('Diastolic').fill('76');
    await anm.page.getByLabel(/^Respiratory rate/).fill('16');
    await anm.page.getByRole('radiogroup', { name: /Consciousness/ }).getByRole('radio', { name: 'Alert' }).click();
    await anm.page.locator('input[name="opd-consent-basis"][value="CONSENT"]').check();
    await anm.page.getByRole('button', { name: 'Run triage' }).click();
    await anm.page.getByText(/GEN-\d+/).first().waitFor({ timeout: 60000 }).catch(() => {});
    // A production district service refuses a token it cannot check with the
    // relay (a deactivated account must not outlive a relay outage), so the
    // record waits on the device and goes up when the relay is back.
    await until(async () => (await atRest(anm.page)).patients > heldBefore, 'the patient saved on the device', 30000).catch(() => {});
    await sleep(4000);
    const whileDown = await atRest(anm.page);
    check('with the relay down, the new patient is saved on the device and waits to upload', whileDown.patients === heldBefore + 1 && whileDown.waiting >= 1,
        JSON.stringify({ heldBefore, ...whileDown, text: undefined }));
    relay = startRelay('864213');
    await until(() => healthy(`${RELAY}/health`), 'the relay, back');
    await until(async () => {
        await anm.page.evaluate(() => window.dispatchEvent(new Event('online')));
        return (await atRest(anm.page)).waiting === 0;
    }, 'the upload to the district service', 150000).catch(() => {});
    check('…and reaches the district service once the relay is back', (await atRest(anm.page)).waiting === 0);
    // The phone is lost, and the relay no longer has its patients: it keeps them
    // for a while only (server/relay/store.ts). What the replacement lacks is at
    // the district service and nowhere else.
    await anm.context.close();
    await stop(relay, relayPort);
    writeFileSync(STORE_FILE, JSON.stringify({ ...JSON.parse(readFileSync(STORE_FILE, 'utf8')), patients: [] }));
    relay = startRelay('864213');
    await until(() => healthy(`${RELAY}/health`), 'the relay, without its patient records');
    const replacement = await device('replacement');
    check('the ANM signs in on a replacement phone', (await signIn(replacement.page, 'ANM-KOT-0001', '482913')) === '/my-dashboard');
    const offer = replacement.page.getByRole('button', { name: /^Restore \d+ records?$/ });
    await offer.waitFor({ timeout: 20000 }).catch(() => {});
    check('the phone offers to restore what the district service holds and it lacks', (await offer.count()) === 1);
    if (await offer.count()) {
        await noViolations(replacement.page, 'My work today, with the restore offer');
        await offer.click();
        await until(async () => toasts.some(t => /^replacement: \d+ patient records? restored from the district service$/.test(t)), 'the restore', 30000).catch(() => {});
    }
    // Read as the app shows them: at rest they are sealed.
    const today = replacement.page.locator('section', { has: replacement.page.getByRole('heading', { name: 'Patients registered today' }) }).last();
    await today.getByText('Second Patient Pemgiri').waitFor({ timeout: 15000 }).catch(() => {});
    const held = await today.innerText().catch(() => '');
    check('…and then holds the patient only the district service had', held.includes('Second Patient Pemgiri'), held.slice(0, 300));
    check('…as well as the earlier one', held.includes('Test Patient Pemgiri'), held.slice(0, 300));
    const replacementDisk = await atRest(replacement.page);
    check('…sealed at rest, as the old phone held them', replacementDisk.patients >= 2 && replacementDisk.sealed === replacementDisk.patients && !replacementDisk.text.includes('Test Patient Pemgiri') && !replacementDisk.text.includes('Second Patient Pemgiri'),
        JSON.stringify({ ...replacementDisk, text: replacementDisk.text.slice(0, 120) }));
    check('the offer goes away once nothing is missing', (await replacement.page.getByRole('button', { name: /^Restore \d+ records?$/ }).count()) === 0);

    check('no page threw an error', pageErrors.length === 0, pageErrors.join(' | '));
} catch (err) {
    failures.push(`stopped: ${err.message}`);
    console.log(`\n The check stopped: ${err.message}`);
} finally {
    await browser?.close();
    await Promise.all([...children].map(child => stop(child)));
    appServer.close();
}

if (failures.length) {
    console.log(`\n── what the screens said ──\n  ${toasts.slice(-25).join('\n  ')}`);
    for (const name of ['relay', 'district']) {
        try { console.log(`\n── ${name} log (last lines) ──\n${readFileSync(join(WORK, `${name}.log`), 'utf8').split('\n').slice(-15).join('\n')}`); } catch { /* none */ }
    }
}
console.log(failures.length === 0
    ? '\nThe production flow works end to end: accounts, registration, referral, pre-arrival board, access log, revocation, restart and a replacement phone.\n'
    : `\n${failures.length} problem(s) in the production flow.\n`);
process.exit(failures.length === 0 ? 0 : 1);
