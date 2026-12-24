'use client';

/**
 * What every panel laid over the page needs: the keyboard stays inside it,
 * Escape closes it, the page behind does not scroll, and focus goes back to
 * where it was.
 *
 * Not the browser's own <dialog>: that is drawn above every z-index, and an
 * open patient record would then sit on top of the session lock
 * (components/auth/SessionLock.tsx).
 */

import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let openCount = 0;

export function useOverlay(open: boolean, panel: RefObject<HTMLElement | null>, onClose: () => void) {
    const close = useRef(onClose);
    close.current = onClose;

    useEffect(() => {
        if (!open) return;
        const before = document.activeElement as HTMLElement | null;
        openCount += 1;
        document.body.style.overflow = 'hidden';

        const inside = () => [...(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter(e => e.offsetParent !== null);
        const preferred = panel.current?.querySelector<HTMLElement>('[data-autofocus]');
        (preferred ?? panel.current)?.focus({ preventScroll: true });

        const onKey = (event: KeyboardEvent) => {
            // Only the panel on top answers.
            const panels = document.querySelectorAll('[data-overlay]');
            if (panels[panels.length - 1] !== panel.current) return;
            // The lock screen covers everything, this panel included.
            if (document.getElementById('nalammesh-session-lock')) return;
            if (event.key === 'Escape') {
                event.stopPropagation();
                close.current();
                return;
            }
            if (event.key !== 'Tab') return;
            const items = inside();
            if (items.length === 0) {
                event.preventDefault();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || active === panel.current)) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && active === last) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            openCount -= 1;
            if (openCount === 0) document.body.style.overflow = '';
            before?.focus?.({ preventScroll: true });
        };
    }, [open, panel]);
}
