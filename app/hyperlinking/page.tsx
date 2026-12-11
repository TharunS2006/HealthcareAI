import type { Metadata } from 'next';
import PolicyPage from '@/components/gov/PolicyPage';
import { authorityAttribution } from '@/lib/config/deployment';

export const metadata: Metadata = {
    title: 'Hyperlinking Policy | NalamMesh',
    description: `Hyperlinking Policy — ${authorityAttribution('en')}.`,
};

export default function Page() {
    return <PolicyPage slug="hyperlinking" />;
}
