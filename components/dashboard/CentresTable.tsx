/**
 * The bed position. The centres stand as they refer to one another, the
 * District Hospital first and each centre under the one it refers to, with
 * their beds, the referrals on their way there, and equipment out of order.
 *
 * Every figure comes from the centre's own report on this device. A centre
 * that has not reported says so; it is never shown as empty or full.
 */

'use client';

import type { ReactNode } from 'react';
import { equipmentDown, type FacilityAvailability } from '@/lib/capacity/availability';
import { equipmentWord } from '@/lib/capacity/words';
import { levelRank, shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import { isOpenReferral } from '@/lib/referrals/workflow';
import { useLanguageStore } from '@/stores/languageStore';
import type { Facility } from '@/types/facility';
import type { ReferralRecord } from '@/types/patient';

interface Row {
    facility: Facility;
    depth: number;
    /** For each level above this row: does the line there carry on to a later row? */
    rails: boolean[];
    last: boolean;
    parent: boolean;
}

/** Each centre under the one it refers to. A loop in the records is cut where it closes. */
function rowsOf(facilities: readonly Facility[]): Row[] {
    const ids = new Set(facilities.map(f => f.id));
    const inOrder = (list: Facility[]) => list.sort((a, b) => levelRank(b.type) - levelRank(a.type) || a.name.localeCompare(b.name));
    const rows: Row[] = [];
    const seen = new Set<string>();
    const walk = (list: Facility[], depth: number, rails: boolean[]) => {
        list.forEach((facility, i) => {
            if (seen.has(facility.id)) return;
            seen.add(facility.id);
            const children = inOrder(facilities.filter(f => f.parentFacilityId === facility.id && !seen.has(f.id)));
            const last = i === list.length - 1;
            rows.push({ facility, depth, rails, last, parent: children.length > 0 });
            walk(children, depth + 1, [...rails, !last]);
        });
    };
    walk(inOrder(facilities.filter(f => !f.parentFacilityId || f.parentFacilityId === f.id || !ids.has(f.parentFacilityId))), 0, []);
    walk(inOrder(facilities.filter(f => !seen.has(f.id))), 0, []);
    return rows;
}

function Branch({ row, children }: { row: Row; children: ReactNode }) {
    // One step in for each level, narrower on a phone.
    const at = (depth: number) => `calc(${depth} * var(--step) + 6px)`;
    return (
        <span className="relative block py-2.5 [--step:0.75rem] sm:[--step:1.25rem]" style={{ paddingLeft: `calc(${row.depth} * var(--step) + 1.5rem)` }}>
            {row.rails.slice(1).map((goesOn, i) => goesOn && <span key={i} aria-hidden="true" className="absolute inset-y-0 w-0.5 bg-line" style={{ left: at(i) }} />)}
            {row.depth > 0 && (
                <>
                    <span aria-hidden="true" className={`absolute top-0 w-0.5 bg-line ${row.last ? 'h-5' : 'h-full'}`} style={{ left: at(row.depth - 1) }} />
                    <span aria-hidden="true" className="absolute top-5 h-0.5 bg-line" style={{ left: at(row.depth - 1), width: 'var(--step)' }} />
                </>
            )}
            {row.parent && <span aria-hidden="true" className="absolute bottom-0 top-5 w-0.5 bg-line" style={{ left: at(row.depth) }} />}
            <span aria-hidden="true" className="absolute top-[0.9rem] h-3 w-3 rounded-full border-[3px] border-brand bg-page" style={{ left: `calc(${at(row.depth)} - 5px)` }} />
            {children}
        </span>
    );
}

export default function CentresTable({ facilities, referrals, availabilityOf }: {
    facilities: readonly Facility[];
    referrals: readonly ReferralRecord[];
    availabilityOf: (facilityId: string) => FacilityAvailability;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const label = say('Bed position', 'बिस्तरों की स्थिति', 'खाटांची स्थिती');

    const rows = rowsOf(facilities).map(row => {
        const coming = referrals.filter(r => r.toFacilityId === row.facility.id && isOpenReferral(r.status));
        return { row, a: availabilityOf(row.facility.id), coming: coming.length, emergencies: coming.filter(r => r.priority === 'EMERGENCY').length };
    });
    type Line = (typeof rows)[number];
    const sum = (of: (line: Line) => number) => rows.reduce((total, line) => total + of(line), 0);
    const beds = (of: (a: FacilityAvailability) => number) => sum(line => (line.a.reported ? of(line.a) : 0));

    return (
        <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
            <table className="table">
                <thead>
                    <tr>
                        <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>
                        <th scope="col" className="num">{say('Beds', 'बिस्तर', 'खाटा')}</th>
                        <th scope="col" className="num">{say('Available', 'उपलब्ध', 'उपलब्ध')}</th>
                        <th scope="col" className="num max-sm:hidden">{say('Reserved', 'आरक्षित', 'राखीव')}</th>
                        <th scope="col" className="num max-sm:hidden">{say('Incoming', 'आने वाले', 'येणारे')}</th>
                        <th scope="col" className="num max-sm:hidden">{say('Emergency', 'आपातकालीन', 'आपत्कालीन')}</th>
                        <th scope="col" className="max-sm:hidden">{say('Out of order', 'ख़राब उपकरण', 'नादुरुस्त उपकरणे')}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(({ row, a, coming, emergencies }) => {
                        const f = row.facility;
                        const down = equipmentDown(a).map(d => equipmentWord(d.kind, language)).join(', ');
                        return (
                            <tr key={f.id}>
                                <th scope="row" className="!py-0">
                                    <Branch row={row}>
                                        {shortName(f, language)}
                                        {coming > 0 && (
                                            <span className="block font-normal text-ink-2 sm:hidden">
                                                {say(`Incoming: ${coming}`, `आने वाले: ${coming}`, `येणारे: ${coming}`)}
                                                {emergencies > 0 && <span className="block font-semibold text-red">{say(`Emergency: ${emergencies}`, `आपातकालीन: ${emergencies}`, `आपत्कालीन: ${emergencies}`)}</span>}
                                            </span>
                                        )}
                                        {down && <span className="block font-normal text-ink-2 sm:hidden">{say(`Out of order: ${down}`, `ख़राब: ${down}`, `नादुरुस्त: ${down}`)}</span>}
                                    </Branch>
                                </th>
                                {a.reported ? (
                                    <>
                                        <td className="num">{a.totalBeds}</td>
                                        <td className={`num font-semibold ${a.totalBeds > 0 && a.availableBeds === 0 ? 'text-red' : ''}`}>{a.availableBeds}</td>
                                    </>
                                ) : f.type === 'SC' ? (
                                    // A sub-centre has no beds to report.
                                    <>
                                        <td className="num">0</td>
                                        <td className="num">0</td>
                                    </>
                                ) : (
                                    <td colSpan={2} className="text-right text-ink-2">{say('Not reported', 'सूचना नहीं', 'माहिती नाही')}</td>
                                )}
                                <td className="num max-sm:hidden">{a.reservedBeds}</td>
                                <td className="num max-sm:hidden">{coming}</td>
                                <td className={`num max-sm:hidden ${emergencies > 0 ? 'font-semibold text-red' : ''}`}>{emergencies}</td>
                                <td className="max-sm:hidden">{down || <span className="text-ink-2">{say('Nil', 'शून्य', 'नाही')}</span>}</td>
                            </tr>
                        );
                    })}
                </tbody>
                {rows.length > 1 && (
                    <tfoot>
                        <tr>
                            <th scope="row">{say('Total', 'कुल', 'एकूण')}</th>
                            <td className="num">{beds(a => a.totalBeds)}</td>
                            <td className="num">{beds(a => a.availableBeds)}</td>
                            <td className="num max-sm:hidden">{beds(a => a.reservedBeds)}</td>
                            <td className="num max-sm:hidden">{sum(line => line.coming)}</td>
                            <td className="num max-sm:hidden">{sum(line => line.emergencies)}</td>
                            <td className="max-sm:hidden" />
                        </tr>
                    </tfoot>
                )}
            </table>
        </div>
    );
}
