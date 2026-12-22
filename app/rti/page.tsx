import type { Metadata } from 'next';
import PolicyPage from '@/components/public/PolicyPage';
import { POLICIES } from '@/lib/data/policies';

export const metadata: Metadata = {
    title: 'Right to Information | NalamMesh',
    description: 'Application for information under the Right to Information Act, 2005.',
};

export default function Page() {
    return <PolicyPage doc={POLICIES.rti} />;
}
