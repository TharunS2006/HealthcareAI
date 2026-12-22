/**
 * Reports what each screen rendered to the smoke test's address — only in a
 * build made with NEXT_PUBLIC_SMOKE_PROBE_URL (CI). See lib/native/smokeProbe.ts.
 */

'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { PROBE_ERRORS_KEY, PROBE_LOADS_KEY, SMOKE_PROBE_URL, fingerprint } from '@/lib/native/smokeProbe';
import { relayBaseUrl } from '@/lib/socket';

/** The safe areas as the page resolves them (app/globals.css, --sat and the rest). */
function safeAreas() {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:var(--sat) var(--sar) var(--sab) var(--sal)';
    document.body.appendChild(probe);
    const css = getComputedStyle(probe);
    const areas = {
        top: parseFloat(css.paddingTop) || 0,
        right: parseFloat(css.paddingRight) || 0,
        bottom: parseFloat(css.paddingBottom) || 0,
        left: parseFloat(css.paddingLeft) || 0,
    };
    probe.remove();
    return areas;
}

/**
 * The relay's answer to /health. A simulator's or emulator's network can come
 * up after the app starts (one iPhone run's first try was aborted after 10 s),
 * so it tries again for up to 60 s, as scripts/mobile/android-smoke.mjs does;
 * a relay that never answers still reports its last error and fails.
 */
async function relayAnswer(): Promise<string> {
    const started = Date.now();
    let answer = '';
    do {
        try {
            const response = await fetch(`${relayBaseUrl()}/health`, { signal: AbortSignal.timeout(10_000) });
            answer = String(response.status);
            if (response.ok) return answer;
        } catch (error) {
            answer = String(error).slice(0, 200);
        }
        await new Promise(resolve => window.setTimeout(resolve, 2000));
    } while (Date.now() - started < 60_000);
    return answer;
}

/**
 * On a cold launch WKWebView can lay the page out before it has the window's
 * safe areas, and env(safe-area-inset-*) reads 0 until they arrive (one iPhone
 * run reported 0 for a screen whose neighbours all had 62 px). On iOS, wait up
 * to 5 s more for them before reporting: an app that never gets them still
 * reports 0 and fails.
 */
async function settledSafeAreas(): Promise<void> {
    if (document.documentElement.dataset.platform !== 'ios') return;
    for (let waited = 0; waited < 5000 && safeAreas().top === 0; waited += 250) {
        await new Promise(resolve => window.setTimeout(resolve, 250));
    }
}

async function report(): Promise<void> {
    await settledSafeAreas();
    const header = document.querySelector('header')?.getBoundingClientRect();
    const heading = document.querySelector('h1')?.textContent?.trim() ?? '';
    const facts = {
        path: window.location.pathname,
        platform: document.documentElement.dataset.platform ?? null,
        heading: { fingerprint: fingerprint(heading), length: heading.length },
        safeAreas: safeAreas(),
        headerTop: header ? header.top + window.scrollY : null,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scrollWidth: document.documentElement.scrollWidth,
        serviceWorkers: (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0,
        relay: { url: relayBaseUrl(), answer: await relayAnswer() },
        loads: window[PROBE_LOADS_KEY] ?? null,
        errors: (window[PROBE_ERRORS_KEY] ?? []).slice(0, 10),
    };
    await fetch(SMOKE_PROBE_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(facts),
    }).catch(() => {});
}

export default function SmokeProbe() {
    const pathname = usePathname();
    useEffect(() => {
        if (!SMOKE_PROBE_URL) return;
        // Let the screen settle (data loads, the platform is marked) before reporting it.
        const timer = window.setTimeout(() => void report(), 2500);
        return () => window.clearTimeout(timer);
    }, [pathname]);
    return null;
}
