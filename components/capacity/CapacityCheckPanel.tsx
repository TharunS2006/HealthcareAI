/**
 * What a patient needs against what the centre has now, line by line: what the
 * receiving officer reads before accepting.
 */

'use client';

import { Section } from '@/components/ui/Page';
import type { CapacityCheck, FacilityAvailability } from '@/lib/capacity/availability';
import { needLine } from '@/lib/capacity/words';
import { useSay } from '@/lib/hooks/useSay';
import { clockTime } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';

export default function CapacityCheckPanel({ check, at, facilityName, level = 3 }: {
    check: CapacityCheck;
    at: FacilityAvailability;
    /** The receiving centre's short name. */
    facilityName: string;
    level?: 2 | 3;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const title = say(`Capacity at ${facilityName}`, `${facilityName} की क्षमता`, `${facilityName} येथील क्षमता`);

    if (check.items.length === 0) {
        return <Section side level={level} title={title}><p>{say('Available. OPD case, no bed required.', 'उपलब्ध। ओपीडी मामला, बिस्तर आवश्यक नहीं।', 'उपलब्ध. ओपीडी रुग्ण, खाट आवश्यक नाही.')}</p></Section>;
    }
    const verdict = check.overall === 'OK'
        ? say('All requirements available.', 'सभी आवश्यक सुविधाएँ उपलब्ध।', 'सर्व आवश्यक सुविधा उपलब्ध.')
        : check.overall === 'SHORT'
          ? say('Shortfall. A reason must be recorded to accept.', 'कमी है। स्वीकार करने के लिए कारण दर्ज करना होगा।', 'कमतरता आहे. स्वीकारण्यासाठी कारण नोंदवावे लागेल.')
          : say('Beds and equipment not reported.', 'बिस्तर और उपकरण की सूचना नहीं मिली।', 'खाटा व उपकरणांची माहिती मिळालेली नाही.');

    return (
        <Section
            side
            level={level}
            title={title}
            aside={at.updatedAt && say(`As on ${clockTime(at.updatedAt, language)}`, `${clockTime(at.updatedAt, language)} तक`, `${clockTime(at.updatedAt, language)} पर्यंत`)}
        >
            <p className={`mb-3 ${check.overall === 'SHORT' ? 'font-semibold text-red' : ''}`}>{verdict}</p>
            <table className="table">
                <thead>
                    <tr><th scope="col">{say('Required', 'आवश्यक', 'आवश्यक')}</th><th scope="col">{say('Available', 'उपलब्ध', 'उपलब्ध')}</th></tr>
                </thead>
                <tbody>
                    {check.items.map(item => {
                        const line = needLine(item, at, language);
                        return (
                            <tr key={item.key}>
                                <th scope="row" className="w-1/2">{line.need}</th>
                                <td className={item.state === 'SHORT' ? 'font-semibold text-red' : item.state === 'UNKNOWN' ? 'text-ink-2' : ''}>{line.now}</td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </Section>
    );
}
