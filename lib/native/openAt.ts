/**
 * Opening the apps at a screen's own address.
 *
 * Inside the Android and iOS apps, Capacitor answers every path without a file
 * extension with the root index.html — the home screen's HTML. The web view
 * loads a deep address as a document when iOS reloads the page at its current
 * address after the system ends the web view's process (it does this to save
 * memory while the app is in the background), and on Android when Next loads
 * an address in full because it could not fetch that screen's data. React
 * would then hydrate the home screen's HTML under the other screen's address,
 * find the two differ, throw away the server HTML and log a hydration error
 * (React #418).
 *
 * OPEN_AT_SCRIPT, in <head> (app/layout.tsx), moves the address back to "/",
 * in the apps only, so the home screen hydrates as the HTML it is, and keeps
 * the address it was opened at for NativeDeepLink, which then navigates there
 * inside the app. Next's own scripts come earlier in <head> and may run first;
 * that is safe because Next reads the address only when the app first renders,
 * which waits for the page's data at the end of <body>, and the browser runs
 * this script as soon as it reaches it, well before.
 *
 * An address with no screen must not be navigated to. Next fetches a screen's
 * data from <path>.txt and, when that fails, loads the address in full: on
 * Android that serves this page again, which would open the address again, in
 * a loop; on iOS the request fails instead, Next tries to load the .txt file as
 * a page, that fails too and the page stays, but Next then reloads the page on
 * the next tap. So NativeDeepLink asks first (screenExists) and stays on the
 * home screen when there is no such screen. As a backstop, the script notes in
 * sessionStorage the path it hands on, NativeDeepLink clears the note once the
 * screen has rendered (or found missing), and a path still noted when the page
 * loads again stays on the home screen.
 *
 * On the web every screen is served its own HTML, and the script does nothing:
 * there is no Capacitor bridge in a browser.
 */

/** Where the script keeps the address the app was opened at. */
export const OPEN_AT_KEY = '__nalamOpenAt';

/** The sessionStorage note of a path handed on and not yet rendered. */
export const OPEN_AT_PENDING_KEY = '__nalamOpenAtPending';

/** How long a note stands: a page that loads again sooner did not render the screen. */
export const OPEN_AT_PENDING_MS = 60_000;

declare global {
    interface Window {
        [OPEN_AT_KEY]?: string;
    }
}

/**
 * Detects the apps the way @capacitor/core does (an androidBridge, or the iOS
 * bridge's message handler), without waiting for it to load. Keeps the address
 * only once it has moved: if the move fails, the page stays where it is and
 * NativeDeepLink's fallback opens the screen. Without sessionStorage it opens
 * the screen unguarded.
 */
export const OPEN_AT_SCRIPT = `(function () {
  try {
    var w = window;
    var native = !!(w.androidBridge || (w.webkit && w.webkit.messageHandlers && w.webkit.messageHandlers.bridge));
    if (!native) return;
    var l = w.location;
    var path = l.pathname.replace(/\\/+$/, '') || '/';
    if (path === '/' || path === '/index.html') return;
    var target = path + l.search + l.hash;
    w.history.replaceState(null, '', '/');
    var store = null, last = null, now = Date.now();
    try {
      store = w.sessionStorage;
      last = JSON.parse(store.getItem('${OPEN_AT_PENDING_KEY}') || 'null');
    } catch (e) {}
    if (last && last.path === path && now - last.at >= 0 && now - last.at < ${OPEN_AT_PENDING_MS}) {
      try { store.removeItem('${OPEN_AT_PENDING_KEY}'); } catch (e) {}
      return;
    }
    try { if (store) store.setItem('${OPEN_AT_PENDING_KEY}', JSON.stringify({ path: path, at: now })); } catch (e) {}
    w.${OPEN_AT_KEY} = target;
  } catch (e) {}
})();`;

/** The address the app was opened at, once: NativeDeepLink takes it. */
export function takeOpenAt(): string | null {
    const target = window[OPEN_AT_KEY];
    delete window[OPEN_AT_KEY];
    return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') ? target : null;
}

/**
 * Whether the app has a screen at this address: in a static export Next fetches
 * a screen's data from <path>.txt, which exists only for a screen that was
 * built. Any failure (Android answers 404, iOS fails the request) is no.
 */
export async function screenExists(target: string, fetcher: typeof fetch = fetch): Promise<boolean> {
    try {
        const { pathname } = new URL(target, 'http://app.invalid');
        if (pathname === '/') return true;
        const response = await fetcher(`${pathname}.txt`);
        return response.ok;
    } catch {
        return false;
    }
}

/** The screen the app was opened at has rendered, or is not there: clears the note. */
export function settleOpenAt(): void {
    try {
        window.sessionStorage.removeItem(OPEN_AT_PENDING_KEY);
    } catch {
        // No sessionStorage, so no note.
    }
}
