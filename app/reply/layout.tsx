import type { Metadata } from 'next';

/** Opened from a slip or an SMS, never searched for. */
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function ReplyLayout({ children }: { children: React.ReactNode }) {
    return children;
}
