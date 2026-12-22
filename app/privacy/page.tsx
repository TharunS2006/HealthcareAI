import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Privacy policy | NalamMesh',
    description: 'Personal information handled by NalamMesh: its storage, its transmission and access to it.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.privacy} />;
}
