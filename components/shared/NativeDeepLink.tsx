/**
 * Inside the Android and iOS apps, Capacitor answers every path without a file
 * extension with the root index.html. A page loaded at /facilities — iOS
 * reloading the web view after the system ended its process, or a build
 * started at another screen — therefore gets the home screen's HTML.
 *
 * The script at the top of <head> (lib/native/openAt.ts) moves the address
 * back to "/" before the page hydrates and keeps the one it was opened at;
 * this navigates there, inside the app, once the home screen has rendered.
 * The route's own files are served normally, so that navigation renders the
 * right screen.
 *
 * If that script did not run, the page still sits at the deep address. Next's
 * router ignores a navigation to the address it believes it is already on, so
 * then this navigates once to the same address with a marker (?opened=app),
 * which it must fetch, and removes the marker from the address bar.
 *
 * Runs once, on the first render of the app shell, and only in the apps; on
 * the web every page is served its own HTML.
 */

'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { takeOpenAt } from '@/lib/native/openAt';

const MARKER = 'opened';

export default function NativeDeepLink() {
    const router = useRouter();
    useEffect(() => {
        if (!Capacitor.isNativePlatform()) return;
        const target = takeOpenAt();
        if (target) {
            router.replace(target);
            return;
        }
        const { pathname, search, hash } = window.location;
        if (pathname === '/' || pathname === '/index.html') return;
        const params = new URLSearchParams(search);
        params.set(MARKER, 'app');
        router.replace(`${pathname}?${params.toString()}${hash}`);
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
    return null;
}
