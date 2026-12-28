/** Records on this device that may be the person on the form, for the worker to say which they are. */

'use client';

import { Notice } from '@/components/ui/Page';
import { useSay, type Say } from '@/lib/hooks/useSay';
import type { DuplicateMatch, DuplicateReason } from '@/lib/patients/duplicates';
import { recordNumber } from '@/lib/utils/recordNumber';
import type { Patient } from '@/types/patient';

const matched = (why: DuplicateReason, say: Say): string => ({
    ABHA: say('Same ABHA number', 'ABHA नंबर समान', 'ABHA क्रमांक सारखा'),
    PHONE_AND_NAME: say('Same phone number, similar name', 'फ़ोन नंबर समान, नाम मिलता-जुलता', 'फोन क्रमांक सारखा, नाव मिळतेजुळते'),
    PHONE_AND_AGE: say('Same phone number, sex and age', 'फ़ोन नंबर, लिंग और आयु समान', 'फोन क्रमांक, लिंग व वय सारखे'),
    NAME_AND_VILLAGE: say('Similar name; same sex, age and village', 'नाम मिलता-जुलता; लिंग, आयु और गाँव समान', 'नाव मिळतेजुळते; लिंग, वय व गाव सारखे'),
})[why];

export const sexWord = (gender: Patient['gender'], say: Say) =>
    (gender === 'F' ? say('female', 'महिला', 'स्त्री') : gender === 'M' ? say('male', 'पुरुष', 'पुरुष') : say('other', 'अन्य', 'इतर'));

/** The line under a name that tells two people of the same name apart. */
export const whichPatient = (p: Patient, say: Say) => {
    const number = recordNumber(p.id);
    return [p.village, p.phone, say(`Registration no. ${number}`, `पंजीकरण सं. ${number}`, `नोंदणी क्र. ${number}`)].filter(Boolean).join(', ');
};

export default function AlikePatients({ matches, busy, onSame, onDifferent }: {
    matches: DuplicateMatch[];
    busy: boolean;
    onSame: (patient: Patient) => void;
    onDifferent: () => void;
}) {
    const say = useSay();
    if (matches.length === 0) return null;
    return (
        <Notice tone="attention" role="alert" className="mb-4">
            <p className="font-semibold">{say('This patient may already be registered. Nothing has been saved yet.', 'यह मरीज़ पहले से पंजीकृत हो सकता है। अभी कुछ सहेजा नहीं गया है।', 'हा रुग्ण आधीच नोंदणीकृत असू शकतो. अजून काहीही जतन केलेले नाही.')}</p>
            <ul className="my-2 divide-y divide-line border border-line-strong bg-page text-ink">
                {matches.map(({ patient: p, why }) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 py-2">
                        <span className="min-w-0">
                            <span className="block"><strong className="font-semibold">{p.name}</strong>, {p.age}, {sexWord(p.gender, say)}</span>
                            <span className="block text-sm text-ink-2">{whichPatient(p, say)}</span>
                            <span className="block text-sm">{matched(why, say)}</span>
                        </span>
                        <button type="button" onClick={() => onSame(p)} className="btn btn-sm">{say('Same person, use this record', 'वही व्यक्ति, यही रिकॉर्ड लें', 'तीच व्यक्ती, हीच नोंद वापरा')}</button>
                    </li>
                ))}
            </ul>
            <button type="button" disabled={busy} onClick={onDifferent} className="btn">{say('Different person, register as new', 'अलग व्यक्ति, नया पंजीकरण करें', 'वेगळी व्यक्ती, नवीन नोंदणी करा')}</button>
        </Notice>
    );
}
