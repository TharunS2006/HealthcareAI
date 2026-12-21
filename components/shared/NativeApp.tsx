/**
 * What only the Android and iOS apps need, once, when the app starts. Renders
 * nothing, and does nothing in a browser.
 *
 * - Marks <html data-platform="android|ios">, for the few styles that differ
 *   (app/globals.css).
 * - Removes any service worker and its caches. Every file is already inside
 *   the app, so a worker adds nothing offline; it only keeps a second copy of
 *   the app that an update must then replace. iOS never runs one; the Android
 *   app registered one before this release.
 * - Empties the exports folder (lib/native/files.ts).
 * - Android's back button goes back a screen, and from the first screen puts
 *   the app in the background (as other Android apps do) rather than doing
 *   nothing.
 */

'use client';

import { useEffect } from 'react';
import { appPlatform, isNativeApp } from '@/lib/native/platform';
import { clearExports } from '@/lib/native/files';

export default function NativeApp() {
    useEffect(() => {
        if (!isNativeApp()) return;
        document.documentElement.dataset.platform = appPlatform();

        void clearExports();

        navigator.serviceWorker?.getRegistrations()
            .then(registrations => Promise.all(registrations.map(r => r.unregister())))
            .catch(() => {});
        if ('caches' in window) {
            void caches.keys()
                .then(keys => Promise.all(keys.filter(k => k.startsWith('nalammesh-')).map(k => caches.delete(k))))
                .catch(() => {});
        }

        let removeBackHandler: (() => void) | undefined;
        let unmounted = false;
        if (appPlatform() === 'android') {
            void import('@capacitor/app').then(({ App }) =>
                App.addListener('backButton', ({ canGoBack }) => {
                    if (canGoBack) window.history.back();
                    else void App.minimizeApp();
                })
            ).then(handle => {
                if (unmounted) void handle.remove();
                else removeBackHandler = () => void handle.remove();
            }).catch(() => {});
        }
        return () => {
            unmounted = true;
            removeBackHandler?.();
        };
    }, []);
    return null;
}
