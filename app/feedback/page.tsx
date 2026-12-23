import type { Metadata } from 'next';
import Grievances from '@/components/public/Grievances';

export const metadata: Metadata = {
    title: 'Grievance redressal | NalamMesh',
    description: 'Submission of a grievance about a government health service, and the authority at each level.',
};

export default function Page() {
    return <Grievances />;
}
