/**
 * The danger signs that apply to this patient, to tick. Ticked, so nothing
 * depends on how a complaint is worded.
 */

'use client';

import DraftTranslationNotice from '@/components/shared/DraftTranslationNotice';
import { FieldGroup } from '@/components/ui/Field';
import { useSay } from '@/lib/hooks/useSay';
import type { DangerSignDef, DangerSignId } from '@/lib/triage/dangerSigns';
import { useLanguageStore } from '@/stores/languageStore';

export default function DangerSignTicks({ signs, ticked, onChange }: {
    signs: readonly DangerSignDef[];
    ticked: readonly DangerSignId[];
    onChange: (sign: DangerSignDef, on: boolean) => void;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    return (
        <FieldGroup legend title={say('Danger signs', 'ख़तरे के संकेत', 'धोक्याची लक्षणे')} note={say('Select all that apply', 'जो लागू हों, सभी चुनें', 'लागू असलेली सर्व निवडा')}>
            <DraftTranslationNotice set="clinical" className="mb-2" />
            <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 [.stacked_&]:grid-cols-1">
                {signs.map(sign => (
                    <label key={sign.id} className="flex cursor-pointer items-baseline gap-2.5 py-1.5 leading-snug">
                        <input type="checkbox" className="h-[1.125rem] w-[1.125rem] shrink-0 translate-y-0.5" checked={ticked.includes(sign.id)} onChange={e => onChange(sign, e.target.checked)} />
                        {/* A sign's Hindi or Marathi name is a draft, so the English stands under it. */}
                        <span className="min-w-0">
                            {sign.label[language]}
                            {language !== 'en' && <span lang="en" className="block text-xs text-ink-2">{sign.label.en}</span>}
                        </span>
                    </label>
                ))}
            </div>
        </FieldGroup>
    );
}
