/**
 * One referral, from the Sub-Centre to a hospital that does not have the app
 * and back — `npm run check:slip-reply` (after a build with
 * NEXT_PUBLIC_REPLY_URL set to any https address).
 *
 * It starts the relay and serves the static export in out/. An ANM refers a new
 * patient; the QR code on the slip is read from the screen as a camera would;
 * a second browser, with no account, opens what the code says and answers; and
 * the ANM sees the answer without touching anything. The slip must also stay
 * open while the referral is sent and while a tablet is turned: someone is
 * scanning it.
 *
 * It needs an evaluation build (the default: it has the demo accounts), port
 * 3001 free for the relay, and a Chromium that Playwright can launch.
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import jsQR from 'jsqr';
import { chromium } from 'playwright';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const ROOT = join(REPO, 'out');
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain',
};
// lib/auth/users.ts DEMO_PIN: the evaluation accounts' public PIN.
const DEMO_PIN = '2468';
const PATIENT = 'Kavita Test Pawar';
const NURSE = 'Sr. Test Jadhav, staff nurse';

async function isFile(p) {
    try { return (await stat(p)).isFile() ? p : null; } catch { return null; }
}
const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const base = join(ROOT, path);
    const found = (await isFile(base)) || (await isFile(`${base}.html`)) || (await isFile(join(base, 'index.html')));
    res.writeHead(found ? 200 : 404, { 'content-type': found ? TYPES[extname(found)] ?? 'application/octet-stream' : TYPES['.html'] });
    res.end(await readFile(found ?? join(ROOT, '404.html')));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

let failed = 0;
const check = (name, ok) => {
    console.log(` ${ok ? 'PASS' : 'FAIL'} ${name}`);
    if (!ok) failed++;
};

const RELAY = 'http://127.0.0.1:3001/health';
const answers = () => fetch(RELAY).then(r => r.ok, () => false);
if (await answers()) {
    console.error('Something already answers on port 3001. Stop it first: this check starts its own relay.');
    process.exit(1);
}
let relayLog = '';
const relay = spawn(process.execPath, [join(REPO, 'node_modules/tsx/dist/cli.mjs'), 'server/mesh-server.ts'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
relay.stdout.on('data', d => { relayLog += d; });
relay.stderr.on('data', d => { relayLog += d; });

const browser = await chromium.launch();
try {
    for (let i = 0; i < 60 && !(await answers()); i++) await new Promise(r => setTimeout(r, 500));

    const errors = [];
    const tab = async viewport => {
        const page = await (await browser.newContext({ viewport })).newPage();
        page.on('pageerror', e => errors.push(e.message));
        return page;
    };
    const slipOpen = page => page.getByRole('dialog', { name: 'Referral slip' }).isVisible();

    const anm = await tab({ width: 1280, height: 900 });
    await anm.goto(`${BASE}/staff/login`);
    await anm.getByRole('button', { name: /ANM/ }).first().click();
    await anm.waitForURL(url => !url.pathname.startsWith('/staff/login'));
    await anm.goto(`${BASE}/referrals?new=1`);
    // A full load locks the records on the device.
    const pin = anm.locator('#session-lock-pin');
    if (await pin.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false)) {
        await pin.fill(DEMO_PIN);
        await pin.press('Enter');
    }
    await anm.getByText('New patient', { exact: true }).click();
    await anm.locator('#nr-name').fill(PATIENT);
    await anm.locator('#nr-age').fill('26');
    await anm.getByRole('radio', { name: 'Female' }).check({ force: true });
    await anm.locator('#nr-village').fill('Pemgiri');
    await anm.getByRole('radio', { name: 'Consent given by the patient' }).check({ force: true });
    await anm.getByLabel('Chest pain or tightness').check({ force: true });
    await anm.getByRole('radiogroup', { name: 'Facility to refer to' }).getByRole('radio').first().check({ force: true });
    await anm.getByRole('button', { name: 'Send referral' }).click();

    // At once, while it is still being sent.
    await anm.getByRole('button', { name: 'Referral slip (QR code)' }).first().click();
    await anm.getByText('Sent through the referral network').waitFor({ state: 'attached' });
    check('the slip stays open while the referral is sent', await slipOpen(anm));
    await anm.setViewportSize({ width: 820, height: 1180 });
    await anm.waitForTimeout(500);
    check('the slip stays open when a tablet is turned', await slipOpen(anm));

    const SIZE = 1056;
    const pixels = await anm.getByRole('dialog', { name: 'Referral slip' }).evaluate(async (dialog, size) => {
        const svg = [...dialog.querySelectorAll('svg')].sort((a, b) => b.clientWidth - a.clientWidth)[0];
        const picture = new Image();
        picture.src = `data:image/svg+xml;base64,${btoa(new XMLSerializer().serializeToString(svg))}`;
        await picture.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
        const pen = canvas.getContext('2d');
        pen.fillStyle = '#fff';
        pen.fillRect(0, 0, size, size);
        pen.drawImage(picture, 0, 0, size, size);
        return [...pen.getImageData(0, 0, size, size).data];
    }, SIZE);
    const code = jsQR(new Uint8ClampedArray(pixels), SIZE, SIZE)?.data ?? '';
    const [address, slip] = code.split('#');
    check(`the slip's code is an address any phone opens (${address})`, /^https:\/\/.+\/reply$/i.test(address) && Boolean(slip));

    const hospital = await tab({ width: 375, height: 812 });
    await hospital.goto(`${BASE}/reply#${slip}`);
    await hospital.getByText(PATIENT).waitFor();
    check('the hospital reads the referral with no account', new URL(hospital.url()).pathname === '/reply');
    check('the patient is not left in the address bar', !hospital.url().includes('#'));
    await hospital.getByRole('radio', { name: 'Admitted' }).check({ force: true });
    await hospital.getByLabel('Details').fill('Ward 2, treatment started');
    await hospital.getByLabel('Your name and designation').fill(NURSE);
    await hospital.getByRole('button', { name: 'Send reply' }).click();
    check('the hospital answers', await hospital.getByText('Reply sent: Admitted').waitFor({ timeout: 15000 }).then(() => true, () => false));

    check('the ANM sees the answer, and who gave it', await anm.getByText(NURSE).first().waitFor({ state: 'attached', timeout: 20000 }).then(() => true, () => false));
    check(`no page threw an error${errors.length ? `: ${errors.join('; ')}` : ''}`, errors.length === 0);
} catch (error) {
    check(`the run ended early: ${error.message}\n${relayLog.slice(-800)}`, false);
} finally {
    await browser.close();
    server.close();
    relay.kill();
}
console.log(failed ? `\n${failed} check(s) failed.` : '\nA hospital without the app answers a referral from its slip.');
process.exit(failed ? 1 : 0);
