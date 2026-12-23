/**
 * Offline pre-cache rules — `npm run verify:service-worker`
 *
 * `npm run check:offline` (after a build, in a browser) proves the built app
 * opens with the server stopped. This covers the rules behind that without a
 * browser or a build:
 *
 *   1. every pre-cached route is a real page, and every role's home after
 *      sign-in is pre-cached — the ANM's dashboard once was not
 *   2. build-file names are read whole from pages, payloads and stylesheets:
 *      never half a name cut at a script-tag boundary, never a source map
 *   3. the post-build stamp fills in the build id and the complete file list,
 *      the stamped worker still parses, each build gets its own cache, and an
 *      unstamped worker still runs
 *   4. API calls and requests carrying a token go to the network and are never
 *      cached — Cache Storage is plain text on the device
 *   5. a reader is never left on a page's data file (privacy.txt), which is where
 *      Next.js sends a tab that was open while a new version was published; the
 *      worker sends them to the page, and so does vercel.json where no worker runs
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;
const SOURCE = readFileSync(join(ROOT, 'public/sw.js'), 'utf8');

const failures: string[] = [];
function check(label: string, condition: boolean, detail = '') {
    console.log(`  ${condition ? 'PASS' : 'FAIL'}  ${label}${condition ? '' : `\n        ${detail}`}`);
    if (!condition) failures.push(label);
}

interface Worker {
    PRECACHE_ROUTES: string[];
    CACHE_VERSION: string;
    CACHE_NAME: string;
    STAMPED: boolean;
    BUILD_ID: string;
    BUILD_ASSETS: string[];
    staticAssetsIn: (text: string) => Set<string>;
    listeners: string[];
    handlers: Map<string, (event: unknown) => void>;
}

/** Run a worker script in a bare context, as a browser would load it, and read its settings. */
function load(source: string): Worker {
    const listeners: string[] = [];
    const handlers = new Map<string, (event: unknown) => void>();
    const context = vm.createContext({
        self: {
            addEventListener: (type: string, handler: (event: unknown) => void) => { listeners.push(type); handlers.set(type, handler); },
            skipWaiting() {},
            clients: { claim() {} },
            location: { origin: 'http://localhost' },
        },
        console,
        URL,
    });
    vm.runInContext(source, context, { filename: 'sw.js' });
    const settings = vm.runInContext(
        '({ PRECACHE_ROUTES, CACHE_VERSION, CACHE_NAME, STAMPED, BUILD_ID, BUILD_ASSETS, staticAssetsIn })',
        context,
    ) as Omit<Worker, 'listeners' | 'handlers'>;
    return { ...settings, listeners, handlers };
}

console.log('\nNalamMesh — offline pre-cache rules\n');

// ── 1. What is pre-cached ────────────────────────────────────────────────────
console.log('Pre-cached routes:');
const worker = load(SOURCE);
check('the worker installs, activates and serves (all three handlers registered)',
    ['install', 'activate', 'fetch'].every(t => worker.listeners.includes(t)), worker.listeners.join(', '));

// '/404' is Next.js's own not-found page, which the export always writes.
const missingPages = worker.PRECACHE_ROUTES.filter(route => route !== '/404'
    && !existsSync(join(ROOT, 'app', route === '/' ? '' : route, 'page.tsx')));
check(`every one of the ${worker.PRECACHE_ROUTES.length} pre-cached routes is a page in app/`,
    missingPages.length === 0, `no page for: ${missingPages.join(', ')}`);

const { ROLE_HOME } = await import('../lib/auth/permissions');
const homes = Object.entries(ROLE_HOME) as [string, string][];
const homesMissing = homes.filter(([, route]) => !worker.PRECACHE_ROUTES.includes(route));
check('every role\'s home after sign-in is pre-cached (the ANM\'s dashboard above all)',
    homesMissing.length === 0, homesMissing.map(([role, route]) => `${role} → ${route}`).join(', '));
check('…and the sign-in page itself', worker.PRECACHE_ROUTES.includes('/staff/login'));

// ── 2. Reading build-file names ──────────────────────────────────────────────
console.log('\nBuild-file names read from pages and stylesheets:');
const page = [
    '<link rel="stylesheet" href="/_next/static/css/5517e41a6f794e14.css" data-precedence="next"/>',
    '<script src="/_next/static/chunks/webpack-4a1b.js" async></script>',
    // The inline payload, split across two script tags mid-name, as Next.js does.
    '<script>self.__next_f.push([1,"2:I[1,[\\"static/chunks/8660-f061e0e1df9928"])</script>',
    '<script>self.__next_f.push([1,"ab.js\\",\\"static/chunks/app/opd/page-1a2b.js\\"]"])</script>',
    '<script src="/_next/static/chunks/app/dashboard/%5Bid%5D/page-9c.js" async></script>',
    '<script src="/_next/static/chunks/main-app-77.js?dpl=dpl_abc" async></script>',
    '<!-- /_next/static/chunks/main-app-77.js.map -->',
].join('\n');
const names = worker.staticAssetsIn(page);
check('script and stylesheet tags are read', names.has('/_next/static/chunks/webpack-4a1b.js') && names.has('/_next/static/css/5517e41a6f794e14.css'), [...names].join(' '));
check('chunks the inline payload names without /_next/ are read, with the prefix added',
    names.has('/_next/static/chunks/app/opd/page-1a2b.js'), [...names].join(' '));
check('an encoded dynamic segment ([id]) is kept as written', names.has('/_next/static/chunks/app/dashboard/%5Bid%5D/page-9c.js'), [...names].join(' '));
check('a query string is not part of the name', names.has('/_next/static/chunks/main-app-77.js'), [...names].join(' '));
check('a name cut in two at a script-tag boundary is not requested',
    ![...names].some(n => n.includes('8660-f061e0e1df9928')), [...names].join(' '));
check('source maps are not cached', ![...names].some(n => n.endsWith('.map')), [...names].join(' '));
const css = '@font-face{font-family:x;src:url(/_next/static/media/e4af272c-s.p.woff2) format("woff2")}'
    + '.logo{background:url(/_next/static/media/logo.3f2a.svg)}';
const media = worker.staticAssetsIn(css);
check('fonts and images a stylesheet names are read',
    media.has('/_next/static/media/e4af272c-s.p.woff2') && media.has('/_next/static/media/logo.3f2a.svg'), [...media].join(' '));

// ── 3. The post-build stamp ──────────────────────────────────────────────────
console.log('\nThe post-build stamp:');
check('unstamped, the worker still runs on its own version and lists no build files',
    !worker.STAMPED && worker.CACHE_NAME === `nalammesh-${worker.CACHE_VERSION}` && worker.BUILD_ASSETS.length === 0,
    `${worker.STAMPED} ${worker.CACHE_NAME} ${worker.BUILD_ASSETS.length}`);

const { stamp } = await import('./stamp-service-worker.mjs');
const out = mkdtempSync(join(tmpdir(), 'nalammesh-sw-'));
writeFileSync(join(out, 'sw.js'), SOURCE);
const files = ['chunks/main-app-77.js', 'chunks/main-app-77.js.map', 'chunks/app/opd/page-1a2b.js',
    'css/5517e41a6f794e14.css', 'media/e4af272c-s.p.woff2', 'BUILDXYZ/_buildManifest.js'];
for (const file of files) {
    const path = join(out, '_next/static', file);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, '/* build output */');
}
const result = await stamp(out, 'BUILDXYZ');
const stamped = load(readFileSync(join(out, 'sw.js'), 'utf8'));
const expected = files.filter(f => !f.endsWith('.map')).map(f => `/_next/static/${f}`).sort();
check('the stamped worker still parses and runs', stamped.listeners.includes('install'));
check('it carries the build id, and its cache is named for that build',
    stamped.STAMPED && stamped.BUILD_ID === 'BUILDXYZ' && stamped.CACHE_NAME === `nalammesh-${stamped.CACHE_VERSION}-BUILDXYZ`,
    `${stamped.BUILD_ID} ${stamped.CACHE_NAME}`);
check('it lists every build file, including ones no page names, and no source map',
    JSON.stringify(stamped.BUILD_ASSETS) === JSON.stringify(expected), JSON.stringify(stamped.BUILD_ASSETS));
check('the stamp reports what it wrote', result.already === false && result.assets.length === expected.length);
const again = await stamp(out, 'BUILDXYZ');
check('stamping the same build twice changes nothing', again.already === true
    && JSON.stringify(load(readFileSync(join(out, 'sw.js'), 'utf8')).BUILD_ASSETS) === JSON.stringify(expected));
writeFileSync(join(out, 'sw.js'), 'self.addEventListener("fetch", () => {});');
let refused = '';
try { await stamp(out, 'BUILDXYZ'); } catch (err) { refused = (err as Error).message; }
check('a worker with nothing to fill in fails the build instead of shipping', refused.includes('no build placeholders'), refused);

// ── 4. What is never cached ─────────────────────────────────────────────────
console.log('\nWhat the worker leaves to the network:');
/** Does the worker take this GET over (and so may cache it)? */
function takesOver(path: string, headers: Record<string, string> = {}, origin = 'http://localhost'): boolean {
    let took = false;
    worker.handlers.get('fetch')!({
        request: { method: 'GET', url: `${origin}${path}`, mode: 'cors', headers: new Headers(headers) },
        // The bare context has no Cache Storage, so what it was handed would fail: never awaited here.
        respondWith: (answer: Promise<unknown>) => { took = true; void Promise.resolve(answer).catch(() => undefined); },
    });
    return took;
}
check('an ordinary page is still served by the worker (network first, cached for offline)', takesOver('/opd'));
check('…and a build file too (cache first)', takesOver('/_next/static/chunks/main-app-77.js'));
check('an API path on this origin is left to the network, never cached', !takesOver('/api/v1/records/PAT-1'));
check('…including one under /api/ with a query string', !takesOver('/api/referrals/since/0?x=1'));
check('a request carrying a token is left to the network, whatever its path', !takesOver('/records.json', { Authorization: 'Bearer t' }));
check('…the header name in any case', !takesOver('/opd', { authorization: 'Bearer t' }));
check('a page whose name merely starts "api" is still served', takesOver('/apisetu'));
check('the cache version moved with this rule, so the old cache is dropped', worker.CACHE_VERSION !== 'v4.1.0', worker.CACHE_VERSION);

// ── 5. A page's data file is never what a reader sees ───────────────────────
console.log('\nA tab left open while a new version is published:');
/** The worker on a site whose server has these files, or 'down' for no network. */
function onSite(files: Record<string, string> | 'down', tabs: { url: string }[] = []) {
    const moved: string[] = [];
    const handlers = new Map<string, (event: unknown) => void>();
    const stored = new Map<string, Response>();
    const path = (key: string | Request) => new URL(typeof key === 'string' ? key : key.url, 'http://localhost').pathname;
    const cache = {
        match: async (key: string | Request) => stored.get(path(key))?.clone(),
        put: async (key: string | Request, response: Response) => { stored.set(path(key), response); },
    };
    class SiteRequest extends Request {
        constructor(input: string | URL | Request, init?: RequestInit) { super(input instanceof Request ? input : new URL(String(input), 'http://localhost'), init); }
    }
    const answer = async (input: string | Request) => {
        if (files === 'down') throw new TypeError('Failed to fetch');
        const body = files[path(input)];
        const response = new Response(body ?? 'not found', { status: body === undefined ? 404 : 200 });
        Object.defineProperty(response, 'type', { value: 'basic' });
        return response;
    };
    const context = vm.createContext({
        self: {
            addEventListener: (type: string, handler: (event: unknown) => void) => { handlers.set(type, handler); },
            skipWaiting() {},
            location: { origin: 'http://localhost' },
            clients: {
                claim: async () => {},
                matchAll: async () => tabs.map(tab => ({ url: tab.url, navigate: async (to: string) => { moved.push(new URL(to).pathname); return null; } })),
            },
        },
        console: { ...console, log() {} }, URL, Request: SiteRequest, Response, fetch: answer,
        caches: { open: async () => cache, keys: async () => [], match: cache.match, delete: async () => true },
    });
    vm.runInContext(SOURCE, context, { filename: 'sw.js' });
    /** What a GET for this address is answered with; mode 'navigate' is a reader opening it. */
    const get = async (address: string, mode: 'navigate' | 'cors', headers: Record<string, string> = {}): Promise<string> => {
        let given: Promise<Response> | undefined;
        handlers.get('fetch')!({
            request: { method: 'GET', url: `http://localhost${address}`, mode, headers: new Headers(headers) },
            respondWith: (response: Promise<Response>) => { given = Promise.resolve(response); },
        });
        const response = await given;
        if (!response) return 'left to the network';
        const to = response.headers.get('location');
        return to ? `to ${to.replace('http://localhost', '')}` : `${response.status} ${await response.text()}`;
    };
    const activate = async () => {
        let work: Promise<unknown> | undefined;
        handlers.get('activate')!({ waitUntil: (promise: Promise<unknown>) => { work = promise; } });
        await work;
        await new Promise(resolve => setTimeout(resolve, 20));
        return moved;
    };
    return { get, activate };
}
const published = { '/': 'home', '/privacy': 'the page', '/privacy.txt': '1:I[7]', '/index.txt': '1:I[8]', '/staff/login': 'sign in', '/staff/login.txt': '1:I[9]', '/leaflet/LICENSE.txt': 'BSD licence' };
const site = onSite(published);
const expectGet = async (label: string, address: string, mode: 'navigate' | 'cors', expected: string, from = site) => {
    const got = await from.get(address, mode, mode === 'cors' ? { RSC: '1' } : {});
    check(label, got === expected, `${address}: ${got}`);
};
await expectGet('a reader sent to /privacy.txt gets the page /privacy', '/privacy.txt', 'navigate', 'to /privacy');
await expectGet('…and one sent to a page in a folder', '/staff/login.txt', 'navigate', 'to /staff/login');
await expectGet('…the home page\'s file is /index.txt', '/index.txt', 'navigate', 'to /');
await expectGet('…what follows the "?" is kept', '/privacy.txt?from=menu', 'navigate', 'to /privacy?from=menu');
await expectGet('the app\'s own request for the file still gets the file', '/privacy.txt', 'cors', '200 1:I[7]');
await expectGet('a text file that is no page\'s, such as the map library\'s licence, is shown as it is', '/leaflet/LICENSE.txt', 'navigate', '200 BSD licence');
await expectGet('with no network the reader is sent to the page too, where the saved copy opens', '/privacy.txt', 'navigate', 'to /privacy', onSite('down'));
const moved = await onSite(published, [{ url: 'http://localhost/privacy.txt' }, { url: 'http://localhost/opd' }, { url: 'http://localhost/leaflet/LICENSE.txt' }]).activate();
check('once this version takes over, a tab the last one left on a data file is moved to its page, and no other tab is touched',
    JSON.stringify(moved) === JSON.stringify(['/privacy']), JSON.stringify(moved));

// Before a worker is installed (a first visit, a private window) the host has to do it.
interface VercelRedirect { source: string; destination: string; permanent?: boolean; missing?: { type: string; key: string }[] }
const { redirects = [] } = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')) as { redirects?: VercelRedirect[] };
const { pathToRegexp } = createRequire(import.meta.url)('next/dist/compiled/path-to-regexp') as { pathToRegexp: (source: string, keys: { name: string | number }[]) => RegExp };
/** Where Vercel sends a request, or null. Header names are matched in lower case. */
function hosted(address: string, headers: string[] = []): string | null {
    for (const rule of redirects) {
        if (rule.missing?.some(m => m.type === 'header' && headers.includes(m.key))) continue;
        const keys: { name: string | number }[] = [];
        const match = pathToRegexp(rule.source, keys).exec(address);
        if (match) return keys.reduce((to, key, i) => to.replace(`:${key.name}`, match[i + 1]), rule.destination);
    }
    return null;
}
check('vercel.json sends a reader from a data file to its page',
    hosted('/privacy.txt') === '/privacy' && hosted('/staff/login.txt') === '/staff/login' && hosted('/dashboard/p-gad-1001.txt') === '/dashboard/p-gad-1001' && hosted('/index.txt') === '/',
    [hosted('/privacy.txt'), hosted('/staff/login.txt'), hosted('/dashboard/p-gad-1001.txt'), hosted('/index.txt')].join(' '));
check('…but not the app, whose request says RSC', hosted('/privacy.txt', ['rsc']) === null && hosted('/index.txt', ['rsc']) === null);
check('…and leaves pages and other text files alone',
    [hosted('/privacy'), hosted('/'), hosted('/leaflet/LICENSE.txt'), hosted('/robots.txt'), hosted('/_next/static/x.txt')].every(to => to === null));
check('…for this visit only, so a browser does not remember it', redirects.length > 0 && redirects.every(rule => rule.permanent === false));

console.log('');
if (failures.length) {
    console.log(`${failures.length} check(s) FAILED:`);
    failures.forEach(f => console.log(`  - ${f}`));
    process.exit(1);
}
console.log('All checks passed — every role\'s screens are pre-cached with the build files they need,');
console.log('and each build installs with its own complete file list.\n');
