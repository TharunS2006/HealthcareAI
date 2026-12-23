/**
 * One of the statutory pages the footer links to: privacy, terms, accessibility,
 * copyright, hyperlinking, Right to Information. The text is in
 * lib/data/policies.ts.
 */

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { PRODUCTION } from '@/lib/config/mode';
import type { PolicyDoc, PolicySection } from '@/lib/data/policies';
import { useSay } from '@/lib/hooks/useSay';
import { ABOUT, FEEDBACK, POLICIES, screenName } from '@/lib/nav';
import { useLanguageStore } from '@/stores/languageStore';

function ClauseTable({ head, rows }: NonNullable<PolicySection['table']>) {
    return (
        <table className="table table-stack">
            <thead>
                <tr>{head.map(name => <th key={name} scope="col">{name}</th>)}</tr>
            </thead>
            <tbody>
                {rows.map(([name, ...cells]) => (
                    <tr key={name}>
                        <th scope="row" className="sm:w-52">{name}</th>
                        {cells.map((cell, i) => (
                            <td key={i} className="max-sm:mt-1">
                                <span className="font-semibold sm:hidden">{head[i + 1]}: </span>
                                {cell}
                            </td>
                        ))}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

export default function PolicyPage({ doc }: { doc: PolicyDoc }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const pathname = usePathname();

    return (
        <Page>
            <PageHead title={screenName(pathname ?? '', language) ?? doc.title} note={language !== 'en' && say('', 'यह पृष्ठ केवल अंग्रेज़ी में है।', 'हे पान फक्त इंग्रजीत आहे.')} />

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-6">
                <article lang="en" className="box px-5 py-6 lg:px-8 lg:py-7">
                    {!PRODUCTION && (
                        <Notice className="mb-5">
                            Sample text for the department. This demonstration is not operated by any government office.
                        </Notice>
                    )}
                    <p className="max-w-[50rem]">{doc.intro}</p>
                    {doc.sections.map((section, n) => (
                        <section key={section.heading} className="mt-6">
                            <h2 className="mb-1.5 text-brand">{n + 1}. {section.heading}</h2>
                            {section.body.map((paragraph, i) => <p key={i} className="mb-3 max-w-[50rem] last:mb-0">{paragraph}</p>)}
                            {section.table && <ClauseTable {...section.table} />}
                        </section>
                    ))}
                </article>

                <nav aria-label={say('Website policies', 'वेबसाइट नीतियाँ', 'संकेतस्थळ धोरणे')}>
                    <Section side title={say('Website policies', 'वेबसाइट नीतियाँ', 'संकेतस्थळ धोरणे')}>
                        <ul className="flush divide-y divide-line text-sm">
                            {[...POLICIES, ...ABOUT, FEEDBACK].map(other => {
                                const current = pathname === other.href;
                                return (
                                    <li key={other.href}>
                                        <Link
                                            href={other.href}
                                            aria-current={current ? 'page' : undefined}
                                            className={`block px-3 py-2 ${current ? 'bg-brand font-semibold text-on-brand' : 'text-brand hover:bg-brand-tint hover:underline'}`}
                                        >
                                            {other.label[language]}
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    </Section>
                </nav>
            </div>
        </Page>
    );
}
