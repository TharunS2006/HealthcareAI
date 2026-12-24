/**
 * /dashboard/<id>: the same record page at an older address.
 *
 * Only the ids returned below get a file, because the site is exported
 * (`output: 'export'`). A patient registered since the build has no page here;
 * /record?id=… works for everyone. These keep links to the demonstration
 * patients working.
 */

import type { Metadata } from 'next';
import { Suspense } from 'react';
import PatientDetailClient from '@/components/dashboard/PatientDetailClient';
import { demoPatientRouteIds } from '@/lib/data/facilities';

export const metadata: Metadata = { title: 'Patient record' };

export function generateStaticParams() {
    return [{ id: 'demo' }, ...demoPatientRouteIds().map(id => ({ id }))];
}

export default function PatientDetailPage() {
    return (
        <Suspense>
            <PatientDetailClient />
        </Suspense>
    );
}
