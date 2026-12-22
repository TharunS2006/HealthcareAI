import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Hyperlinking policy | NalamMesh',
    description: 'Links from NalamMesh to other websites, and from other websites to it.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.hyperlinking} />;
}
