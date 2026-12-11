import type { Metadata } from 'next';
import PolicyPage from '@/components/gov/PolicyPage';
import { authorityAttribution } from '@/lib/config/deployment';

export const metadata: Metadata = {
    title: 'Grievance Redressal | NalamMesh',
    description: `Grievance Redressal — ${authorityAttribution('en')}.`,
};

export default function Page() {
    return <PolicyPage slug="feedback" />;
}
