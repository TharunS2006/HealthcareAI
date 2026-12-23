/**
 * A panel over the page. On a phone it fills the screen; on a wider screen it
 * sits in the middle. See useOverlay for the keyboard, and for why this is not
 * the browser's <dialog>.
 */

'use client';

import { useId, useRef, type ReactNode } from 'react';
import Icon from '@/components/ui/Icon';
import { useOverlay } from '@/components/ui/useOverlay';
import { useSay } from '@/lib/hooks/useSay';

export default function Dialog({ title, note, onClose, children, footer, wide = false }: {
    title: ReactNode;
    note?: ReactNode;
    onClose: () => void;
    children: ReactNode;
    /** The buttons, held at the bottom while the content scrolls. */
    footer?: ReactNode;
    wide?: boolean;
}) {
    const say = useSay();
    const panel = useRef<HTMLDivElement>(null);
    const titleId = useId();
    useOverlay(true, panel, onClose);

    return (
        <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center sm:p-6">
            <div className="absolute inset-0 bg-[rgb(0_0_0/0.45)]" onClick={onClose} aria-hidden="true" />
            <div
                ref={panel}
                data-overlay
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                className={`relative flex h-full w-full flex-col bg-page pb-[var(--sab)] pl-[var(--sal)] pr-[var(--sar)] pt-[var(--sat)] outline-none sm:h-auto sm:max-h-full sm:border sm:border-brand sm:p-0 sm:shadow-pop ${wide ? 'sm:max-w-[60rem]' : 'sm:max-w-[36rem]'}`}
            >
                <div className="pop-head">
                    <div className="min-w-0 py-1">
                        <h2 id={titleId}>{title}</h2>
                        {note && <p className="text-sm">{note}</p>}
                    </div>
                    <button type="button" onClick={onClose} aria-label={say('Close', 'बंद करें', 'बंद करा')} className="pop-close touch-target">
                        <Icon name="close" className="h-6 w-6" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
                {footer && <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-brand-line bg-wash px-4 py-3">{footer}</div>}
            </div>
        </div>
    );
}
