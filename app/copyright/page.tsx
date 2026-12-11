import type { Metadata } from 'next';
import PolicyPage from '@/components/gov/PolicyPage';
import { authorityAttribution } from '@/lib/config/deployment';

export const metadata: Metadata = {
    title: 'Copyright Policy | NalamMesh',
    description: `Copyright Policy — ${authorityAttribution('en')}.`,
};

export default function Page() {
    return <PolicyPage slug="copyright" />;
}
