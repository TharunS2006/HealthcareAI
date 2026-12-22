/**
 * Inside the Android and iOS apps, Capacitor answers every path without a file
 * extension with the root index.html. A page loaded at /facilities — iOS
 * reloading the web view after the system ended its process, or Next loading
 * an address in full — therefore gets the home screen's HTML.
 *
 * The script in <head> (lib/native/openAt.ts) moves the address back to "/"
 * before the page hydrates and keeps the one it was opened at; this navigates
 * there, inside the app, once the home screen has rendered, and clears the
 * script's note once the screen has. The route's own files are served
 * normally, so that navigation renders the right screen. It first checks that
 * the app has the screen (screenExists): for an address with no screen it
 * stays on the home screen, as navigating there would make Next load the
 * address in full (openAt.ts says what that does on each platform).
 *
 * If that script did not run, the page still sits at the deep address. Next's
 * router ignores a navigation to the address it believes it is already on, so
 * then this navigates once to the same address with a marker (?opened=app),
 * which it must fetch, and removes the marker from the address bar. A page
 * that loads with the marker already there is that navigation failing, and
 * goes to the home screen instead of trying again.
 *
 * Runs once, on the first render of the app shell, and only in the apps; on
 * the web every page is served its own HTML.
 */

'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { screenExists, settleOpenAt, takeOpenAt } from '@/lib/native/openAt';

const MARKER = 'opened';

export default function NativeDeepLink() {
    const router = useRouter();
    const pathname = usePathname();
    const opening = useRef(false);

    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        const target = takeOpenAt();
        if (target) {
            opening.current = true;
            void screenExists(target).then(exists => {
                if (exists) {
                    router.replace(target);
                } else {
                    // No such screen in this app: stay on the home screen, where the address already is.
                    opening.current = false;
                    settleOpenAt();
                }
            });
            return;
        }
        const { pathname: path, search, hash } = window.location;
        if (path === '/' || path === '/index.html') return;
        const params = new URLSearchParams(search);
        if (params.get(MARKER) === 'app') {
            router.replace('/');
            return;
        }
        params.set(MARKER, 'app');
        router.replace(`${path}?${params.toString()}${hash}`);
        // Once the route has rendered, put the address back as it was.
        let tries = 0;
        const tidy = window.setInterval(() => {
            const now = new URLSearchParams(window.location.search);
            if (now.get(MARKER) === 'app') {
                now.delete(MARKER);
                const rest = now.toString();
                window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
                window.clearInterval(tidy);
            } else if (++tries > 50) {
                window.clearInterval(tidy);
            }
        }, 100);
        return () => window.clearInterval(tidy);
    }, [router]); // the router is stable: this runs once, for the address the app opened at

    // The page left "/" without loading again: the screen rendered.
    useEffect(() => {
        if (opening.current && pathname !== '/') {
            opening.current = false;
            settleOpenAt();
        }
    }, [pathname]);

    return null;
}
