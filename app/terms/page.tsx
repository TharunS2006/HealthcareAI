import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Terms of use | NalamMesh',
    description: 'Terms of use of the NalamMesh portal.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.terms} />;
}
