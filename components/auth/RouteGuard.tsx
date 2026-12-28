/**
 * Route guard — one gate in front of every page.
 *
 * Mounted once in the root layout, so a new screen is protected by being listed
 * in lib/auth/permissions.ts, not by remembering to paste a check into it. A
 * gate each page opts into is a gate somebody eventually forgets.
 *
 * HONEST LIMITS
 * -------------
 * This runs in the browser. The app is a static export — no middleware, no
 * server render to refuse the request — so this stops the wrong role from
 * *using* a module, not from reading the JavaScript behind it. Enforcement
 * that matters sits with the data: the mesh relay and the district service
 * apply the same permission names to every request they answer.
 *
 * TWO THINGS IT MUST NOT DO
 * -------------------------
 * 1. Bounce a signed-in user during hydration. The session is read from
 *    sessionStorage after mount, so for the first frames there is no session
 *    even for a District Health Officer. Guarded routes wait for that read
 *    before deciding anything.
 * 2. Delay public pages. Citizen pages are the larger half of the portal and
 *    must render straight from the prerendered HTML, so a path with no
 *    permission attached passes through untouched.
 *
 * A guarded page also waits for this device's records to be open
 * (lib/security/vault.ts): a screen that loaded while they were sealed would
 * show an empty queue or register, and keep showing it after the PIN. The
 * PIN prompt itself is components/auth/SessionLock.tsx.
 */

'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/authStore';
import { Notice, Page, PageHead } from '@/components/ui/Page';
import { canAccessRoute, normalisePath, requiredPermissionForRoute } from '@/lib/auth/permissions';
import { inScope } from '@/lib/config/scope';
import { screenName } from '@/lib/nav';
import { useLanguageStore } from '@/stores/languageStore';
import { useVaultState } from '@/lib/security/useVaultState';
import { useSay } from '@/lib/hooks/useSay';

/** True once the session has been read from storage, so "no session" can be trusted. */
export function useSessionRestored(): boolean {
    const [restored, setRestored] = useState(false);

    useEffect(() => {
        if (useAuthStore.persist.hasHydrated()) {
            setRestored(true);
            return;
        }
        const unsubscribe = useAuthStore.persist.onFinishHydration(() => setRestored(true));
        // rehydrate() finishes even when storage is empty or refused (private
        // window), so a browser that blocks it lands on "signed out" rather
        // than hanging on "restoring".
        void useAuthStore.persist.rehydrate();
        return unsubscribe;
    }, []);

    return restored;
}

export default function RouteGuard({ children }: { children: React.ReactNode }) {
    const pathname = usePathname() ?? '/';
    const router = useRouter();
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const role = useAuthStore(s => s.session?.role ?? null);
    const restored = useSessionRestored();
    const vault = useVaultState();

    const required = requiredPermissionForRoute(pathname);
    const permitted = canAccessRoute(role, pathname);
    // Not a matter of who is asking: this deployment does not use the screen (lib/config/scope.ts).
    const used = inScope(normalisePath(pathname));
    const shouldRedirect = used && required !== null && restored && !permitted;

    useEffect(() => {
        if (!shouldRedirect) return;
        // replace, not push: a refused page must not sit in history where Back
        // walks straight into another redirect.
        router.replace(`/403?from=${encodeURIComponent(pathname)}`);
    }, [shouldRedirect, pathname, router]);

    if (!used) {
        return (
            <Page>
                <PageHead title={screenName(normalisePath(pathname), language) ?? say('Page not in use', 'पृष्ठ उपयोग में नहीं', 'पान वापरात नाही')} />
                <Notice>{say('This page is not in use here.', 'यह पृष्ठ यहाँ उपयोग में नहीं है।', 'हे पान येथे वापरात नाही.')}</Notice>
            </Page>
        );
    }

    if (required === null) return <>{children}</>;

    // Permitted, but the records it would show are still sealed (or not yet looked at).
    const recordsWaiting = restored && permitted && (vault === 'pending' || vault === 'locked');

    if (!restored || !permitted || recordsWaiting) {
        // Never render the guarded page while undecided or refused: flashing a
        // district bed board for one frame shows exactly what was not allowed.
        return (
            <p className="wrap py-10 text-ink-2" role="status" aria-live="polite">
                {restored && !permitted
                    ? say('Access not permitted.', 'पहुँच की अनुमति नहीं।', 'प्रवेशास परवानगी नाही.')
                    : restored && vault === 'locked'
                        ? say('Enter PIN to open the records on this device.', 'इस डिवाइस के रिकॉर्ड खोलने के लिए पिन डालें।', 'या उपकरणावरील नोंदी उघडण्यासाठी पिन टाका.')
                        : say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}
            </p>
        );
    }

    return <>{children}</>;
}
