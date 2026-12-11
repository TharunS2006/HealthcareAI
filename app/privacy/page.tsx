import type { Metadata } from 'next';
import PolicyPage from '@/components/gov/PolicyPage';
import { authorityAttribution } from '@/lib/config/deployment';

export const metadata: Metadata = {
    title: 'Privacy Policy | NalamMesh',
    description: `Privacy Policy — ${authorityAttribution('en')}.`,
};

export default function Page() {
    return <PolicyPage slug="privacy" />;
}
