import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Copyright policy | NalamMesh',
    description: 'Conditions for the reproduction of material from NalamMesh.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.copyright} />;
}
