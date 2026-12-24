import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Copyright policy | NalamMesh',
    description: 'The licence of the NalamMesh software, and the conditions for reproducing information published on the portal.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.copyright} />;
}
