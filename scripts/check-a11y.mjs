/**
 * Accessibility check of the built pages — `npm run check:a11y` (after `npm run build`)
 *
 * GIGW 3.0 asks a government portal to meet WCAG 2.1 AA, and the
 * Accessibility Statement says this one is designed to. This serves the static
 * export in out/, signs in with each role's evaluation account where a page
 * needs one, and runs axe-core's WCAG 2.1 A and AA rules on every page listed
 * below. Any violation fails the check, with the element and the reason.
 *
 * Each page is a full load, which locks the records on the device
 * (lib/security/vault.ts): the check runs axe on that lock screen once per
 * role, then opens the records with the PIN, as staff would, and checks the
 * page itself. A signed-in page load that does not lock fails the check. A page
 * with tabs is checked once per tab.
 *
 * It needs an evaluation build (the default: it has the demo accounts) and a
 * Chromium that Playwright can launch — `npx playwright install chromium`
 * once, or PLAYWRIGHT_BROWSERS_PATH where one is already installed.
 * Automated rules catch roughly a third of WCAG failures; they are a floor,
 * not an audit, and a manual audit with assistive technology is still due.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const AXE = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
const ROOT = new URL('../out/', import.meta.url).pathname;

// Which screens the build has (lib/config/scope.ts). A closed one is the same page everywhere: /opd stands for all.
const { scope } = JSON.parse(await readFile(new URL('../config/district.json', import.meta.url), 'utf8'));
const FULL = (process.env.NEXT_PUBLIC_APP_SCOPE || scope) === 'FULL';
const full = (...entries) => (FULL ? entries : []);

const PAGES = {
    visitor: ['/', ...full('/services-info', '/login'), '/facilities', '/emergency', '/staff/login', '/privacy', '/terms',
        '/accessibility', '/rti', '/feedback', '/copyright', '/hyperlinking', '/reply'],
    'District Health Officer': [
        ['/dashboard', 'Figures', ...full('High-risk patients'), 'Devices', ...full('State figures')],
        ['/audit', 'Record access log'],
        ['/data', 'Pilot study'],
        '/registers',
    ],
    'Medical Officer': ['/referrals', '/incoming', '/registers', '/opd',
        ...full('/queue', '/medicine', '/diagnostics', '/appointments', '/followup', '/facility-resources')],
    'ANM / Nurse': ['/my-dashboard', '/referrals?new=1', '/registers', '/emergency', ...full('/teleconsult'), '/record?id=p-gad-1001'],
    'Super Admin': [['/admin', 'Role permissions', 'Facilities'], '/demo/simulation'],
};

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain',
};

async function isFile(p) {
    try { return (await stat(p)).isFile() ? p : null; } catch { return null; }
}

// The export's own URLs: /queue is out/queue.html.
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
    res.end(await readFile(found));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const BASE = `http://127.0.0.1:${server.address().port}`;

// lib/auth/users.ts DEMO_PIN: the evaluation accounts' public PIN.
const DEMO_PIN = '2468';

/** The records lock after a full page load: true when the lock screen came up. */
async function lockedRecords(page) {
    return page.locator('#session-lock-pin').waitFor({ state: 'visible', timeout: 6000 }).then(() => true, () => false);
}

/** Open the records with the PIN; true when the lock screen went away. */
async function openRecords(page) {
    await page.locator('#session-lock-pin').fill(DEMO_PIN);
    await page.getByRole('button', { name: /^Open records$/ }).click();
    return page.locator('#nalammesh-session-lock').waitFor({ state: 'detached', timeout: 20000 }).then(() => true, () => false);
}

async function axeViolations(page) {
    // A message fades in and out, and text measured mid-fade reads as low
    // contrast: while measuring, every fade is at its end.
    const noFades = await page.addStyleTag({ content: '*, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }' });
    await page.addScriptTag({ content: AXE });
    const violations = await page.evaluate(async () => {
        // eslint-disable-next-line no-undef
        const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } });
        return result.violations.map(v => ({
            id: v.id, impact: v.impact, help: v.help,
            nodes: v.nodes.slice(0, 5).map(n => `${n.target.join(' ')} — ${(n.any[0] ?? n.all[0] ?? n.none[0])?.message ?? ''}`),
        }));
    });
    await noFades.evaluate(el => el.remove());
    return violations;
}

function report(role, path, violations) {
    checked += 1;
    if (violations.length === 0) {
        console.log(` PASS ${role.padEnd(24)} ${path}`);
        return;
    }
    failed += 1;
    console.log(` FAIL ${role.padEnd(24)} ${path}`);
    for (const v of violations) console.log(`      [${v.impact}] ${v.id}: ${v.help}\n        ${v.nodes.join('\n        ')}`);
}

const browser = await chromium.launch();
let failed = 0;
let checked = 0;
try {
    for (const [role, paths] of Object.entries(PAGES)) {
        const context = await browser.newContext();
        const page = await context.newPage();
        if (role !== 'visitor') {
            await page.goto(`${BASE}/staff/login`);
            await page.getByRole('button', { name: new RegExp(role.replace(/[/]/g, '\\/')) }).first().click();
            await page.waitForURL(url => !url.pathname.startsWith('/staff/login'), { timeout: 20000 });
        }
        let lockScreenChecked = false;
        for (const [path, ...tabs] of paths.map(entry => [entry].flat())) {
            await page.goto(`${BASE}${path}`);
            if (role !== 'visitor') {
                if (!(await lockedRecords(page))) {
                    failed += 1;
                    console.log(` FAIL ${role.padEnd(24)} ${path} — the page load did not lock the records`);
                    continue;
                }
                if (!lockScreenChecked) {
                    await page.waitForTimeout(600);
                    report(role, '(the records lock screen)', await axeViolations(page));
                    lockScreenChecked = true;
                }
                if (!(await openRecords(page))) {
                    failed += 1;
                    console.log(` FAIL ${role.padEnd(24)} ${path} — the PIN did not open the records`);
                    continue;
                }
            }
            // The relay and district service are not running here and the app keeps
            // retrying them, so 'networkidle' never comes; uncapped it cost 30 s a page.
            await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
            await page.waitForTimeout(800);
            report(role, path, await axeViolations(page));
            for (const tab of tabs) {
                // A tab's name is followed by its count, where it has one.
                await page.getByRole('group').getByRole('button', { name: new RegExp(`^${tab}( ?\\(\\d+\\))?$`) }).click();
                await page.waitForTimeout(400);
                report(role, `${path}, ${tab}`, await axeViolations(page));
            }
        }
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}

console.log(failed === 0
    ? `\nAll ${checked} pages pass axe-core's WCAG 2.1 A/AA rules.\n`
    : `\n${failed} of ${checked} page(s) have WCAG 2.1 A/AA violations.\n`);
process.exit(failed === 0 ? 0 : 1);
