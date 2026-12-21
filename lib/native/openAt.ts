/**
 * Opening the apps at a screen's own address.
 *
 * Inside the Android and iOS apps, Capacitor answers every path without a file
 * extension with the root index.html — the home screen's HTML. That happens
 * whenever the web view loads a deep address as a document: iOS reloads the
 * page at its current address after the system ends the web view's process
 * (it does this to save memory while the app is in the background), and a
 * build can start at server.appStartPath. React then hydrates the home screen's
 * HTML under the other screen's address, finds the two differ, throws away the
 * server HTML and logs a hydration error (React #418).
 *
 * OPEN_AT_SCRIPT runs first in <head> (app/layout.tsx), before Next reads the
 * address: in the apps only, it moves the address back to "/", so the home
 * screen hydrates as the HTML it is, and keeps the address it was opened at
 * for NativeDeepLink, which then navigates there inside the app.
 *
 * On the web every screen is served its own HTML, and the script does nothing:
 * there is no Capacitor bridge in a browser.
 */

/** Where the script keeps the address the app was opened at. */
export const OPEN_AT_KEY = '__nalamOpenAt';

declare global {
    interface Window {
        [OPEN_AT_KEY]?: string;
    }
}

/**
 * Detects the apps the way @capacitor/core does (an androidBridge, or the iOS
 * bridge's message handler), without waiting for it to load. Keeps the address
 * only once it has moved: if the move fails, the page stays where it is and
 * NativeDeepLink's fallback opens the screen.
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
    w.${OPEN_AT_KEY} = target;
  } catch (e) {}
})();`;

/** The address the app was opened at, once: NativeDeepLink takes it. */
export function takeOpenAt(): string | null {
    const target = window[OPEN_AT_KEY];
    delete window[OPEN_AT_KEY];
    return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') ? target : null;
}
