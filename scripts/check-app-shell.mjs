/**
 * The apps' web view, emulated in Chromium — `npm run check:app-shell` (after `npm run build`)
 *
 * The Android and iOS apps load the static export from inside the app, where
 * Capacitor answers every address without a file extension with the root
 * index.html, and a missing file with 404 on Android or a failed request on
 * iOS (lib/native/openAt.ts). This serves out/ both ways, gives the page the
 * native bridge each platform injects, and checks on every pull request what
 * the emulator and simulator runs check more slowly, or cannot check at all:
 *
 *   1. OPEN AT       each screen loaded at its own address renders itself, not
 *                    the home screen, by the script in <head> and not the
 *                    fallback, with no hydration error (as Android and as
 *                    iOS, and in a browser whose words for a date are not
 *                    those of the build); a screen behind sign-in goes to /403
 *                    cleanly; a screen loaded twice in a row opens both times
 *   2. NO SCREEN     an address with no screen ends on the home screen after
 *                    one load and stays there, and the next link then opens
 *                    its screen without loading the page again (both ways)
 *   3. SYSTEM BARS   from WebView 140, Capacitor runs the web view under
 *                    Android's system bars and sets their sizes on the page as
 *                    --safe-area-inset-*; the page must pad itself: the header
 *                    below the status bar, each bar's backdrop its size, no
 *                    fixed control under a bar, nothing scrolling sideways
 *                    (phone upright and turned, tablet). No emulator image in
 *                    CI has such a WebView yet (docs/MOBILE.md, "Testing").
 *
 * An emulation: the emulator and simulator runs (.github/workflows/mobile.yml)
 * remain the test of the real web views. Needs a Chromium that Playwright can
 * launch, as check:a11y does.
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';

const ROOT = new URL('../out/', import.meta.url).pathname;
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain',
};

async function isFile(p) {
    try { return (await stat(p)).isFile() ? p : null; } catch { return null; }
}

/**
 * Capacitor's serving inside the apps: no extension, the root index.html. A
 * missing file is a 404 on Android; on iOS the request fails.
 */
async function serve(platform) {
    const server = createServer(async (req, res) => {
        const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
        const last = path.split('/').pop() ?? '';
        const found = path === '/' || !last.includes('.') ? join(ROOT, 'index.html') : await isFile(join(ROOT, path));
        if (!found) {
            if (platform === 'ios') req.socket.destroy();
            else res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'content-type': TYPES[extname(found)] ?? 'application/octet-stream' });
        res.end(await readFile(found));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { server, base: `http://127.0.0.1:${server.address().port}` };
}
const SERVERS = { android: await serve('android'), ios: await serve('ios') };

// What each platform's Capacitor puts on the page before it loads.
const BRIDGES = {
    android: () => { window.androidBridge = { postMessage() {} }; },
    ios: () => { window.webkit = { messageHandlers: { bridge: { postMessage() {} } } }; },
};

/**
 * The words a browser has for a date differ by maker and version ("11 Sep" on
 * an iPhone, "11 Sept" in Chrome and in the Node that builds the pages). Every
 * date this browser writes gets a mark, a hair space, so one on a pre-built
 * screen fails the hydration checks below as it does on the iPhone.
 */
const OTHER_DATES = () => {
    for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
        const own = Date.prototype[name];
        Date.prototype[name] = function (...args) { return `${own.apply(this, args)}\u200A`; };
    }
    const own = Object.getOwnPropertyDescriptor(Intl.DateTimeFormat.prototype, 'format').get;
    Object.defineProperty(Intl.DateTimeFormat.prototype, 'format', {
        configurable: true,
        get() { const format = own.call(this); return date => `${format(date)}\u200A`; },
    });
};

let failed = 0;
function check(ok, label) {
    console.log(`${ok ? ' PASS' : ' FAIL'} ${label}`);
    if (!ok) failed += 1;
}

const browser = await chromium.launch();

async function open(platform, { viewport = { width: 412, height: 915 }, insets = null } = {}) {
    const context = await browser.newContext({ viewport, baseURL: SERVERS[platform].base });
    await context.addInitScript(BRIDGES[platform]);
    await context.addInitScript(OTHER_DATES);
    if (insets) {
        // Capacitor's SystemBars, under the bars (WebView 140 and newer).
        await context.addInitScript(sizes => {
            const set = () => {
                for (const [side, px] of Object.entries(sizes)) document.documentElement.style.setProperty(`--safe-area-inset-${side}`, `${px}px`);
            };
            if (document.documentElement) set();
            else document.addEventListener('DOMContentLoaded', set);
        }, insets);
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(`${new URL(page.url()).pathname}: ${error.message.slice(0, 160)}`));
    // Document loads of the page, and requests made by NativeDeepLink's fallback.
    const seen = { loads: 0, fallback: 0 };
    page.on('request', request => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) seen.loads += 1;
        if (request.url().includes('opened=app')) seen.fallback += 1;
    });
    return { context, page, errors, seen };
}

const heading = page => page.evaluate(() => document.querySelector('h1')?.textContent?.trim() ?? '');

async function goTo(page, path, expect = path) {
    await page.goto(path).catch(() => {});
    const { pathname } = new URL(expect, 'http://x');
    await page.waitForFunction(p => window.location.pathname === p && document.querySelector('h1'), pathname, { timeout: 20_000 }).catch(() => {});
    await page.waitForTimeout(1500);
}

const SCREENS = ['/staff/login', '/facilities', '/emergency', '/reply'];

try {
    console.log('\n1. OPEN AT');
    let home = '';
    for (const platform of ['android', 'ios']) {
        const { context, page, errors, seen } = await open(platform);
        await goTo(page, '/');
        home = await heading(page);
        check(home !== '' && (await page.evaluate(() => document.documentElement.dataset.platform)) === platform,
            `${platform}: the home screen renders, as the ${platform} app`);
        // The last screen twice in a row: the first load's note must be cleared.
        for (const path of [...SCREENS, SCREENS[SCREENS.length - 1]]) {
            await goTo(page, path);
            const where = new URL(page.url()).pathname;
            const title = await heading(page);
            check(where === path && title !== '' && title !== home, `${platform} ${path}: renders itself (${title || 'no heading'})`);
        }
        // Behind sign-in: the guard sends a signed-out visitor on to /403, and
        // the home screen's HTML under /referrals would not hydrate cleanly.
        await goTo(page, '/referrals', '/403');
        const refused = new URL(page.url());
        check(refused.pathname === '/403' && refused.searchParams.get('from') === '/referrals', `${platform} /referrals: signed out, goes to ${refused.pathname}${refused.search}`);
        check(seen.fallback === 0, `${platform}: every screen opened by the script in <head>, none by the fallback (${seen.fallback} fallback request(s))`);
        check(errors.length === 0, `${platform}: no uncaught error, hydration included${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
        await context.close();
    }

    console.log('\n2. NO SCREEN');
    for (const platform of ['android', 'ios']) {
        const { context, page, errors, seen } = await open(platform);
        await page.goto('/no-such-screen').catch(() => {});
        await page.waitForTimeout(5000);
        const loaded = () => page.evaluate(() => performance.timeOrigin).catch(() => null);
        const first = await loaded();
        await page.waitForTimeout(2000);
        const stayed = first !== null && first === await loaded();
        const where = new URL(page.url()).pathname;
        const title = await heading(page);
        check(where === '/' && title === home, `${platform}: an address with no screen ends on the home screen (${where}: ${title || 'no heading'})`);
        check(stayed && seen.loads === 1, `${platform}: the page loaded once and stayed (${seen.loads} load(s))`);
        const before = seen.loads;
        await page.locator('a[href="/facilities"]:visible').first().click({ timeout: 10_000 }).catch(() => {});
        const moved = await page.waitForFunction(() => window.location.pathname === '/facilities', null, { timeout: 15_000 }).then(() => true, () => false);
        await page.waitForTimeout(1000);
        check(moved && seen.loads === before, `${platform}: the next link opens its screen without loading the page again (${seen.loads - before} load(s))`);
        check(errors.length === 0, `${platform}: no uncaught error${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
        await context.close();
    }

    console.log('\n3. SYSTEM BARS (Android, WebView 140 and newer)');
    const SHAPES = [
        { name: 'phone upright', viewport: { width: 412, height: 915 }, insets: { top: 52, right: 0, bottom: 48, left: 0 } },
        { name: 'phone turned', viewport: { width: 915, height: 412 }, insets: { top: 28, right: 48, bottom: 0, left: 0 } },
        { name: 'tablet', viewport: { width: 800, height: 1280 }, insets: { top: 40, right: 0, bottom: 48, left: 0 } },
    ];
    for (const { name, viewport, insets } of SHAPES) {
        const { context, page, errors } = await open('android', { viewport, insets });
        for (const path of ['/', '/facilities', '/staff/login']) {
            await goTo(page, path);
            const facts = await page.evaluate(() => {
                const css = getComputedStyle(document.documentElement);
                const px = name => parseFloat(css.getPropertyValue(name)) || 0;
                const box = selector => {
                    const element = document.querySelector(selector);
                    if (!element || getComputedStyle(element).display === 'none') return null;
                    const r = element.getBoundingClientRect();
                    return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
                };
                const sides = { top: px('--sat'), right: px('--sar'), bottom: px('--sab'), left: px('--sal') };
                const header = document.querySelector('header')?.getBoundingClientRect();
                const [width, height] = [window.innerWidth, window.innerHeight];
                // A control fixed to the screen that a bar would cover.
                const covered = [...document.querySelectorAll('a, button, input, select, textarea, [role="button"]')].filter(element => {
                    const style = getComputedStyle(element);
                    const r = element.getBoundingClientRect();
                    if (style.visibility === 'hidden' || r.width === 0 || r.height === 0) return false;
                    let fixed = false;
                    for (let e = element; e; e = e.parentElement) if (getComputedStyle(e).position === 'fixed') { fixed = true; break; }
                    return fixed && (r.top < sides.top - 1 || r.bottom > height - sides.bottom + 1 || r.left < sides.left - 1 || r.right > width - sides.right + 1);
                }).map(element => (element.getAttribute('aria-label') || element.textContent || element.tagName).trim().slice(0, 40));
                return {
                    sides,
                    headerTop: header ? header.top + window.scrollY : null,
                    backdrops: { top: box('.system-bar-backdrop--top'), right: box('.system-bar-backdrop--right'), bottom: box('.system-bar-backdrop--bottom'), left: box('.system-bar-backdrop--left') },
                    width, height,
                    scrollWidth: document.documentElement.scrollWidth,
                    covered,
                };
            });
            const label = `${name} ${path}`;
            const sized = Object.entries(insets).every(([side, size]) => {
                const b = facts.backdrops[side];
                if (size === 0) return !b || (side === 'top' || side === 'bottom' ? b.height === 0 : b.width === 0);
                if (!b) return false;
                const thickness = side === 'top' || side === 'bottom' ? b.height : b.width;
                const edge = { top: b.top === 0, bottom: Math.round(b.bottom) === facts.height, left: b.left === 0, right: Math.round(b.right) === facts.width }[side];
                return Math.abs(thickness - size) <= 1 && edge;
            });
            check(Object.entries(insets).every(([side, size]) => facts.sides[side] === size), `${label}: the page takes the bars' sizes from Capacitor (${JSON.stringify(facts.sides)})`);
            check(facts.headerTop !== null && facts.headerTop >= insets.top, `${label}: the header starts below the status bar (${facts.headerTop} ≥ ${insets.top})`);
            check(sized, `${label}: each bar's backdrop is the bar's size, at its edge`);
            check(facts.covered.length === 0, `${label}: no fixed control under a bar${facts.covered.length ? `: ${facts.covered.join(', ')}` : ''}`);
            check(facts.scrollWidth <= facts.width, `${label}: nothing scrolls sideways (${facts.scrollWidth} px in ${facts.width} px)`);
        }
        check(errors.length === 0, `${name}: no uncaught error${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}`);
        await context.close();
    }
} finally {
    await browser.close();
    for (const { server } of Object.values(SERVERS)) server.close();
}

console.log(failed ? `\n${failed} check(s) failed.` : '\nEvery check passed.');
process.exit(failed ? 1 : 0);
