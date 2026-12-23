import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Accessibility statement | NalamMesh',
    description: 'Accessibility standards, features and known limitations of NalamMesh.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.accessibility} />;
}
