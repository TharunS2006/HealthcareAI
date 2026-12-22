/**
 * One field of a form: its label, a hint where one helps, the control and what
 * is wrong with it. The control is the child, given the class "input".
 *
 * FieldGroup is a section of a longer form: a numbered bar with its name, and
 * the fields under it. The form around it has the class "form-parts".
 */

'use client';

import { useId, type ReactNode } from 'react';

export default function Field({ label, htmlFor, hint, error, optional, children, className = '' }: {
    label: ReactNode;
    htmlFor?: string;
    hint?: ReactNode;
    error?: string | null;
    /** The word "optional" in the reader's language. Fields are required unless marked. */
    optional?: string;
    children: ReactNode;
    className?: string;
}) {
    return (
        <div className={className}>
            <label htmlFor={htmlFor} className="label">
                {label}
                {optional && <span className="font-normal text-ink-2"> ({optional})</span>}
            </label>
            {hint && <p className="mb-1 text-xs text-ink-2">{hint}</p>}
            {children}
            {error && <p role="alert" className="mt-1 text-sm font-medium text-red">{error}</p>}
        </div>
    );
}

export function FieldGroup({ title, note, children, legend = false, split = false }: {
    title: ReactNode;
    note?: ReactNode;
    children: ReactNode;
    /** For a group that is one question, such as a set of checkboxes. */
    legend?: boolean;
    /** From 1280px, the choice on the left and what it brings up on the right. */
    split?: boolean;
}) {
    const id = useId();
    return (
        <div role={legend ? 'group' : undefined} aria-labelledby={legend ? id : undefined} className="form-part">
            <div className="form-bar">
                <h2 id={id}>{title}</h2>
                {note && <p className="text-sm text-ink-2">{note}</p>}
            </div>
            <div className={`min-w-0 px-4 pb-5 pt-4 ${split ? 'grid grid-cols-1 items-start gap-x-8 gap-y-4 xl:grid-cols-2' : ''}`}>{children}</div>
        </div>
    );
}
