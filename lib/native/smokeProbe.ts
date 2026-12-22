/**
 * The smoke-test probe — in CI builds only.
 *
 * Playwright drives the Android app's web view directly, but nothing can drive
 * the iOS app's WKWebView from a CI machine without code signing. So a build
 * made with NEXT_PUBLIC_SMOKE_PROBE_URL set (only .github/workflows/mobile.yml
 * sets it) reports what each screen rendered to that address, where
 * scripts/mobile/ios-smoke.mjs listens and checks it.
 *
 * A report carries layout facts only: the path (no query), the platform, the
 * safe areas, where the header starts, whether anything scrolls sideways, the
 * relay's answer, how many times the page has loaded and uncaught errors. Of
 * the page's text it sends a hash and a length of the main heading (enough to
 * tell one screen from another), never the text.
 *
 * Unset, which every other build is, none of it is rendered or run, and the
 * Content Security Policy (lib/security/csp.ts) does not allow the address.
 * scripts/build-apk.sh and scripts/build-ios.sh refuse to make a release build
 * with it set.
 */

export const SMOKE_PROBE_URL = process.env.NEXT_PUBLIC_SMOKE_PROBE_URL?.trim() || '';

/** Where the head script collects uncaught errors from the first moment. */
export const PROBE_ERRORS_KEY = '__nalamProbeErrors';

/** How many times the page has loaded in this web view (sessionStorage), by the head script. */
export const PROBE_LOADS_KEY = '__nalamProbeLoads';

declare global {
    interface Window {
        [PROBE_ERRORS_KEY]?: string[];
        [PROBE_LOADS_KEY]?: number;
    }
}

/**
 * Collects uncaught errors and unhandled rejections from before the page
 * hydrates, so a hydration error (React #418) is reported too, and counts the
 * page's loads, so a page that keeps loading again shows. Rendered in <head>
 * only when the probe is on (app/layout.tsx).
 */
export const PROBE_HEAD_SCRIPT = `(function () {
  var list = window.${PROBE_ERRORS_KEY} = [];
  function add(m) { if (list.length < 20) list.push(String(m).slice(0, 300)); }
  window.addEventListener('error', function (e) { add((e && (e.message || e.error)) || 'error'); });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason;
    add('unhandled rejection: ' + ((r && r.message) || r));
  });
  try {
    var loads = Number(sessionStorage.getItem('${PROBE_LOADS_KEY}') || 0) + 1;
    sessionStorage.setItem('${PROBE_LOADS_KEY}', String(loads));
    window.${PROBE_LOADS_KEY} = loads;
  } catch (e) {}
})();`;

/** FNV-1a: a short, stable fingerprint of a heading, so the text itself never leaves the page. */
export function fingerprint(text: string): string {
    let hash = 0x811c9dc5;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, '0');
}
