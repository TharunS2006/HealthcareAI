/** Who is waiting at this facility: how many, at the head of the registration form, and the list beside a triage result, sickest first and then in order of arrival. */

'use client';

import Link from 'next/link';
import { Empty, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { canAccessRoute } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { useSay } from '@/lib/hooks/useSay';
import { minutesWaiting } from '@/lib/queue/stats';
import { useQueueStore } from '@/stores/queueStore';
import type { QueueEntry } from '@/types/facility';

const RANK: Record<QueueEntry['priority'], number> = { EMERGENCY: 0, URGENT: 1, SEMI_URGENT: 2, ROUTINE: 3 };
const SHOWN = 8;

const waitingAt = (queue: QueueEntry[], facilityId: string | undefined) => queue.filter(q => q.facilityId === facilityId && q.status === 'WAITING');

export function WaitingCount({ facilityId }: { facilityId: string | undefined }) {
    const say = useSay();
    const session = useSession();
    const n = waitingAt(useQueueStore(s => s.queue), facilityId).length;
    if (!canAccessRoute(session?.role ?? null, '/queue')) return null;
    return <Link href="/queue" className="btn">{say(`OPD queue: ${n} waiting`, `ओपीडी कतार: ${n} प्रतीक्षा में`, `ओपीडी रांग: ${n} प्रतीक्षेत`)}</Link>;
}

export default function WaitingNow({ facilityId }: { facilityId: string | undefined }) {
    const say = useSay();
    const session = useSession();
    const waiting = waitingAt(useQueueStore(s => s.queue), facilityId)
        .sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.sequence - b.sequence);

    return (
        <Section
            side
            id="waiting-now"
            title={say('OPD queue', 'ओपीडी कतार', 'ओपीडी रांग')}
            aside={canAccessRoute(session?.role ?? null, '/queue') && <Link href="/queue" className="link">{say('View', 'देखें', 'पहा')}</Link>}
        >
            {waiting.length === 0 ? (
                <Empty>{say('No patients waiting.', 'कोई मरीज़ प्रतीक्षा में नहीं।', 'प्रतीक्षेत रुग्ण नाहीत.')}</Empty>
            ) : (
                <ol className="rows text-sm">
                    {waiting.slice(0, SHOWN).map(q => {
                        const minutes = minutesWaiting(q, new Date());
                        return (
                            <li key={q.id} className="flex items-baseline justify-between gap-3">
                                <span className="min-w-0">
                                    <span className="block truncate font-semibold">{q.patientName}</span>
                                    <span className="tnum text-ink-2">
                                        {q.tokenNumber}
                                        {minutes !== null && say(`, ${minutes} min`, `, ${minutes} मिनट`, `, ${minutes} मि.`)}
                                    </span>
                                </span>
                                <PriorityTag priority={q.priority} />
                            </li>
                        );
                    })}
                </ol>
            )}
            {waiting.length > SHOWN && (
                <p className="mt-2 text-sm text-ink-2">{say(`Total: ${waiting.length}`, `कुल: ${waiting.length}`, `एकूण: ${waiting.length}`)}</p>
            )}
        </Section>
    );
}
