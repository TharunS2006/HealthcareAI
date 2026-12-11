import type { Metadata } from 'next';
import PolicyPage from '@/components/gov/PolicyPage';
import { authorityAttribution } from '@/lib/config/deployment';

export const metadata: Metadata = {
    title: 'Right to Information (RTI 2005) | NalamMesh',
    description: `Right to Information (RTI 2005) — ${authorityAttribution('en')}.`,
};

export default function Page() {
    return <PolicyPage slug="rti" />;
}
