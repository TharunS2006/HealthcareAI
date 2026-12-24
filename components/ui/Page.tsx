/**
 * The pieces every page is built from: a title over a rule, headings with a
 * ruled box under them, and one navy bar for the page's main business, the way
 * Indian government sites set out a page.
 */

import type { ReactNode } from 'react';

/** A page's <main>. */
export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <main className={`page ${className}`}>{children}</main>;
}

/** The page's title, one line on what it is for (only if the title does not say), and its main action. */
export function PageHead({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) {
    return (
        <div className="mb-5 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b-2 border-brand pb-3">
            <div className="min-w-0 max-w-text">
                <h1>{title}</h1>
                {note && <p className="mt-0.5 text-sm text-ink-2">{note}</p>}
            </div>
            {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
        </div>
    );
}

/**
 * A part of a page: its heading, something small on the right of the heading,
 * and a ruled box with the content. `main` puts the heading in a navy bar, for
 * the one thing the page is there for; `side` in a pale bar, for what stands
 * beside the page's own content or inside another part of it; `urgent` in red.
 */
export function Section({ title, aside, children, id, className = '', level = 2, main = false, side = level === 3 && !main, urgent = false }: {
    title: ReactNode;
    aside?: ReactNode;
    children: ReactNode;
    /** Names the section for screen readers and in-page links. */
    id?: string;
    className?: string;
    level?: 2 | 3;
    main?: boolean;
    side?: boolean;
    urgent?: boolean;
}) {
    const Heading = level === 2 ? 'h2' : 'h3';
    const look = urgent ? 'box-urgent' : main ? '' : side ? 'box-side' : 'box-plain';
    return (
        <section aria-labelledby={id} className={`box ${look} ${className}`}>
            <div className="box-head">
                <Heading id={id}>{title}</Heading>
                {aside && <div className="text-sm">{aside}</div>}
            </div>
            {children && <div className="box-body">{children}</div>}
        </section>
    );
}

export interface Figure {
    label: ReactNode;
    value: ReactNode;
    /** A few words that say what the number covers. */
    note?: ReactNode;
    /** Red, for a number someone must act on now. */
    urgent?: boolean;
}

/** Numbers side by side, each under its own heading, like the first row of a report. `words` is for facts that are not numbers. */
export function Figures({ items, words = false, className = '' }: { items: Figure[]; words?: boolean; className?: string }) {
    return (
        // Label, figure and note share their rows across the strip, so the figures
        // line up when one label takes two lines.
        <dl className={`grid grid-cols-2 gap-px border border-brand-line bg-brand-line sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:grid-rows-[repeat(3,auto)] ${className}`}>
            {items.map((item, i) => (
                <div key={i} className="row-span-3 grid min-w-0 grid-rows-subgrid content-start gap-0 bg-page pb-2.5 max-sm:[&:last-child:nth-child(odd)]:col-span-2">
                    <dt className="border-b border-brand-line bg-wash px-3 py-1.5 text-xs font-semibold text-brand">{item.label}</dt>
                    <dd className={`tnum mt-2 px-3 ${words ? 'text-base font-medium' : `text-2xl font-bold ${item.urgent ? 'text-red' : 'text-brand'}`}`}>{item.value}</dd>
                    {item.note && <dd className="px-3 text-xs text-ink-2">{item.note}</dd>}
                </div>
            ))}
        </dl>
    );
}

/** Names and what is recorded against them: an address, a role, a status. */
export function Facts({ items, className = '' }: { items: readonly (readonly [string, ReactNode])[]; className?: string }) {
    return (
        <dl className={`facts ${className}`}>
            {items.map(([name, value]) => (
                <div key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                </div>
            ))}
        </dl>
    );
}

/** A message in the flow of a page: something to know, something wrong, or something urgent. */
export function Notice({ tone = 'plain', children, role, className = '' }: { tone?: 'plain' | 'attention' | 'danger'; children: ReactNode; role?: 'status' | 'alert' | 'note'; className?: string }) {
    const colours = tone === 'danger' ? 'border-red bg-red-tint' : tone === 'attention' ? 'border-yellow bg-yellow-tint' : 'border-brand-line bg-brand-tint';
    return <div role={role} className={`border px-4 py-2.5 text-sm ${colours} ${className}`}>{children}</div>;
}

/** What a list says when it is empty. */
export function Empty({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <p className={`py-1 text-sm text-ink-2 ${className}`}>{children}</p>;
}
