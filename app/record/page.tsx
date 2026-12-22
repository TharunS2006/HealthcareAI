/**
 * /record?id=<patient id>: one patient's record.
 *
 * The id is a query and not part of the path because the site is exported as
 * files (next.config.js, `output: 'export'`): a page per patient would exist
 * only for the ids known at build time, and a patient registered since would
 * get a 404 on a refresh or from a link.
 */

import type { Metadata } from 'next';
import { Suspense } from 'react';
import PatientDetailClient from '@/components/dashboard/PatientDetailClient';

export const metadata: Metadata = { title: 'Patient record' };

export default function RecordPage() {
    return (
        <Suspense>
            <PatientDetailClient />
        </Suspense>
    );
}
