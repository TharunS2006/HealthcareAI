/**
 * What the reader sees when a screen throws: that it stopped, that saved work
 * is safe, and the two ways on. The error itself goes to the console only.
 *
 * Each page has its own (PageBoundary), so that the menus, Help, the referral
 * alerts and the uploads go on, and opening another page leaves the error behind.
 */

'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { Page } from '@/components/ui/Page';
import { sayNow } from '@/lib/hooks/useSay';
import { logger } from '@/lib/logger';

type Props = { children: ReactNode; path?: string | null };
type State = { error: Error | null; path?: string | null };

export function PageBoundary({ children }: { children: ReactNode }) {
    return <ErrorBoundary path={usePathname()}>{children}</ErrorBoundary>;
}

export class ErrorBoundary extends Component<Props, State> {
    state: State = { error: null, path: this.props.path };

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    static getDerivedStateFromProps({ path }: Props, state: State): State | null {
        return path === state.path ? null : { error: null, path };
    }

    componentDidCatch(error: Error, info: ErrorInfo): void {
        logger.error('React Error Boundary caught error', { error: error.message, stack: error.stack, componentStack: info.componentStack });
    }

    render(): ReactNode {
        const { error } = this.state;
        if (!error) return this.props.children;

        return (
            <Page>
                <div className="max-w-text" role="alert">
                    <h1>{sayNow('Page not available', 'पेज उपलब्ध नहीं', 'पान उपलब्ध नाही')}</h1>
                    <p className="mt-2">
                        {sayNow(
                            'An error has occurred. Saved records are not affected. Reload the page. If the error continues, inform the system administrator.',
                            'त्रुटि हुई है। सहेजे गए रिकॉर्ड सुरक्षित हैं। पेज फिर लोड करें। त्रुटि बनी रहे तो सिस्टम प्रशासक को सूचित करें।',
                            'त्रुटी आली आहे. जतन केलेल्या नोंदी सुरक्षित आहेत. पान पुन्हा लोड करा. त्रुटी कायम राहिल्यास प्रणाली प्रशासकाला कळवा.'
                        )}
                    </p>
                    <div className="mt-6 flex flex-wrap gap-2">
                        <button type="button" onClick={() => this.setState({ error: null })} className="btn btn-primary">{sayNow('Reload the page', 'पेज फिर लोड करें', 'पान पुन्हा लोड करा')}</button>
                        {/* A full load, not a link: the app itself may be what broke. */}
                        <button type="button" onClick={() => { window.location.href = '/'; }} className="btn">{sayNow('Go to the home page', 'होम पेज पर जाएँ', 'मुख्य पानावर जा')}</button>
                    </div>
                    {process.env.NODE_ENV === 'development' && <pre className="mt-8 max-h-80 overflow-auto border p-4 text-xs">{error.stack}</pre>}
                </div>
            </Page>
        );
    }
}
