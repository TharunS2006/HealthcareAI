/**
 * Screen checks in a real browser: `npm run check:screens` (after `npm run build`).
 *
 * Each file in scripts/screens/ is one thing that once went wrong in front of a
 * user. It signs in to the evaluation build in out/, does what that person did,
 * and looks at what the screen says. To run only some of them, name them:
 * `npm run check:screens -- referral-drafts`.
 *
 * The relay and the district service are not running here, as on a phone with no
 * signal. A page that throws an error fails its check.
 */

import { createServer } from 'node:http';
import { readFile, readdir, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const ROOT = new URL('../out/', import.meta.url).pathname;
const SCREENS = new URL('./screens/', import.meta.url);
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain',
};
const isFile = async p => (await stat(p).catch(() => null))?.isFile() ? p : null;

const server = createServer(async (req, res) => {
    const path = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, ''));
    const found = (await isFile(path)) || (await isFile(`${path}.html`)) || (await isFile(join(path, 'index.html')));
    res.writeHead(found ? 200 : 404, { 'content-type': TYPES[extname(found ?? '.html')] ?? 'application/octet-stream' });
    res.end(await readFile(found ?? join(ROOT, '404.html')));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

const asked = process.argv.slice(2);
const names = (await readdir(SCREENS)).filter(f => f.endsWith('.mjs')).map(f => f.slice(0, -4)).sort();
const unknown = asked.filter(name => !names.includes(name));
if (unknown.length) {
    console.error(`No such check: ${unknown.join(', ')}. Choose from: ${names.join(', ')}.`);
    process.exit(1);
}

const browser = await chromium.launch();
let failed = 0;
const check = (ok, what, saw) => {
    console.log(` ${ok ? 'PASS' : 'FAIL'} ${what}${!ok && saw !== undefined ? ` (saw: ${JSON.stringify(saw)})` : ''}`);
    if (!ok) failed++;
};

/** A page of its own, signed in to the evaluation account with this role. */
async function signIn(role, options = {}) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block', ...options });
    await context.route(url => ['3001', '8000'].includes(url.port), route => route.abort('connectionrefused'));
    await context.routeWebSocket(/:(3001|8000)\//, socket => socket.close());
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on('pageerror', e => check(false, `no error in the page: ${e.message.split('\n')[0]}`));
    await page.goto(`${BASE}/staff/login`);
    await page.getByRole('button', { name: role }).first().click();
    await page.waitForURL(url => !url.pathname.startsWith('/staff/login'));
    return page;
}

/** Move inside the app as a link does, without loading it again (a full load asks for the PIN). */
async function go(page, path) {
    await page.evaluate(p => window.next.router.push(p), path);
    await page.waitForURL(`${BASE}${path}`);
}

for (const name of asked.length ? asked : names) {
    console.log(`\n${name}`);
    const before = failed;
    try {
        await (await import(new URL(`${name}.mjs`, SCREENS))).default({ signIn, go, check });
    } catch (e) {
        check(false, `the check ran to its end: ${e.message.split('\n')[0]}`);
    }
    if (failed === before) console.log(' done');
    await Promise.all(browser.contexts().map(c => c.close()));
}
await browser.close();
server.close();
console.log(failed ? `\n${failed} screen check(s) failed.` : '\nAll screen checks passed.');
process.exit(failed ? 1 : 0);
