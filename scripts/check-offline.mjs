/**
 * Offline check of the built app — `npm run check:offline` (after `npm run build`)
 *
 * The platform's first promise is that a sub-centre with no signal keeps
 * working. This serves the static export in out/, lets the service worker
 * install, signs in as an ANM (the evaluation account), then stops the server
 * outright — not a DevTools toggle, which has let requests through before —
 * and opens each screen below with a full page load, as after a phone restart.
 * Each must start (the app's JavaScript runs), stay on its own address, and
 * fetch no build file it does not have. A full load locks the records on the
 * device (lib/security/vault.ts): the PIN must open them with no network at
 * all, as it must for an ANM whose phone restarted out of signal.
 *
 * Before the server stops it also publishes "a new version" under an open tab,
 * whose next click must end on the page and not on the page's raw data file.
 *
 * It needs an evaluation build (the default: it has the demo accounts) and a
 * Chromium that Playwright can launch, as check:a11y does.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const ROOT = new URL('../out/', import.meta.url).pathname;

// The ANM's screens, and the public ones a citizen opens. The ANM is the user
// most often without signal; /my-dashboard is where they land after signing in.
const ROUTES = ['/my-dashboard', '/opd', '/followup', '/record', '/referrals', '/teleconsult', '/',
    '/emergency', '/facilities', '/services-info', '/privacy', '/registers', '/reply'];

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain',
};

async function isFile(p) {
    try { return (await stat(p)).isFile() ? p : null; } catch { return null; }
}

// Once a new version is published, an open tab cannot use the data files it fetches:
// they name parts of the app that this tab does not have.
let newVersion = false;
const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const base = join(ROOT, path);
    const found = (await isFile(base)) || (await isFile(`${base}.html`)) || (await isFile(join(base, 'index.html')));
    if (!found) {
        res.writeHead(404, { 'content-type': TYPES['.html'] });
        res.end(await readFile(join(ROOT, '404.html')));
        return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(found)] ?? 'application/octet-stream' });
    if (newVersion && extname(found) === '.txt') res.end((await readFile(found, 'utf8')).replace(/:I\[\d+,/g, ':I[999999999,'));
    else res.end(await readFile(found));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

// lib/auth/users.ts DEMO_PIN: the evaluation accounts' public PIN.
const DEMO_PIN = '2468';

/** After a full load the records are locked: open them with the PIN. 'not-locked' when there was no lock screen. */
async function openRecords(page) {
    const field = page.locator('#session-lock-pin');
    if (!(await field.waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false))) return 'not-locked';
    await field.fill(DEMO_PIN);
    await page.getByRole('button', { name: /^Open records$/ }).click();
    return page.locator('#nalammesh-session-lock').waitFor({ state: 'detached', timeout: 20000 }).then(() => 'opened', () => 'refused');
}

const browser = await chromium.launch();
let failed = 0;
try {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${BASE}/staff/login`);
    await page.getByRole('button', { name: /ANM/ }).first().click();
    await page.waitForURL(url => !url.pathname.startsWith('/staff/login'), { timeout: 20000 });

    // Installed means activated (install's own work finishes first) and in control.
    const installed = await page.waitForFunction(async () => {
        const registration = await navigator.serviceWorker.ready;
        return registration.active?.state === 'activated' && Boolean(navigator.serviceWorker.controller);
    }, null, { timeout: 60000, polling: 500 }).then(() => true, () => false);
    const cache = await page.evaluate(async () => {
        const name = (await caches.keys()).find(k => k.startsWith('nalammesh-'));
        const entries = name ? await (await caches.open(name)).keys() : [];
        return { name, pages: entries.filter(r => !r.url.includes('/_next/')).length, build: entries.filter(r => r.url.includes('/_next/static/')).length };
    });
    console.log(` service worker ${installed ? 'installed' : 'DID NOT INSTALL'}: ${cache.name ?? 'no cache'} — ${cache.pages} pages, ${cache.build} build files`);
    if (!installed) failed += 1;

    // Published under an open tab. The tab reads the page's data file, cannot use it, and must not show it.
    newVersion = true;
    const open = await context.newPage();
    await open.goto(`${BASE}/`);
    await open.locator('a[href="/feedback"]').last().click();
    const arrived = await open.waitForURL(`${BASE}/feedback`, { timeout: 15000 }).then(() => open.locator('h1').first().innerText({ timeout: 15000 }), () => '').catch(() => '');
    console.log(` ${arrived ? 'PASS' : 'FAIL'} a tab open while a new version is published goes on to the page it asked for${arrived ? '' : ` — ended on ${new URL(open.url()).pathname}`}`);
    if (!arrived) failed += 1;
    await open.close();
    newVersion = false;

    // Offline for real: no new connections, and the open ones dropped.
    server.close();
    server.closeAllConnections();
    const down = await fetch(`${BASE}/`).then(() => false, () => true);
    console.log(` server stopped: ${down}\n`);
    if (!down) throw new Error('the server is still answering; the check would prove nothing');

    for (const route of ROUTES) {
        const missing = [];
        const onFailed = r => { if (new URL(r.url()).pathname.startsWith('/_next/')) missing.push(new URL(r.url()).pathname); };
        const onResponse = r => { if (r.status() >= 400 && new URL(r.url()).pathname.startsWith('/_next/')) missing.push(`${r.status()} ${new URL(r.url()).pathname}`); };
        page.on('requestfailed', onFailed);
        page.on('response', onResponse);
        let error = '';
        await page.goto(`${BASE}${route}`, { waitUntil: 'load', timeout: 20000 }).catch(e => { error = e.message.split('\n')[0]; });
        const records = error ? 'not-locked' : await openRecords(page);
        await page.waitForTimeout(1500);
        const state = await page.evaluate(() => ({
            path: location.pathname,
            started: typeof window.next === 'object',
            offlinePage: document.title.startsWith('No network'),
        })).catch(() => ({ path: '?', started: false, offlinePage: false }));
        page.off('requestfailed', onFailed);
        page.off('response', onResponse);

        const problems = [
            error,
            records === 'not-locked' && 'the page load did not lock the records',
            records === 'refused' && 'the PIN did not open the records offline',
            !state.started && 'the app did not start',
            state.offlinePage && 'served the "not available offline" page',
            state.path !== route && `ended on ${state.path}`,
            missing.length > 0 && `${missing.length} build file(s) missing, e.g. ${missing.slice(0, 2).join(', ')}`,
        ].filter(Boolean);
        if (problems.length) failed += 1;
        console.log(` ${problems.length ? 'FAIL' : 'PASS'} ${route}${problems.length ? ` — ${problems.join('; ')}` : ' (records opened offline with the PIN)'}`);
    }
} finally {
    await browser.close();
    server.close();
}

console.log(failed === 0
    ? `\nAll ${ROUTES.length} screens open offline after install, with every file they need.\n`
    : `\n${failed} problem(s): see the lines marked FAIL.\n`);
process.exit(failed === 0 ? 0 : 1);
