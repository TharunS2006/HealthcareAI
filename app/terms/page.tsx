import type { Metadata } from 'next';
import PolicyPage from '@/components/gov/PolicyPage';
import { authorityAttribution } from '@/lib/config/deployment';

export const metadata: Metadata = {
    title: 'Terms of Use | NalamMesh',
    description: `Terms of Use — ${authorityAttribution('en')}.`,
};

export default function Page() {
    return <PolicyPage slug="terms" />;
}
