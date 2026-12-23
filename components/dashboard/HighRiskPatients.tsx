/** The patients the district follows itself: red at triage, or marked high-risk. Each links to the record. */

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Empty, Section } from '@/components/ui/Page';
import { TriageTag } from '@/components/ui/Tag';
import { clinicalSummary } from '@/lib/analytics/patientSummary';
import { useSay } from '@/lib/hooks/useSay';
import { centreLabel } from '@/lib/utils/facilityName';
import { timeAgo } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import type { Patient } from '@/types/patient';

const FIRST = 25;
const RANK: Record<string, number> = { RED: 0, YELLOW: 1, GREEN: 2 };

export default function HighRiskPatients({ patients }: { patients: readonly Patient[] }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [everyone, setEveryone] = useState(false);

    const list = patients
        .filter(p => p.triageStatus === 'RED' || (p.highRiskFlags?.length ?? 0) > 0)
        .sort((a, b) => (RANK[a.triageStatus ?? ''] ?? 3) - (RANK[b.triageStatus ?? ''] ?? 3) || Date.parse(String(b.timestamp)) - Date.parse(String(a.timestamp)));
    const shown = everyone ? list : list.slice(0, FIRST);

    return (
        <Section
            main
            id="high-risk"
            title={say('High-risk patients', 'उच्च जोखिम वाले मरीज़', 'अतिजोखमीचे रुग्ण')}
            aside={say(`Total: ${list.length}`, `कुल: ${list.length}`, `एकूण: ${list.length}`)}
        >
            {list.length === 0 ? <Empty>{say('No high-risk patients on this device.', 'इस डिवाइस पर उच्च जोखिम वाला कोई मरीज़ नहीं।', 'या उपकरणावर अतिजोखमीचे रुग्ण नाहीत.')}</Empty> : (
                <table className="table table-stack">
                    <thead>
                        <tr>
                            <th scope="col" className="w-52">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                            <th scope="col">{say('Findings', 'जाँच में मिला', 'तपासणीतील निष्कर्ष')}</th>
                            <th scope="col" className="w-48">{say('Place of registration', 'पंजीकरण का स्थान', 'नोंदणीचे ठिकाण')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {shown.map(p => {
                            const bp = p.vitals.bloodPressure;
                            const readings = [bp?.systolic && `BP ${bp.systolic}/${bp.diastolic}`, p.vitals.spo2 > 0 && `SpO2 ${p.vitals.spo2}%`].filter(Boolean).join(', ');
                            return (
                                <tr key={p.id}>
                                    <th scope="row">
                                        <Link href={`/record?id=${encodeURIComponent(p.id)}`} className="link text-base">{p.name}</Link>
                                        <span className="font-normal text-ink-2">, {p.age}</span>
                                        <span className="mt-1 block max-sm:ml-2 max-sm:mt-0 max-sm:inline"><TriageTag level={p.triageStatus} /></span>
                                    </th>
                                    <td className="max-sm:mt-1">
                                        {clinicalSummary(p, language)}
                                        {readings && <span className="block text-ink-2">{readings}</span>}
                                    </td>
                                    <td className="max-sm:mt-1 max-sm:text-ink-2">
                                        {p.registeredAtFacilityId ? centreLabel(p.registeredAtFacilityId, p.registeredAtFacilityId, language) : p.village}
                                        <span className="text-ink-2 max-sm:before:content-[',_'] sm:block">{timeAgo(p.timestamp, Date.now(), language)}</span>
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {shown.length < list.length && (
                <button type="button" onClick={() => setEveryone(true)} className="btn mt-4">{say(`Show all ${list.length}`, `सभी ${list.length} दिखाएँ`, `सर्व ${list.length} दाखवा`)}</button>
            )}
        </Section>
    );
}
