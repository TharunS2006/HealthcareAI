/**
 * Two controls for picking one of a few things.
 *
 * Tabs switch what is shown below them. On a phone, and where `fill` says the
 * place is narrow, they are cells that fill the width, on two rows if one is
 * not enough.
 *
 * Segmented sets a value in a form, such as sex or level of consciousness, and
 * is a radio group to a screen reader.
 */

'use client';

import { useRef, type KeyboardEvent, type ReactNode } from 'react';

interface Option<T extends string> {
    value: T;
    label: ReactNode;
    /** A number shown after a tab's label. */
    count?: number;
}

export function Tabs<T extends string>({ options, value, onChange, label, fill = false, className = '' }: {
    options: readonly Option<T>[];
    value: T;
    onChange: (value: T) => void;
    label: string;
    fill?: boolean;
    className?: string;
}) {
    return (
        <div role="group" aria-label={label} className={`flex flex-wrap border-b-2 border-brand pl-px pt-px ${fill ? '' : 'sm:gap-1 sm:p-0'} ${className}`}>
            {options.map(option => {
                const on = option.value === value;
                return (
                    <button
                        key={option.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onChange(option.value)}
                        className={`relative whitespace-nowrap border px-2.5 py-1.5 text-sm font-semibold -ml-px -mt-px flex-auto [@media(pointer:coarse)]:min-h-[2.75rem] ${fill ? '' : 'sm:m-0 sm:flex-none sm:border-b-0 sm:px-4'} ${on ? 'z-[1] border-brand bg-brand text-on-brand' : 'border-brand-line bg-page text-brand hover:bg-brand-tint'}`}
                    >
                        {option.label}
                        {option.count !== undefined && <span className="tnum ml-1.5 font-normal">({option.count})</span>}
                    </button>
                );
            })}
        </div>
    );
}

export function Segmented<T extends string>({ options, value, onChange, label, labelledBy, className = '', disabled }: {
    options: readonly Option<T>[];
    value: T | null;
    onChange: (value: T) => void;
    label?: string;
    labelledBy?: string;
    className?: string;
    disabled?: boolean;
}) {
    const group = useRef<HTMLDivElement>(null);

    // A radio group is one stop for Tab; the arrow keys move within it.
    const onKey = (event: KeyboardEvent, index: number) => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const next = (index + step + options.length) % options.length;
        onChange(options[next].value);
        group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
    };

    return (
        <div ref={group} role="radiogroup" aria-label={label} aria-labelledby={labelledBy} className={`flex flex-wrap pl-px pt-px ${className}`}>
            {options.map((option, i) => {
                const on = option.value === value;
                return (
                    <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        disabled={disabled}
                        tabIndex={on || (value === null && i === 0) ? 0 : -1}
                        onClick={() => onChange(option.value)}
                        onKeyDown={event => onKey(event, i)}
                        className={`relative -ml-px -mt-px min-h-[2.5rem] flex-1 whitespace-nowrap border border-line-strong px-3 py-1.5 text-base first:rounded-l last:rounded-r focus-visible:z-10 [@media(pointer:coarse)]:min-h-[2.75rem] ${on ? 'z-[1] border-brand bg-brand font-semibold text-on-brand' : 'bg-page hover:bg-brand-tint'}`}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
}
