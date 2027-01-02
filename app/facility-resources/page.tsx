/**
 * Beds, equipment and the staff on duty at one centre, and its faults.
 *
 * Every referral is checked against these numbers before it is accepted. A
 * hospital administrator edits their own centre; the Super Admin edits any;
 * the others read. Beds under repair and beds held for a patient on the way
 * are never typed in: they come from open faults and accepted referrals, so
 * repairing the one or releasing the other gives the bed back by itself.
 */

'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import DevicesPanel from '@/components/shared/DevicesPanel';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import { Empty, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { PriorityTag } from '@/components/ui/Tag';
import { can, isDistrictWide } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { capacityCheck, holdsBed, occupancyPct } from '@/lib/capacity/availability';
import { requirementsFor } from '@/lib/capacity/requirements';
import { useAvailability, useNow } from '@/lib/capacity/useAvailability';
import { equipmentWord, needLine, shiftWord, specialtyWord, wardWord } from '@/lib/capacity/words';
import { shortName } from '@/lib/data/levels';
import { firstFacilityId, useFacilities } from '@/lib/facilities/directory';
import { useSay, type Say } from '@/lib/hooks/useSay';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { clockTime, dateTime, shortDate } from '@/lib/utils/time';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import { useResourceStore } from '@/stores/resourceStore';
import { EQUIPMENT_KINDS, SPECIALTIES, WARD_TYPES, type EquipmentKind, type FacilityResources, type MaintenanceTicket, type WardType } from '@/types/resources';

const report = (e: unknown) => toast.error(e instanceof Error ? e.message : String(e));
/** An empty box is no number, which the store refuses. Number('') would be 0: beds nobody is in. */
const bedCount = (text: string) => (text.trim() ? Number(text) : NaN);

type FaultDraft = { target: 'BEDS' | 'EQUIPMENT'; ward: WardType; equipment: EquipmentKind; units: string; severity: MaintenanceTicket['severity']; description: string; date: string };

/** "Ventilator", "ICU beds": what a fault is about. */
function faultOf(ticket: MaintenanceTicket, language: Language, say: Say): string {
    if (ticket.target.kind === 'EQUIPMENT') return equipmentWord(ticket.target.equipment, language);
    const ward = wardWord(ticket.target.ward, language);
    return say(`${ward} beds`, `${ward} बिस्तर`, `${ward} खाटा`);
}

export default function FacilityResourcesPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const resources = useResourceStore(s => s.resources);
    const tickets = useResourceStore(s => s.tickets);
    const loaded = useResourceStore(s => s.loaded);
    const store = useResourceStore.getState();
    const referrals = useReferralStore(s => s.referrals);
    const facilities = useFacilities();
    const availabilityOf = useAvailability();
    const now = useNow(30_000);

    const selectable = useMemo(() => facilities.filter(f => f.type !== 'SC'), [facilities]);
    const pinned = session?.facilityId && !isDistrictWide(session.role) ? session.facilityId : null;
    // District roles start on the district hospital, the facility with the most beds to report.
    const [facilityId, setFacilityId] = useState<string>(() => pinned ?? firstFacilityId('DH', facilities));
    useEffect(() => {
        if (pinned) setFacilityId(pinned);
    }, [pinned]);

    const [wardDraft, setWardDraft] = useState<Record<string, { total: string; occupied: string }>>({});
    const [fault, setFault] = useState<FaultDraft | null>(null);
    const [assigning, setAssigning] = useState<MaintenanceTicket | null>(null);
    const [closing, setClosing] = useState<MaintenanceTicket | null>(null);
    const [showRepaired, setShowRepaired] = useState(false);

    if (!session) return null;

    const facility = facilities.find(f => f.id === facilityId);
    const centre = facility ? shortName(facility, language) : facilityId;
    const res = resources.find(r => r.facilityId === facilityId);
    const a = availabilityOf(facilityId);
    const ownOrDistrict = isDistrictWide(session.role) || session.facilityId === facilityId;
    const manageBeds = can(session.role, 'capacity:manage') && ownOrDistrict;
    const manageFaults = can(session.role, 'maintenance:manage') && ownOrDistrict;
    const here = tickets.filter(t => t.facilityId === facilityId);
    const open = here.filter(t => t.status !== 'RESOLVED');
    const repaired = here.filter(t => t.status === 'RESOLVED');
    const full = occupancyPct(a);
    const outOfUse = Object.values(a.wards).reduce((sum, w) => sum + (w?.maintenance ?? 0), 0);

    const waiting = referrals
        .filter(r => r.toFacilityId === facilityId && ['SENT', 'DELIVERED', 'ACKNOWLEDGED'].includes(r.status))
        .sort((x, y) => Number(y.priority === 'EMERGENCY') - Number(x.priority === 'EMERGENCY'));
    const held = referrals.filter(r => holdsBed(r, facilityId, now));

    const saveWards = async () => {
        try {
            for (const [ward, draft] of Object.entries(wardDraft) as [WardType, { total: string; occupied: string }][]) {
                await store.updateWard(facilityId, ward, { total: bedCount(draft.total), occupied: bedCount(draft.occupied) }, session);
                setWardDraft(d => {
                    const next = { ...d };
                    delete next[ward];
                    return next;
                });
            }
            toast.success(say('Bed position updated', 'बिस्तरों की स्थिति अद्यतन की गई', 'खाटांची स्थिती अद्ययावत केली'));
        } catch (e) {
            report(e);
        }
    };

    const reportFault = () => setFault({
        target: res?.equipment.length ? 'EQUIPMENT' : 'BEDS',
        ward: res?.wards[0]?.ward ?? 'GENERAL',
        equipment: res?.equipment[0]?.kind ?? 'VENTILATOR',
        units: '1',
        severity: 'UNDER_MAINTENANCE',
        description: '',
        date: '',
    });

    const total = (n: number) => say(`Total: ${n}`, `कुल: ${n}`, `एकूण: ${n}`);
    const statusOf = (t: MaintenanceTicket) => t.status === 'RESOLVED'
        ? <>{say('Repaired', 'मरम्मत पूर्ण', 'दुरुस्त')}{t.resolvedAt && <span className="block text-ink-2">{dateTime(t.resolvedAt, language)}</span>}{t.resolutionNote && <span className="block text-ink-2">{t.resolutionNote}</span>}</>
        : t.severity === 'OUT_OF_ORDER'
          ? <span className="whitespace-nowrap font-semibold text-red">{say('Out of order', 'ख़राब', 'नादुरुस्त')}</span>
          : say('Under repair', 'मरम्मत में', 'दुरुस्तीत');

    return (
        <Page>
            <PageHead
                title={say('Beds and equipment', 'बिस्तर व उपकरण', 'खाटा व उपकरणे')}
                note={res
                    ? say(
                        `${centre}, ${shiftWord(res.shift, 'en').toLowerCase()} shift. As on ${dateTime(res.updatedAt, language)}, entered by ${res.updatedBy}.`,
                        `${centre}, ${shiftWord(res.shift, 'hi')} की पाली। ${dateTime(res.updatedAt, language)} की स्थिति। प्रविष्टि: ${res.updatedBy}।`,
                        `${centre}, ${shiftWord(res.shift, 'mr')}ची पाळी. ${dateTime(res.updatedAt, language)} रोजीची स्थिती. नोंद: ${res.updatedBy}.`
                    )
                    : centre}
            >
                {!pinned && (
                    <select value={facilityId} onChange={e => { setFacilityId(e.target.value); setWardDraft({}); }} aria-label={say('Facility', 'केंद्र', 'संस्था')} className="input w-auto">
                        {selectable.map(f => <option key={f.id} value={f.id}>{shortName(f, language)}</option>)}
                    </select>
                )}
                {manageFaults && res && <button type="button" onClick={reportFault} className="btn">{say('Report a fault', 'ख़राबी दर्ज करें', 'बिघाड नोंदवा')}</button>}
            </PageHead>

            {!loaded ? (
                <Section main title={say('Bed position', 'बिस्तरों की स्थिति', 'खाटांची स्थिती')}><Empty>{say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</Empty></Section>
            ) : !res ? (
                <Notice tone="attention">
                    {say(
                        `Bed and equipment status not reported by ${centre}.`,
                        `${centre} से बिस्तर और उपकरण की सूचना प्राप्त नहीं हुई है।`,
                        `${centre} कडून खाटा व उपकरणांची माहिती प्राप्त झालेली नाही.`
                    )}
                </Notice>
            ) : (
                <div className="space-y-5">
                    <Section
                        main
                        title={say('Bed position', 'बिस्तरों की स्थिति', 'खाटांची स्थिती')}
                        aside={full !== null && say(`Occupancy: ${full}%`, `भराव: ${full}%`, `व्याप्ती: ${full}%`)}
                    >
                        <div className="table-scroll" tabIndex={0} role="region" aria-label={say('Bed position by ward', 'वार्ड के अनुसार बिस्तरों की स्थिति', 'विभागानुसार खाटांची स्थिती')}>
                            <table className="table sm:[&_.num]:w-[15%] [&_:is(tbody,tfoot)_:is(td,th)]:align-middle">
                                <thead>
                                    <tr>
                                        <th scope="col">{say('Ward', 'वार्ड', 'विभाग')}</th>
                                        <th scope="col" className="num">{say('Total', 'कुल', 'एकूण')}</th>
                                        <th scope="col" className="num">{say('Occupied', 'भरे हुए', 'भरलेल्या')}</th>
                                        <th scope="col" className="num max-sm:hidden">{say('Reserved', 'आरक्षित', 'राखीव')}</th>
                                        <th scope="col" className="num max-sm:hidden">{say('Out of service', 'सेवा से बाहर', 'वापरात नाहीत')}</th>
                                        <th scope="col" className="num">{say('Available', 'उपलब्ध', 'उपलब्ध')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {WARD_TYPES.filter(w => manageBeds || res.wards.some(x => x.ward === w)).map(w => {
                                        const line = a.wards[w];
                                        const draft = wardDraft[w];
                                        const name = wardWord(w, language);
                                        const box = (key: 'total' | 'occupied', label: string) => (
                                            <input
                                                aria-label={label}
                                                inputMode="numeric"
                                                value={draft?.[key] ?? String(line?.[key] ?? 0)}
                                                onChange={e => setWardDraft(d => ({ ...d, [w]: { total: d[w]?.total ?? String(line?.total ?? 0), occupied: d[w]?.occupied ?? String(line?.occupied ?? 0), [key]: e.target.value } }))}
                                                className="input input-sm ml-auto w-14 text-right sm:w-16"
                                            />
                                        );
                                        const alsoGone = [
                                            line && line.reserved > 0 && say(`${line.reserved} reserved`, `${line.reserved} आरक्षित`, `${line.reserved} राखीव`),
                                            line && line.maintenance > 0 && say(`${line.maintenance} out of service`, `${line.maintenance} सेवा से बाहर`, `${line.maintenance} वापरात नाहीत`),
                                        ].filter(Boolean).join(', ');
                                        return (
                                            <tr key={w}>
                                                <th scope="row">
                                                    {name}
                                                    {alsoGone && <span className="block font-normal text-ink-2 sm:hidden">{alsoGone}</span>}
                                                </th>
                                                <td className="num">{manageBeds ? box('total', say(`${name}, total beds`, `${name}, कुल बिस्तर`, `${name}, एकूण खाटा`)) : line?.total ?? 0}</td>
                                                <td className="num">{manageBeds ? box('occupied', say(`${name}, occupied beds`, `${name}, भरे हुए बिस्तर`, `${name}, भरलेल्या खाटा`)) : line?.occupied ?? 0}</td>
                                                <td className="num max-sm:hidden">{line?.reserved ?? 0}</td>
                                                <td className="num max-sm:hidden">{line?.maintenance ?? 0}</td>
                                                <td className={`num font-semibold ${line && line.available === 0 && line.total > 0 ? 'text-red' : ''}`}>
                                                    {line?.available ?? 0}
                                                    {line && line.overBy > 0 && <span className="block text-xs font-normal">{say(`Excess: ${line.overBy}`, `अधिक: ${line.overBy}`, `जास्त: ${line.overBy}`)}</span>}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                                <tfoot>
                                    <tr>
                                        <th scope="row">{say('Total', 'कुल', 'एकूण')}</th>
                                        <td className={`num ${manageBeds ? 'pr-[1.3125rem]' : ''}`}>{a.totalBeds}</td>
                                        <td className={`num ${manageBeds ? 'pr-[1.3125rem]' : ''}`}>{a.occupiedBeds}</td>
                                        <td className="num max-sm:hidden">{a.reservedBeds}</td>
                                        <td className="num max-sm:hidden">{outOfUse}</td>
                                        <td className={`num ${a.availableBeds === 0 ? 'text-red' : ''}`}>{a.availableBeds}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                        {Object.keys(wardDraft).length > 0 && (
                            <div className="mt-4 flex flex-wrap justify-end gap-2">
                                <button type="button" onClick={() => setWardDraft({})} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                                <button type="button" onClick={() => void saveWards()} className="btn btn-primary">{say('Save bed position', 'बिस्तरों की स्थिति सहेजें', 'खाटांची स्थिती जतन करा')}</button>
                            </div>
                        )}
                    </Section>

                    {waiting.length > 0 && (
                        <Section title={say('Pending referrals', 'लंबित रेफरल', 'प्रलंबित संदर्भ')} aside={total(waiting.length)}>
                            <table className="table table-stack">
                                <thead>
                                    <tr>
                                        <th scope="col">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                        <th scope="col">{say('Referred by', 'रेफर करने वाला केंद्र', 'संदर्भ देणारी संस्था')}</th>
                                        <th scope="col">{say('Beds, equipment and staff', 'बिस्तर, उपकरण और कर्मचारी', 'खाटा, उपकरणे आणि कर्मचारी')}</th>
                                        <th scope="col" className="w-36">{say('Action', 'कार्रवाई', 'कृती')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {waiting.map(r => {
                                        const check = capacityCheck(requirementsFor(wf.requirementInputOf(r)), a);
                                        const short = check.items.filter(i => i.state === 'SHORT').map(i => needLine(i, a, language).need).join(', ');
                                        return (
                                            <tr key={r.id}>
                                                <th scope="row"><span className="mr-2 text-base max-sm:text-lg">{r.patientName}</span><PriorityTag priority={r.priority} /></th>
                                                <td>{centreLabel(r.fromFacilityId, r.fromFacilityName ?? '', language)}</td>
                                                <td>
                                                    {check.overall === 'OK' ? say('Available', 'उपलब्ध', 'उपलब्ध')
                                                        : check.overall === 'SHORT' ? <><strong className="font-semibold text-red">{say('Not available:', 'उपलब्ध नहीं:', 'उपलब्ध नाही:')}</strong> {short}</>
                                                        : say('Not known', 'ज्ञात नहीं', 'माहिती नाही')}
                                                </td>
                                                <td className="max-sm:mt-2"><Link href={`/referrals?id=${encodeURIComponent(r.id)}`} className="btn btn-sm">{say('View referral', 'रेफरल देखें', 'संदर्भ पाहा')}</Link></td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </Section>
                    )}

                    {held.length > 0 && (
                        <Section title={say('Beds reserved for referred patients', 'रेफर मरीज़ों के लिए आरक्षित बिस्तर', 'संदर्भित रुग्णांसाठी राखीव खाटा')} aside={total(held.length)}>
                            <table className="table table-stack">
                                <thead>
                                    <tr>
                                        <th scope="col">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                        <th scope="col">{say('Ward', 'वार्ड', 'विभाग')}</th>
                                        <th scope="col">{say('Status', 'स्थिति', 'स्थिती')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {held.map(r => (
                                        <tr key={r.id}>
                                            <th scope="row"><Link href={`/referrals?id=${encodeURIComponent(r.id)}`} className="link">{r.patientName}</Link></th>
                                            <td>{wardWord(r.reservation!.ward, language)}</td>
                                            <td>
                                                {r.status === 'PATIENT_ARRIVED'
                                                    ? say('Arrived, admission pending', 'पहुँच गए, भर्ती लंबित', 'पोहोचले, दाखल करणे प्रलंबित')
                                                    : say(`Reserved until ${clockTime(r.reservation!.expiresAt, 'en')}`, `${clockTime(r.reservation!.expiresAt, 'hi')} तक आरक्षित`, `${clockTime(r.reservation!.expiresAt, 'mr')} पर्यंत राखीव`)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </Section>
                    )}

                    <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_20rem]">
                        <Section title={say('Equipment', 'उपकरण', 'उपकरणे')}>
                            <EquipmentTable res={res} />
                        </Section>
                        <Section title={say('Doctors on duty', 'ड्यूटी पर डॉक्टर', 'कर्तव्यावरील डॉक्टर')}>
                            <ul className="rows text-sm">
                                {SPECIALTIES.filter(sp => manageBeds || (a.staff[sp] ?? 0) > 0).map(sp => {
                                    const count = a.staff[sp] ?? 0;
                                    const name = specialtyWord(sp, language);
                                    return (
                                        <li key={sp} className="flex items-center justify-between gap-4">
                                            <span>{name}</span>
                                            {manageBeds ? (
                                                <span className="flex items-center gap-1">
                                                    <Step label={say(`Decrease: ${name}`, `घटाएँ: ${name}`, `कमी करा: ${name}`)} disabled={count === 0} onClick={() => store.setStaffOnDuty(facilityId, sp, count - 1, session).catch(report)}>−</Step>
                                                    <span className="tnum w-8 text-center font-semibold">{count}</span>
                                                    <Step label={say(`Increase: ${name}`, `बढ़ाएँ: ${name}`, `वाढवा: ${name}`)} onClick={() => store.setStaffOnDuty(facilityId, sp, count + 1, session).catch(report)}>+</Step>
                                                </span>
                                            ) : <span className="tnum font-semibold">{count}</span>}
                                        </li>
                                    );
                                })}
                                {!manageBeds && SPECIALTIES.every(sp => !a.staff[sp]) && <li className="text-ink-2">{say('Nil', 'शून्य', 'नाही')}</li>}
                            </ul>
                        </Section>
                    </div>

                    <Section
                        title={say('Faults and repairs', 'ख़राबी और मरम्मत', 'बिघाड आणि दुरुस्ती')}
                        aside={repaired.length > 0 && (
                            <button type="button" onClick={() => setShowRepaired(v => !v)} aria-expanded={showRepaired} className="btn-text text-sm">
                                {showRepaired ? say('Hide completed repairs', 'पूर्ण मरम्मत छिपाएँ', 'पूर्ण झालेल्या दुरुस्त्या लपवा') : say(`Show completed repairs (${repaired.length})`, `पूर्ण मरम्मत दिखाएँ (${repaired.length})`, `पूर्ण झालेल्या दुरुस्त्या दाखवा (${repaired.length})`)}
                            </button>
                        )}
                    >
                        {open.length === 0 && !showRepaired ? <Empty>{say('No faults reported.', 'कोई ख़राबी दर्ज नहीं।', 'बिघाडाची नोंद नाही.')}</Empty> : (
                            <table className="table table-stack">
                                <thead>
                                    <tr>
                                        <th scope="col">{say('Item', 'उपकरण / बिस्तर', 'उपकरण / खाट')}</th>
                                        <th scope="col">{say('Fault', 'ख़राबी', 'बिघाड')}</th>
                                        <th scope="col">{say('Reported', 'दर्ज', 'नोंद')}</th>
                                        <th scope="col">{say('Assigned to', 'सौंपा गया', 'सोपवले')}</th>
                                        <th scope="col">{say('Status', 'स्थिति', 'स्थिती')}</th>
                                        {manageFaults && <th scope="col">{say('Action', 'कार्रवाई', 'कृती')}</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...open, ...(showRepaired ? repaired : [])].map(t => (
                                        <tr key={t.id}>
                                            <th scope="row" className="whitespace-nowrap">{faultOf(t, language, say)}{t.units > 1 && ` (${t.units})`}</th>
                                            <td>{t.description}</td>
                                            <td><span className="text-ink-2 sm:hidden">{say('Reported', 'दर्ज', 'नोंद')}: </span><span className="whitespace-nowrap">{dateTime(t.reportedAt, language)}</span><span className="block text-ink-2 max-sm:inline"><span className="sm:hidden">, </span>{t.reportedBy}</span></td>
                                            <td>
                                                <span className="text-ink-2 sm:hidden">{say('Assigned to', 'सौंपा गया', 'सोपवले')}: </span>
                                                {t.assignedTo ?? <span className="text-ink-2">{say('Not assigned', 'सौंपा नहीं गया', 'सोपवलेले नाही')}</span>}
                                                {t.expectedRepairDate && t.status !== 'RESOLVED' && <span className="block text-ink-2">{say(`Expected by ${shortDate(t.expectedRepairDate, 'en')}`, `अपेक्षित: ${shortDate(t.expectedRepairDate, 'hi')}`, `अपेक्षित: ${shortDate(t.expectedRepairDate, 'mr')}`)}</span>}
                                            </td>
                                            <td>{statusOf(t)}</td>
                                            {manageFaults && (
                                                <td className="max-sm:mt-2">
                                                    {t.status !== 'RESOLVED' && (
                                                        <span className="flex flex-wrap gap-2">
                                                            <button type="button" onClick={() => setAssigning(t)} className="btn btn-sm">{t.assignedTo ? say('Reassign', 'फिर सौंपें', 'पुन्हा सोपवा') : say('Assign', 'सौंपें', 'सोपवा')}</button>
                                                            <button type="button" onClick={() => setClosing(t)} className="btn btn-sm">{say('Repaired', 'मरम्मत पूर्ण', 'दुरुस्त')}</button>
                                                        </span>
                                                    )}
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        )}
                    </Section>
                </div>
            )}

            {/* Which of this centre's phones still hold records, before one is lost. */}
            <DevicesPanel facilityId={facilityId} title={say('Phones and computers', 'फ़ोन और कंप्यूटर', 'फोन आणि संगणक')} className="mt-5" />

            {fault && res && <FaultDialog draft={fault} res={res} onChange={setFault} onClose={() => setFault(null)} facilityId={facilityId} />}
            {assigning && <AssignDialog ticket={assigning} onClose={() => setAssigning(null)} />}
            {closing && <RepairedDialog ticket={closing} onClose={() => setClosing(null)} />}
        </Page>
    );
}

function Step({ label, children, ...rest }: { label: string; children: ReactNode; disabled?: boolean; onClick: () => void }) {
    return <button type="button" aria-label={label} className="touch-target inline-flex h-7 w-7 items-center justify-center rounded border border-line-strong text-lg leading-none text-brand hover:bg-brand-tint disabled:opacity-40" {...rest}>{children}</button>;
}

/** What the centre keeps and how much of it works. What it does not keep is one line, not a row each. */
function EquipmentTable({ res }: { res: FacilityResources }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const a = useAvailability()(res.facilityId);
    const kept = EQUIPMENT_KINDS.filter(kind => a.equipment[kind]);
    const absent = EQUIPMENT_KINDS.filter(kind => !a.equipment[kind]).map(kind => equipmentWord(kind, language));
    const inRepair = kept.some(kind => a.equipment[kind]!.working < a.equipment[kind]!.units);
    return (
        <>
            {kept.length > 0 && (
                <div className="table-scroll">
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col">{say('Equipment', 'उपकरण', 'उपकरण')}</th>
                                <th scope="col" className="num">{say('Total', 'कुल', 'एकूण')}</th>
                                <th scope="col" className="num">{say('Working', 'चालू', 'चालू')}</th>
                                {inRepair && <th scope="col" className="max-sm:hidden">{say('Expected date of repair', 'मरम्मत की अपेक्षित तिथि', 'दुरुस्तीची अपेक्षित तारीख')}</th>}
                            </tr>
                        </thead>
                        <tbody>
                            {kept.map(kind => {
                                const e = a.equipment[kind]!;
                                const back = e.working < e.units && (e.expectedRepairDate ? shortDate(e.expectedRepairDate, language) : say('Not known', 'ज्ञात नहीं', 'माहिती नाही'));
                                return (
                                    <tr key={kind}>
                                        <th scope="row">
                                            {equipmentWord(kind, language)}
                                            {back && <span className="block font-normal text-ink-2 sm:hidden">{say('Repair expected', 'मरम्मत अपेक्षित', 'दुरुस्ती अपेक्षित')}: {back}</span>}
                                        </th>
                                        <td className="num">{e.units}</td>
                                        <td className={`num font-semibold ${e.working === 0 ? 'text-red' : ''}`}>{e.working}</td>
                                        {inRepair && <td className="max-sm:hidden">{back || <span className="text-ink-2">{say('Not applicable', 'लागू नहीं', 'लागू नाही')}</span>}</td>}
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {absent.length > 0 && <p className={`text-sm text-ink-2 ${kept.length > 0 ? 'mt-3' : ''}`}>{say('Not available at this facility', 'इस केंद्र पर उपलब्ध नहीं', 'या संस्थेत उपलब्ध नाही')}: {absent.join(', ')}</p>}
        </>
    );
}

function FaultDialog({ draft, res, onChange, onClose, facilityId }: { draft: FaultDraft; res: FacilityResources; onChange: (draft: FaultDraft) => void; onClose: () => void; facilityId: string }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const beds = draft.target === 'BEDS';

    const submit = async () => {
        if (!session) return;
        try {
            await useResourceStore.getState().reportIssue({
                facilityId,
                target: beds ? { kind: 'BEDS', ward: draft.ward } : { kind: 'EQUIPMENT', equipment: draft.equipment },
                units: Number(draft.units),
                severity: draft.severity,
                description: draft.description,
                expectedRepairDate: draft.date || undefined,
            }, session);
            toast.success(say('Fault reported. Availability updated.', 'ख़राबी दर्ज की गई। उपलब्धता अद्यतन हुई।', 'बिघाड नोंदवला. उपलब्धता अद्ययावत झाली.'));
            onClose();
        } catch (e) {
            report(e);
        }
    };

    return (
        <Dialog
            title={say('Report a fault', 'ख़राबी दर्ज करें', 'बिघाड नोंदवा')}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="button" onClick={() => void submit()} className="btn btn-primary">{say('Report fault', 'ख़राबी दर्ज करें', 'बिघाड नोंदवा')}</button>
            </>}
        >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={say('Item', 'उपकरण / बिस्तर', 'उपकरण / खाट')} htmlFor="fault-what">
                    <select
                        id="fault-what"
                        value={beds ? `BEDS:${draft.ward}` : `EQUIPMENT:${draft.equipment}`}
                        onChange={e => {
                            const [target, key] = e.target.value.split(':');
                            onChange(target === 'BEDS' ? { ...draft, target, ward: key as WardType } : { ...draft, target: 'EQUIPMENT', equipment: key as EquipmentKind });
                        }}
                        className="input"
                    >
                        <optgroup label={say('Equipment', 'उपकरण', 'उपकरणे')}>
                            {res.equipment.map(e => <option key={e.kind} value={`EQUIPMENT:${e.kind}`}>{equipmentWord(e.kind, language)}</option>)}
                        </optgroup>
                        <optgroup label={say('Beds', 'बिस्तर', 'खाटा')}>
                            {res.wards.map(w => <option key={w.ward} value={`BEDS:${w.ward}`}>{say(`${wardWord(w.ward, 'en')} beds`, `${wardWord(w.ward, 'hi')} बिस्तर`, `${wardWord(w.ward, 'mr')} खाटा`)}</option>)}
                        </optgroup>
                    </select>
                </Field>
                <Field label={say('Number', 'संख्या', 'संख्या')} htmlFor="fault-units">
                    <input id="fault-units" inputMode="numeric" value={draft.units} onChange={e => onChange({ ...draft, units: e.target.value })} className="input" />
                </Field>
                <Field label={say('Nature of fault', 'ख़राबी का विवरण', 'बिघाडाचे स्वरूप')} htmlFor="fault-description" className="sm:col-span-2">
                    <input id="fault-description" value={draft.description} onChange={e => onChange({ ...draft, description: e.target.value })} className="input" />
                </Field>
                <fieldset className="sm:col-span-2">
                    <legend className="label">{say('Status', 'स्थिति', 'स्थिती')}</legend>
                    <div className="flex flex-wrap gap-x-6 gap-y-2">
                        {([['UNDER_MAINTENANCE', say('Under repair', 'मरम्मत में', 'दुरुस्तीत')], ['OUT_OF_ORDER', say('Out of order', 'ख़राब', 'नादुरुस्त')]] as const).map(([value, label]) => (
                            <label key={value} className="flex items-center gap-2">
                                <input type="radio" name="fault-severity" checked={draft.severity === value} onChange={() => onChange({ ...draft, severity: value })} className="h-[1.125rem] w-[1.125rem]" />{label}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <Field label={say('Expected date of repair', 'मरम्मत की अपेक्षित तिथि', 'दुरुस्तीची अपेक्षित तारीख')} optional={say('optional', 'वैकल्पिक', 'ऐच्छिक')} htmlFor="fault-date">
                    <input id="fault-date" type="date" value={draft.date} onChange={e => onChange({ ...draft, date: e.target.value })} className="input" />
                </Field>
            </div>
        </Dialog>
    );
}

function AssignDialog({ ticket, onClose }: { ticket: MaintenanceTicket; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const [who, setWho] = useState(ticket.assignedTo ?? '');
    const [date, setDate] = useState(ticket.expectedRepairDate ?? '');
    const save = async () => {
        if (!session) return;
        try {
            await useResourceStore.getState().assignIssue(ticket.id, who, date || undefined, session);
            toast.success(say(`Assigned to ${who.trim()}`, `${who.trim()} को सौंपा गया`, `${who.trim()} यांना सोपवले`));
            onClose();
        } catch (e) {
            report(e);
        }
    };
    return (
        <Dialog
            title={say('Assign repair', 'मरम्मत सौंपें', 'दुरुस्ती सोपवा')}
            note={faultOf(ticket, language, say)}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="button" onClick={() => void save()} className="btn btn-primary">{say('Save', 'सहेजें', 'जतन करा')}</button>
            </>}
        >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={say('Person or agency', 'व्यक्ति या एजेंसी', 'व्यक्ती किंवा संस्था')} htmlFor="assign-who"><input id="assign-who" value={who} onChange={e => setWho(e.target.value)} className="input" /></Field>
                <Field label={say('Expected date of repair', 'मरम्मत की अपेक्षित तिथि', 'दुरुस्तीची अपेक्षित तारीख')} optional={say('optional', 'वैकल्पिक', 'ऐच्छिक')} htmlFor="assign-date"><input id="assign-date" type="date" value={date} onChange={e => setDate(e.target.value)} className="input" /></Field>
            </div>
        </Dialog>
    );
}

function RepairedDialog({ ticket, onClose }: { ticket: MaintenanceTicket; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const [note, setNote] = useState('');
    const save = async () => {
        if (!session) return;
        try {
            await useResourceStore.getState().resolveIssue(ticket.id, note, session);
            toast.success(say('Marked as repaired. Availability updated.', 'मरम्मत पूर्ण दर्ज की गई। उपलब्धता अद्यतन हुई।', 'दुरुस्ती पूर्ण झाल्याची नोंद केली. उपलब्धता अद्ययावत झाली.'));
            onClose();
        } catch (e) {
            report(e);
        }
    };
    return (
        <Dialog
            title={say('Mark as repaired', 'मरम्मत पूर्ण दर्ज करें', 'दुरुस्ती पूर्ण झाल्याची नोंद करा')}
            note={faultOf(ticket, language, say)}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="button" onClick={() => void save()} className="btn btn-primary">{say('Mark as repaired', 'मरम्मत पूर्ण दर्ज करें', 'दुरुस्ती पूर्ण झाल्याची नोंद करा')}</button>
            </>}
        >
            <Field label={say('Work done', 'किया गया कार्य', 'केलेले काम')} optional={say('optional', 'वैकल्पिक', 'ऐच्छिक')} htmlFor="repaired-note"><input id="repaired-note" value={note} onChange={e => setNote(e.target.value)} className="input" /></Field>
        </Dialog>
    );
}
