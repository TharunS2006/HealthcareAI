/**
 * Where a patient could go, with what each centre lacks for this patient.
 * Those that have everything come first, nearest first. Shown before a
 * referral is sent, and again when one is rejected and must go elsewhere.
 * Where beds and equipment are not reported at all (lib/config/scope.ts), the
 * phone number stands there instead: it is how to find out.
 */

'use client';

import type { AlternativeFacility, FacilityAvailability } from '@/lib/capacity/availability';
import { needLine, wardWord } from '@/lib/capacity/words';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import { remarks } from '@/lib/utils/sentences';
import { useLanguageStore } from '@/stores/languageStore';

export default function FacilityAvailabilityList({ options, availabilityOf, selectedId, onSelect, actionLabel, onAction, emptyText, name = 'target-facility' }: {
    options: AlternativeFacility[];
    availabilityOf: (facilityId: string) => FacilityAvailability;
    selectedId?: string;
    onSelect?: (facilityId: string) => void;
    /** A button on each row, where the list is not a choice in a form. */
    actionLabel?: string;
    onAction?: (facilityId: string) => void;
    emptyText?: string;
    /** The radio group's name, where two lists can be on one page. */
    name?: string;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    if (options.length === 0) {
        return <p className="border border-brand-line bg-page px-4 py-3 text-ink-2">{emptyText ?? say('No other facility available.', 'कोई अन्य केंद्र उपलब्ध नहीं।', 'अन्य संस्था उपलब्ध नाही.')}</p>;
    }

    // A choice in a form is a group of radio buttons, which holds no list items.
    const List = onSelect ? 'div' : 'ul';
    const Row = onSelect ? 'div' : 'li';
    return (
        <List className="border border-brand-line bg-page" role={onSelect ? 'radiogroup' : undefined} aria-label={onSelect && say('Facility to refer to', 'रेफर करने के लिए केंद्र', 'संदर्भासाठी संस्था')}>
            {options.map(({ facility, check, distanceKm }) => {
                const at = availabilityOf(facility.id);
                const missing = check.items.filter(i => i.state === 'SHORT').map(i => {
                    const line = needLine(i, at, language);
                    return `${line.need}: ${line.now}`;
                });
                const beds = check.bedWard ? at.wards[check.bedWard]?.available ?? 0 : null;
                const body = (
                    <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-4">
                            <span className="font-semibold">{shortName(facility, language)}</span>
                            <span className="tnum shrink-0 text-sm text-ink-2">{distanceKm.toFixed(0)} {say('km', 'किमी', 'किमी')}</span>
                        </span>
                        <span className={`block text-sm ${check.overall === 'SHORT' ? 'text-red' : 'text-ink-2'}`}>
                            {REFERRALS_ONLY
                                ? <span className="tnum">{facility.contact}</span>
                                : check.overall === 'SHORT'
                                ? remarks(missing, language)
                                : check.overall === 'UNKNOWN'
                                  ? say('Bed and equipment status not reported', 'बिस्तर व उपकरण की सूचना प्राप्त नहीं', 'खाटा व उपकरणांची माहिती प्राप्त नाही')
                                  : beds !== null && check.bedWard
                                    ? say(`All requirements available. ${wardWord(check.bedWard, 'en')} beds: ${beds}`, `सभी आवश्यकताएँ उपलब्ध। ${wardWord(check.bedWard, 'hi')} बिस्तर: ${beds}`, `सर्व आवश्यक बाबी उपलब्ध. ${wardWord(check.bedWard, 'mr')} खाटा: ${beds}`)
                                    : say('All requirements available', 'सभी आवश्यकताएँ उपलब्ध', 'सर्व आवश्यक बाबी उपलब्ध')}
                        </span>
                    </span>
                );
                return (
                    <Row key={facility.id} className="border-b last:border-b-0">
                        {onSelect ? (
                            <label className={`flex cursor-pointer items-start gap-3 px-3 py-2.5 ${selectedId === facility.id ? 'bg-brand-tint' : 'hover:bg-wash'}`}>
                                <input type="radio" name={name} checked={selectedId === facility.id} onChange={() => onSelect(facility.id)} className="mt-1 h-[1.125rem] w-[1.125rem] shrink-0" />
                                {body}
                            </label>
                        ) : (
                            <div className="flex items-center gap-4 px-3 py-2.5">
                                {body}
                                {onAction && actionLabel && <button type="button" onClick={() => onAction(facility.id)} className="btn btn-sm shrink-0">{actionLabel}</button>}
                            </div>
                        )}
                    </Row>
                );
            })}
        </List>
    );
}
