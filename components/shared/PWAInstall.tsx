/**
 * Registers the service worker, and offers to install the app.
 *
 * This is the ONLY place navigator.serviceWorker.register() is called. It must
 * stay mounted in app/layout.tsx or offline support silently stops working.
 *
 * The offer is for staff who have signed in, whose device this is; a visitor
 * looking up a health centre is not interrupted.
 */

'use client';

import { useEffect, useState } from 'react';
import { useSay } from '@/lib/hooks/useSay';
import { isNativeApp } from '@/lib/native/platform';
import { useAuthStore } from '@/stores/authStore';

interface BeforeInstallPromptEvent extends Event {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'nalammesh-install-dismissed';

export default function PWAInstall() {
    const say = useSay();
    const signedIn = useAuthStore(s => Boolean(s.session && !s.session.locked));
    const [offer, setOffer] = useState<BeforeInstallPromptEvent | null>(null);

    useEffect(() => {
        // The Android and iOS apps carry every file already and are installed:
        // no worker, no install prompt (components/shared/NativeApp.tsx).
        if (isNativeApp()) return;

        // ---- Service Worker registration (offline-first app shell) ----
        if ('serviceWorker' in navigator) {
            if (process.env.NODE_ENV === 'production') {
                navigator.serviceWorker
                    .register('/sw.js')
                    .then((reg) => {
                        console.log('[PWA] Service worker registered:', reg.scope);
                        // Activate a waiting update immediately so offline assets stay current.
                        if (reg.waiting) reg.waiting.postMessage('SKIP_WAITING');
                    })
                    .catch((err) => console.warn('[PWA] SW registration failed:', err));
            } else {
                // In dev, Next.js serves un-hashed HMR chunks; caching them breaks fast refresh.
                console.info('[PWA] Service worker registration skipped in development. Run `npm run build` to test offline mode.');
            }
        }

        // Already installed as a standalone app: nothing to offer.
        if (window.matchMedia('(display-mode: standalone)').matches) return;
        if (localStorage.getItem(DISMISS_KEY) === 'true') return;

        const keep = (e: Event) => {
            e.preventDefault();
            setOffer(e as BeforeInstallPromptEvent);
        };
        window.addEventListener('beforeinstallprompt', keep);
        return () => window.removeEventListener('beforeinstallprompt', keep);
    }, []);

    if (!offer || !signedIn) return null;

    const install = async () => {
        // The browser lets one event ask once, so the offer goes either way.
        setOffer(null);
        await offer.prompt();
    };
    const notNow = () => {
        localStorage.setItem(DISMISS_KEY, 'true');
        setOffer(null);
    };

    return (
        <section
            aria-labelledby="install-title"
            className="no-print fixed bottom-[calc(var(--tabbar-h)+var(--sab)+0.75rem)] left-[calc(0.75rem+var(--sal))] right-[calc(0.75rem+var(--sar))] z-30 border border-brand bg-page shadow-pop sm:left-auto sm:w-80"
        >
            <div className="pop-head !min-h-[2.25rem]"><h2 id="install-title">{say('Install NalamMesh on this device', 'इस डिवाइस पर नलममेश इंस्टॉल करें', 'या उपकरणावर नलममेश इंस्टॉल करा')}</h2></div>
            <div className="px-4 py-3">
                <p className="text-sm">{say('Can be used without a network connection.', 'बिना नेटवर्क के भी उपयोग किया जा सकता है।', 'नेटवर्क नसतानाही वापरता येते.')}</p>
                <div className="mt-3 flex gap-2">
                    <button type="button" onClick={() => void install()} className="btn btn-primary btn-sm">{say('Install', 'इंस्टॉल करें', 'इंस्टॉल करा')}</button>
                    <button type="button" onClick={notNow} className="btn btn-sm">{say('Not now', 'अभी नहीं', 'आत्ता नको')}</button>
                </div>
            </div>
        </section>
    );
}
