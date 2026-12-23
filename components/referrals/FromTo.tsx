/** Where a patient is coming from and going to: two points joined by a line, red for an emergency. */

'use client';

import { useSay } from '@/lib/hooks/useSay';

export default function FromTo({ from, to, emergency = false }: { from: string; to: string; emergency?: boolean }) {
    const say = useSay();
    const colour = emergency ? 'border-red' : 'border-brand';
    const point = `absolute left-0 h-2.5 w-2.5 rounded-full border-2 ${colour}`;
    return (
        <span className="relative block pl-5">
            <span aria-hidden="true" className={`absolute bottom-[0.9rem] left-1 top-[0.9rem] border-l-2 ${colour}`} />
            <span aria-hidden="true" className={`${point} top-[0.375rem] bg-page`} />
            <span aria-hidden="true" className={`${point} bottom-[0.375rem] ${emergency ? 'bg-red' : 'bg-brand'}`} />
            <span className="block"><span className="sr-only">{say('From', 'से:', 'येथून:')} </span>{from}</span>
            <span className="block"><span className="sr-only">{say('to', 'को:', 'येथे:')} </span>{to}</span>
        </span>
    );
}
