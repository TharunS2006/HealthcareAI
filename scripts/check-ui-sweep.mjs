/**
 * Whole-app UI sweep — `npm run check:ui` (after `npm run build`)
 *
 * Serves the static export in out/ and, for a visitor and every evaluation
 * role, opens every exported page and:
 *   1. in English at desktop width, clicks every visible, enabled control on
 *      the page one by one (skipping ones that sign out, delete, reset, print,
 *      download, dial or leave the site), returning to the page after each;
 *   2. opens it again in Hindi and Marathi;
 *   3. opens it at phone width (375 px).
 * A page fails on an uncaught exception, a React error, an error screen, a
 * same-origin file that fails to load, records that stay locked after the PIN,
 * the session having changed hands, <html lang> not matching the language
 * being checked, or (at phone width) a page still wider than the screen once
 * its motion has finished — the failure names the element. Console errors from the mesh relay or
 * district service not running (connection refused) are counted separately
 * and do not fail it. Forms are exercised by check:production, not here.
 *
 * All seven take most of an hour. `npm run check:ui -- visitor "ANM / Nurse"`
 * opens it as those only, which is how CI splits the work.
 */

import { createServer } from 'node:http';
import { readFile, stat, readdir } from 'node:fs/promises';
import { extname, join, normalize, relative } from 'node:path';
import { chromium } from 'playwright';

const ROOT = new URL('../out/', import.meta.url).pathname;
const ALL_ROLES = ['visitor', 'ANM / Nurse', 'Medical Officer', 'Hospital Admin', 'Specialist Doctor', 'District Health Officer', 'Super Admin'];
const asked = process.argv.slice(2);
const unknown = asked.filter(role => !ALL_ROLES.includes(role));
if (unknown.length) {
    console.error(`No such role: ${unknown.join(', ')}. Choose from: ${ALL_ROLES.join(', ')}.`);
    process.exit(1);
}
const ROLES = asked.length ? asked : ALL_ROLES;
const SKIP = /sign ?out|log ?out|lock|delete|remove|reset|clear|wipe|erase|revoke|deactivate|discard|print|download|export|install|call |dial|tel:|share|copy link|reload|refresh app|update now/i;
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain',
};
// Only the relay (:3001) and district service (:8000) not running — never a stack trace from this server.
const NOISE = /(127\.0\.0\.1|localhost):(3001|8000)\b|ERR_CONNECTION_REFUSED|WebSocket connection to|socket\.io|xhr poll error|websocket error|Relay request failed/i;
const ROLE_OF = { 'ANM / Nurse': 'ANM', 'Medical Officer': 'MO', 'Hospital Admin': 'HOSPITAL_ADMIN', 'Specialist Doctor': 'SPECIALIST', 'District Health Officer': 'DHO', 'Super Admin': 'SUPER_ADMIN' };
// Sign-in pages are not swept by clicking: their account buttons would sign the sweep in as someone else.
const NO_CLICK = new Set(['/staff/login', '/login']);
// lib/auth/users.ts DEMO_PIN: the evaluation accounts' public PIN.
const DEMO_PIN = '2468';

async function htmlPages(dir = ROOT) {
    const out = [];
    for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { if (e.name !== '_next') out.push(...await htmlPages(p)); }
        else if (e.name.endsWith('.html')) out.push('/' + relative(ROOT, p).replace(/\.html$/, '').replace(/(^|\/)index$/, ''));
    }
    return out.map(p => p === '/' ? '/' : p.replace(/\/$/, '')).filter(p => !['/404', '/403'].includes(p)).sort();
}

async function isFile(p) { try { return (await stat(p)).isFile() ? p : null; } catch { return null; } }
const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    const base = join(ROOT, path);
    const found = (await isFile(base)) || (await isFile(`${base}.html`)) || (await isFile(join(base, 'index.html')));
    if (!found) { res.writeHead(404, { 'content-type': TYPES['.html'] }); res.end(await readFile(join(ROOT, '404.html'))); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(found)] ?? 'application/octet-stream' });
    res.end(await readFile(found));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const PAGES = [...await htmlPages(), '/record?id=p-gad-1001'];

const browser = await chromium.launch();
const failures = [];
let noise = 0, pagesOpened = 0, clicks = 0, skipped = 0;
const untranslated = [];
const transient = [];

/** Collect a page's errors into `sink` until the returned function is called. */
function watch(page, sink) {
    const listeners = {
        pageerror: e => sink.push(`uncaught: ${e.message.split('\n').slice(0, 2).join(' ')}`),
        console: m => {
            if (m.type() !== 'error') return;
            const t = m.text();
            if (NOISE.test(t)) { noise++; return; }
            sink.push(`console.error: ${t.slice(0, 200)}`);
        },
        response: r => {
            if (r.url().startsWith(BASE) && r.status() >= 400 && !/\.txt(\?|$)/.test(r.url())) sink.push(`HTTP ${r.status()} ${r.url().slice(BASE.length)}`);
        },
        // A request the page gave up on itself, by moving to another page, is no fault.
        requestfailed: r => {
            const why = r.failure()?.errorText;
            if (r.url().startsWith(BASE) && why !== 'net::ERR_ABORTED') sink.push(`did not load: ${r.url().slice(BASE.length)} (${why})`);
        },
    };
    for (const [event, listener] of Object.entries(listeners)) page.on(event, listener);
    return () => { for (const [event, listener] of Object.entries(listeners)) page.off(event, listener); };
}

async function signIn(context, role) {
    const page = await context.newPage();
    if (role !== 'visitor') {
        await page.goto(`${BASE}/staff/login`);
        await page.getByRole('button', { name: new RegExp(role.replace(/[/]/g, '\\/')) }).first().click();
        await page.waitForURL(u => !u.pathname.startsWith('/staff/login'), { timeout: 20000 });
    }
    return page;
}

// This server's own requests still in flight, per tab. The relay and the district
// service are not running here, and the app retries them for as long as a page is
// open, so 'networkidle' never comes: waiting for it cost 4 s on every load and
// every click that navigated (a 90-minute sweep). Settle on this server's files.
const inflight = new WeakMap();
function track(page) {
    const open = new Set();
    inflight.set(page, open);
    page.on('request', r => { if (r.url().startsWith(BASE)) open.add(r); });
    page.on('requestfinished', r => open.delete(r));
    page.on('requestfailed', r => open.delete(r));
}

/** Wait for running animations (not endless ones like spinners) and web fonts, at most 2 s. */
async function animationsDone(page) {
    await page.evaluate(() => Promise.race([
        Promise.all([
            document.fonts?.ready,
            ...document.getAnimations()
                .filter(a => a.effect?.getComputedTiming?.().endTime !== Infinity)
                .map(a => a.finished.catch(() => {})),
        ]),
        new Promise(r => setTimeout(r, 2000)),
    ])).catch(() => {});
}

/** At least 600 ms after load, then until this server has been quiet for 400 ms (4 s at most). */
async function settle(page) {
    const open = inflight.get(page) ?? new Set();
    const start = Date.now();
    let quietSince = start;
    while (Date.now() - start < 4000) {
        if (open.size > 0) quietSince = Date.now();
        else if (Date.now() - start >= 600 && Date.now() - quietSince >= 400) break;
        await page.waitForTimeout(50);
    }
    await animationsDone(page);
}

/**
 * Whether React has taken the page over, waiting up to 15 s. Before that it is
 * the prebuilt file: in English whatever the reader chose, with buttons that do
 * nothing. On a busy machine that can last longer than settle() waits.
 */
async function started(page) {
    return page.waitForFunction(() => {
        const header = document.querySelector('.site-header');
        return Boolean(header) && Object.keys(header).some(k => k.startsWith('__reactFiber$'));
    }, null, { timeout: 15000 }).then(() => true, () => false);
}

/**
 * Open a page as a user at the device. A page load locks a signed-in user's
 * records (lib/security/vault.ts), so the PIN is entered as they would; the
 * Enter key works in every language.
 */
async function open(page, path) {
    inflight.get(page)?.clear();
    await page.goto(`${BASE}${path}`);
    if (!(await started(page))) console.error(`${path}: the app did not start within 15 s`);
    await settle(page);
    const pin = page.locator('#session-lock-pin');
    if (await pin.isVisible().catch(() => false)) {
        await pin.fill(DEMO_PIN);
        await pin.press('Enter');
        await page.locator('#nalammesh-session-lock').waitFor({ state: 'detached', timeout: 20000 }).catch(() => {});
        await settle(page);
    }
}

async function locked(page) {
    return page.evaluate(() => Boolean(document.getElementById('nalammesh-session-lock')));
}

/** How far the page reaches past the viewport, in px. */
async function overflowPx(page) {
    return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

/** The innermost elements reaching past the viewport that nothing clips — the ones to fix. */
async function widest(page) {
    return page.evaluate(() => {
        const w = window.innerWidth;
        const past = el => el.getBoundingClientRect().right > w + 0.5 && el.getBoundingClientRect().width > 0;
        const clipped = el => { for (let a = el.parentElement; a; a = a.parentElement) if (getComputedStyle(a).overflowX !== 'visible') return true; return false; };
        const offenders = [...document.body.querySelectorAll('*')].filter(el => past(el) && !clipped(el) && getComputedStyle(el).position !== 'fixed');
        const innermost = offenders.filter(el => !offenders.some(o => o !== el && el.contains(o)));
        return innermost.slice(0, 3).map(el => {
            const cls = String(el.className?.baseVal ?? el.className ?? '').trim().split(/\s+/).slice(0, 6).join('.');
            const text = (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 50);
            return `<${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}> ends at ${Math.round(el.getBoundingClientRect().right)}px${text ? ` "${text}"` : ''}`;
        }).join('; ') || 'no single element found';
    });
}

async function errorScreen(page) {
    return page.evaluate(() => /Application error|Unhandled Runtime Error|Something went wrong|System Encountered an Error|Minified React error/i.test(document.body?.innerText ?? ''));
}

/** The role this tab is signed in as (null when signed out), read from the persisted session. */
async function actingRole(page) {
    return page.evaluate(() => {
        try { return JSON.parse(sessionStorage.getItem('nalammesh-staff-session') ?? 'null')?.state?.session?.role ?? null; } catch { return 'unreadable'; }
    });
}

async function sweepRole(role) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    let page;
    try {
        page = await signIn(context, role);
        track(page);
    } catch (e) {
        failures.push({ role, path: '/staff/login', mode: 'sign in', errs: [`cannot sign in (an evaluation build is needed — run npm run build): ${String(e.message).split('\n')[0]}`] });
        await context.close();
        return;
    }
    for (const path of PAGES) {
        const errs = [];
        const listener = [];
        const unwatch = watch(page, listener);
        await open(page, path);
        pagesOpened++;
        const landed = new URL(page.url()).pathname;
        if (await errorScreen(page)) errs.push('error screen on load');
        if (await locked(page)) errs.push('the records stayed locked, so this page was checked behind the lock screen');
        // Click every control, re-querying after each click.
        const count = NO_CLICK.has(landed) ? 0 : await page.locator('button:visible, [role=tab]:visible, [role=switch]:visible, summary:visible, a[href^="#"]:visible').count();
        for (let i = 0; i < Math.min(count, 80); i++) {
            const el = page.locator('button:visible, [role=tab]:visible, [role=switch]:visible, summary:visible, a[href^="#"]:visible').nth(i);
            let name = '';
            try {
                name = ((await el.getAttribute('aria-label', { timeout: 500 })) || (await el.innerText({ timeout: 500 }))).trim().replace(/\s+/g, ' ').slice(0, 60);
                if (SKIP.test(name) || (await el.isDisabled({ timeout: 500 }))) { skipped++; continue; }
                await el.click({ timeout: 2000 });
                clicks++;
                await page.waitForTimeout(250);
                if (await errorScreen(page)) errs.push(`error screen after clicking "${name}"`);
                await page.keyboard.press('Escape').catch(() => {});
                if (new URL(page.url()).pathname !== landed) await open(page, path);
            } catch (e) {
                // A control that moved or closed with the previous click is not a failure.
                if (!/Timeout|detached|not attached|intercepts pointer|outside of the viewport|not visible|not stable/i.test(String(e.message))) errs.push(`click "${name}": ${String(e.message).split('\n')[0]}`);
            }
        }
        const acting = await actingRole(page);
        if (acting !== (ROLE_OF[role] ?? null)) errs.push(`the sweep is no longer signed in as ${role} (session role: ${acting})`);
        errs.push(...listener);
        unwatch();
        const unique = [...new Set(errs)];
        if (unique.length) failures.push({ role, path, mode: 'en desktop + clicks', errs: unique });
        process.stdout.write(`${unique.length ? 'FAIL' : 'PASS'} ${role.padEnd(24)} ${path}${landed !== path.split('?')[0] ? ` (→ ${landed})` : ''}\n${unique.map(e => `      ${e}\n`).join('')}`);
    }
    // Languages and phone width, load only.
    for (const [mode, setup] of [
        ['hi', async p => { await p.evaluate(() => localStorage.setItem('nalammesh-language-v2', JSON.stringify({ state: { language: 'hi' }, version: 2 }))); }],
        ['mr', async p => { await p.evaluate(() => localStorage.setItem('nalammesh-language-v2', JSON.stringify({ state: { language: 'mr' }, version: 2 }))); }],
        ['phone', async p => { await p.evaluate(() => localStorage.setItem('nalammesh-language-v2', JSON.stringify({ state: { language: 'en' }, version: 2 }))); await p.setViewportSize({ width: 375, height: 812 }); }],
    ]) {
        await setup(page);
        for (const path of PAGES) {
            const errs = [];
            const unwatch = watch(page, errs);
            await open(page, path);
            pagesOpened++;
            if (await errorScreen(page)) errs.push('error screen');
            if (await locked(page)) errs.push('the records stayed locked, so this page was checked behind the lock screen');
            const acting = await actingRole(page);
            if (acting !== (ROLE_OF[role] ?? null)) errs.push(`the sweep is no longer signed in as ${role} (session role: ${acting})`);
            // The page really is in the language this pass is checking, and says so to a screen reader.
            const expected = mode === 'phone' ? 'en' : mode;
            const lang = await page.evaluate(() => document.documentElement.lang);
            if (lang !== expected) errs.push(`<html lang> is "${lang}" on a page opened in ${expected}`);
            if (mode === 'phone') {
                const wide = await overflowPx(page);
                if (wide > 1) {
                    // Measure again once motion has finished: only an overflow that stays is a layout fault.
                    await page.waitForTimeout(1500);
                    await animationsDone(page);
                    const still = await overflowPx(page);
                    if (still > 1) errs.push(`page is ${still}px wider than a 375px phone — ${await widest(page)}`);
                    else transient.push(`${role} ${path}: ${wide}px wider than the phone just after loading, then fitted`);
                }
            } else {
                const latin = await page.evaluate(() => {
                    const main = document.querySelector('main') ?? document.body;
                    const words = (main.innerText.match(/[A-Za-z]{4,}/g) ?? []).length;
                    const deva = (main.innerText.match(/[ऀ-ॿ]+/g) ?? []).length;
                    return { words, deva };
                });
                if (latin.words > 3 * Math.max(latin.deva, 1) && latin.words > 40) untranslated.push(`${role} ${path} [${mode}]: ${latin.words} English words, ${latin.deva} Devanagari`);
            }
            unwatch();
            if (errs.length) failures.push({ role, path, mode, errs: [...new Set(errs)] });
        }
    }
    await context.close();
}

try {
    // Two roles at a time keeps the machine responsive.
    for (let i = 0; i < ROLES.length; i += 2) await Promise.all(ROLES.slice(i, i + 2).map(sweepRole));
} finally {
    await browser.close();
    server.close();
}

console.log(`\n${pagesOpened} page loads, ${clicks} clicks, ${skipped} controls skipped as destructive or disabled, ${noise} console errors from services not running (ignored).`);
if (untranslated.length) console.log(`\nMostly English in hi/mr (information, not a failure):\n  ${untranslated.join('\n  ')}`);
if (transient.length) console.log(`\nWider than the phone only for a moment after loading (information, not a failure):\n  ${transient.join('\n  ')}`);
if (failures.length) {
    console.log(`\n${failures.length} failure(s):`);
    for (const f of failures) console.log(` FAIL ${f.role} ${f.path} [${f.mode}]\n      ${f.errs.join('\n      ')}`);
    process.exit(1);
}
console.log(`\nEvery page opened, and every control clicked, without an error (${ROLES.join(', ')}).`);
