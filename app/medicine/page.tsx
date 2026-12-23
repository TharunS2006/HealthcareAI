/**
 * Medicine stock at the officer's own centre: what there is, what to reorder,
 * and what to use first. A count changes only when someone records what came
 * in or was given out. The reorder list is for the district drug store; the
 * app does not send it, and says so.
 */

'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import toast from 'react-hot-toast';
import { Segmented, Tabs } from '@/components/ui/Choice';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import Icon from '@/components/ui/Icon';
import { Empty, Page, PageHead, Section } from '@/components/ui/Page';
import { Tag } from '@/components/ui/Tag';
import { scopeToFacility } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { saveTextFile } from '@/lib/native/files';
import { nearExpiry, requisitionCsv, requisitionLines, stockNeed, STOCK_NEEDS, type RequisitionLine, type StockMovementKind, type StockNeed } from '@/lib/stock/movement';
import { centreLabel } from '@/lib/utils/facilityName';
import { fullDate } from '@/lib/utils/time';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import type { MedicineStockItem } from '@/types/facility';

type View = 'ALL' | 'REORDER' | 'EXPIRY';

function categoryWord(category: MedicineStockItem['category'], say: Say): string {
    switch (category) {
        case 'Analgesic': return say('Pain and fever', 'दर्द और बुख़ार', 'वेदना आणि ताप');
        case 'Antibiotic': return say('Antibiotic', 'एंटीबायोटिक', 'प्रतिजैविक');
        case 'Maternal/ANC': return say('Pregnancy and delivery', 'गर्भावस्था और प्रसव', 'गरोदरपण आणि प्रसूती');
        case 'Anti-diabetic': return say('Diabetes', 'मधुमेह', 'मधुमेह');
        case 'Cardiovascular': return say('Heart and blood pressure', 'हृदय और रक्तचाप', 'हृदय आणि रक्तदाब');
        case 'Rehydration': return say('Rehydration', 'पानी की कमी', 'शरीरातील पाणी कमी होणे');
        case 'Respiratory': return say('Breathing', 'साँस', 'श्वसन');
        case 'Supplement': return say('Supplement', 'पोषक पूरक', 'पोषक पूरक');
        case 'Antimalarial': return say('Malaria', 'मलेरिया', 'मलेरिया');
        case 'Emergency': return say('Emergency', 'आपातकालीन', 'आपत्कालीन');
    }
}

function needWord(need: StockNeed, say: Say): string {
    switch (need) {
        case 'OUT': return say('Out of stock', 'स्टॉक समाप्त', 'साठा संपला');
        case 'EXPIRED': return say('Expired, do not issue', 'एक्सपायर्ड, वितरण न करें', 'मुदत संपली, वितरण करू नका');
        case 'LOW': return say('Below minimum', 'न्यूनतम से कम', 'किमानपेक्षा कमी');
        case 'USE_FIRST': return say('Near expiry', 'एक्सपायरी निकट', 'मुदत जवळ');
        case 'ENOUGH': return say('Sufficient', 'पर्याप्त', 'पुरेसा');
    }
}

export default function MedicinePage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const { medicines: all, loadAll } = useFacilityStore();
    const medicines = scopeToFacility(all, session, m => [m.facilityId]);
    const oneCentre = new Set(medicines.map(m => m.facilityId)).size <= 1;

    const [view, setView] = useState<View>('ALL');
    const [query, setQuery] = useState('');
    const [moving, setMoving] = useState<MedicineStockItem | null>(null);
    const [reordering, setReordering] = useState(false);

    useEffect(() => {
        void loadAll();
    }, [loadAll]);

    const lines = useMemo(() => medicines
        .map(item => ({ item, need: stockNeed(item) }))
        .sort((a, b) => STOCK_NEEDS.indexOf(a.need) - STOCK_NEEDS.indexOf(b.need) || a.item.name.localeCompare(b.item.name)), [medicines]);
    const reorder = requisitionLines(medicines);
    const wanted = ({ item, need }: { item: MedicineStockItem; need: StockNeed }) => view === 'ALL' || (view === 'REORDER' ? need === 'OUT' || need === 'LOW' : nearExpiry(item));
    const shown = lines.filter(l => wanted(l) && l.item.name.toLowerCase().includes(query.trim().toLowerCase()));

    return (
        <Page>
            <PageHead
                title={say('Medicine stock', 'दवा स्टॉक', 'औषध साठा')}
                note={session?.facilityId && centreLabel(session.facilityId, session.facilityName ?? '', language)}
            >
                <button type="button" onClick={() => setReordering(true)} className="btn">{say(`Indent list (${reorder.length})`, `इंडेंट सूची (${reorder.length})`, `मागणीपत्र (${reorder.length})`)}</button>
            </PageHead>

            <Tabs<View>
                label={say('Show', 'दिखाएँ', 'दाखवा')}
                value={view}
                onChange={setView}
                options={[
                    { value: 'ALL', label: say('All', 'सभी', 'सर्व'), count: lines.length },
                    { value: 'REORDER', label: say('Below minimum', 'न्यूनतम से कम', 'किमानपेक्षा कमी'), count: reorder.length },
                    { value: 'EXPIRY', label: say('Near expiry', 'एक्सपायरी निकट', 'मुदत जवळ'), count: medicines.filter(item => nearExpiry(item)).length },
                ]}
            />
            <div className="filters joined one-line mb-5">
                <label htmlFor="stock-search" className="label">{say('Name of the medicine', 'दवा का नाम', 'औषधाचे नाव')}</label>
                <input id="stock-search" type="search" value={query} onChange={e => setQuery(e.target.value)} className="input" />
            </div>

            <Section main id="stock-register" title={say('Stock register', 'स्टॉक रजिस्टर', 'साठा नोंदवही')} aside={query.trim() && say(`Total: ${shown.length}`, `कुल: ${shown.length}`, `एकूण: ${shown.length}`)}>
                {shown.length === 0 ? (
                    <Empty>
                        {query.trim()
                            ? say(`No medicine named “${query.trim()}”.`, `“${query.trim()}” नाम की कोई दवा नहीं।`, `“${query.trim()}” नावाचे औषध नाही.`)
                            : view === 'REORDER'
                              ? say('No medicine below minimum stock.', 'कोई दवा न्यूनतम स्टॉक से कम नहीं।', 'किमान साठ्यापेक्षा कमी असलेले औषध नाही.')
                              : view === 'EXPIRY'
                                ? say('No medicine near expiry.', 'कोई दवा एक्सपायरी के निकट नहीं।', 'मुदत जवळ आलेले औषध नाही.')
                                : say('No medicines in the register.', 'रजिस्टर में कोई दवा नहीं।', 'नोंदवहीत औषध नाही.')}
                    </Empty>
                ) : (
                    <div className="table-scroll" tabIndex={0} role="region" aria-label={say('Medicine stock', 'दवा स्टॉक', 'औषध साठा')}>
                        <table className="table">
                            <thead>
                                <tr>
                                    <th scope="col">{say('Medicine', 'दवा', 'औषध')}</th>
                                    {!oneCentre && <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>}
                                    <th scope="col" className="num">{say('Stock in hand', 'उपलब्ध स्टॉक', 'शिल्लक साठा')}</th>
                                    <th scope="col" className="num max-sm:hidden">{say('Minimum stock', 'न्यूनतम स्टॉक', 'किमान साठा')}</th>
                                    <th scope="col" className="max-sm:hidden">{say('Batch no. and expiry', 'बैच संख्या और एक्सपायरी', 'बॅच क्र. आणि मुदत')}</th>
                                    <th scope="col" className="max-sm:hidden">{say('Status', 'स्थिति', 'स्थिती')}</th>
                                    <th scope="col" className="max-sm:hidden">{say('Action', 'कार्रवाई', 'कृती')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {shown.map(({ item, need }) => {
                                    const state = need === 'ENOUGH'
                                        ? <span className="text-ink-2">{needWord(need, say)}</span>
                                        : (
                                            <span className="flex flex-col items-start gap-1.5 max-sm:items-end">
                                                <Tag className={`!whitespace-normal ${need === 'OUT' || need === 'EXPIRED' ? 'tag-red' : 'tag-yellow'}`}>{needWord(need, say)}</Tag>
                                                {need === 'LOW' && nearExpiry(item) && <Tag className="tag-yellow !whitespace-normal">{needWord('USE_FIRST', say)}</Tag>}
                                            </span>
                                        );
                                    const record = <button type="button" onClick={() => setMoving(item)} className="btn btn-sm" aria-label={say(`Update stock: ${item.name}`, `स्टॉक अद्यतन करें: ${item.name}`, `साठा अद्ययावत करा: ${item.name}`)}>{say('Update stock', 'स्टॉक अद्यतन करें', 'साठा अद्ययावत करा')}</button>;
                                    const expiry = item.expiryDate && <span className={`whitespace-nowrap ${need === 'EXPIRED' ? 'font-semibold text-red' : 'text-ink-2'}`}>{fullDate(item.expiryDate, language)}</span>;
                                    return (
                                        <tr key={item.id}>
                                            <th scope="row">
                                                {item.name}
                                                <span className="block font-normal text-ink-2">{categoryWord(item.category, say)}</span>
                                                <span className="block text-sm font-normal text-ink-2 sm:hidden">{item.batchNumber}{expiry && <>, {expiry}</>}</span>
                                            </th>
                                            {!oneCentre && <td>{centreLabel(item.facilityId, item.facilityName, language)}</td>}
                                            <td className="num">
                                                <span className={`font-semibold ${need === 'OUT' || need === 'LOW' ? 'text-red' : ''}`}>{item.currentStock}</span> <span className="text-ink-2">{item.unit}</span>
                                                <span className="block text-sm sm:hidden">{state}</span>
                                                <span className="mt-1.5 block sm:hidden">{record}</span>
                                            </td>
                                            <td className="num max-sm:hidden">{item.minimumRequiredStock}</td>
                                            <td className="max-sm:hidden">{item.batchNumber}{expiry && <span className="block text-sm">{expiry}</span>}</td>
                                            <td className="max-sm:hidden">{state}</td>
                                            <td className="max-sm:hidden">{record}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </Section>

            {moving && <MovementDialog item={moving} onClose={() => setMoving(null)} />}
            {reordering && <ReorderDialog lines={reorder} oneCentre={oneCentre} onClose={() => setReordering(false)} />}
        </Page>
    );
}

function MovementDialog({ item, onClose }: { item: MedicineStockItem; onClose: () => void }) {
    const say = useSay();
    const recordStockMovement = useFacilityStore(s => s.recordStockMovement);
    const [kind, setKind] = useState<StockMovementKind>('ISSUED');
    const [quantity, setQuantity] = useState('');
    const [batch, setBatch] = useState('');
    const [expiry, setExpiry] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        const problem = await recordStockMovement(item.id, kind, Number(quantity), { batchNumber: batch, expiryDate: expiry });
        setBusy(false);
        if (problem) setError(problem);
        else onClose();
    };

    return (
        <Dialog
            title={item.name}
            note={say(`Stock in hand: ${item.currentStock} ${item.unit}`, `उपलब्ध स्टॉक: ${item.currentStock} ${item.unit}`, `शिल्लक साठा: ${item.currentStock} ${item.unit}`)}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="submit" form="stock-movement" disabled={busy} className="btn btn-primary">{say('Save', 'सहेजें', 'जतन करा')}</button>
            </>}
        >
            <form id="stock-movement" onSubmit={save} className="space-y-4">
                <Segmented<StockMovementKind>
                    label={say('Type of entry', 'प्रविष्टि का प्रकार', 'नोंदीचा प्रकार')}
                    value={kind}
                    onChange={setKind}
                    options={[{ value: 'ISSUED', label: say('Issued', 'वितरित', 'वितरित') }, { value: 'RECEIVED', label: say('Received', 'प्राप्त', 'प्राप्त') }]}
                />
                <Field label={say(`Quantity (${item.unit})`, `मात्रा (${item.unit})`, `प्रमाण (${item.unit})`)} htmlFor="stock-quantity" error={error}>
                    <input id="stock-quantity" type="number" inputMode="numeric" min={1} step={1} required value={quantity} onChange={e => { setQuantity(e.target.value); setError(null); }} className="input w-40" />
                </Field>
                {kind === 'RECEIVED' && (
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <Field label={say('Batch no.', 'बैच संख्या', 'बॅच क्र.')} optional={say('for a new batch', 'नए बैच के लिए', 'नवीन बॅचसाठी')} htmlFor="stock-batch">
                            <input id="stock-batch" value={batch} onChange={e => setBatch(e.target.value)} maxLength={40} className="input" />
                        </Field>
                        <Field label={say('Expiry date', 'एक्सपायरी तिथि', 'मुदत संपण्याची तारीख')} optional={say('for a new batch', 'नए बैच के लिए', 'नवीन बॅचसाठी')} htmlFor="stock-expiry">
                            <input id="stock-expiry" type="date" value={expiry} onChange={e => setExpiry(e.target.value)} className="input" />
                        </Field>
                    </div>
                )}
            </form>
        </Dialog>
    );
}

function ReorderDialog({ lines, oneCentre, onClose }: { lines: RequisitionLine[]; oneCentre: boolean; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(lines.map(l => `${l.name}, ${l.facilityName}: ${l.quantityToMinimum} ${l.unit} (${l.currentStock}/${l.minimumRequiredStock})`).join('\n'));
            toast.success(say('List copied', 'सूची कॉपी हुई', 'यादी कॉपी झाली'));
        } catch {
            toast.error(say('Copying is blocked by this browser. Download the file instead.', 'इस ब्राउज़र में कॉपी की अनुमति नहीं है। फ़ाइल डाउनलोड करें।', 'या ब्राउझरमध्ये कॉपी करण्यास परवानगी नाही. फाइल डाउनलोड करा.'));
        }
    };
    // A download in a browser; the share sheet in the Android and iOS apps.
    const save = async () => {
        const d = new Date();
        const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        try {
            await saveTextFile(`reorder-list-${day}.csv`, requisitionCsv(lines), 'text/csv;charset=utf-8');
        } catch {
            toast.error(say('The file could not be saved. Copy the list instead.', 'फ़ाइल सहेजी नहीं जा सकी। सूची कॉपी करें।', 'फाइल जतन झाली नाही. यादी कॉपी करा.'));
        }
    };

    return (
        <Dialog
            wide
            title={say('Indent list', 'इंडेंट सूची', 'मागणीपत्र')}
            note={say('For submission to the district drug store. Not sent automatically.', 'जिला औषधि भंडार में जमा करने के लिए। यह अपने-आप नहीं भेजी जाती।', 'जिल्हा औषध भांडारात सादर करण्यासाठी. हे आपोआप पाठवले जात नाही.')}
            onClose={onClose}
            footer={lines.length > 0 && <>
                <button type="button" onClick={() => void copy()} className="btn">{say('Copy', 'कॉपी करें', 'कॉपी करा')}</button>
                <button type="button" onClick={() => void save()} className="btn btn-primary"><Icon name="download" />{say('Download (CSV)', 'डाउनलोड करें (CSV)', 'डाउनलोड करा (CSV)')}</button>
            </>}
        >
            {lines.length === 0 ? <p>{say('No medicine below minimum stock.', 'कोई दवा न्यूनतम स्टॉक से कम नहीं।', 'किमान साठ्यापेक्षा कमी असलेले औषध नाही.')}</p> : (
                <div className="table-scroll">
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col">{say('Medicine', 'दवा', 'औषध')}</th>
                                {!oneCentre && <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>}
                                <th scope="col" className="num">{say('Stock in hand', 'उपलब्ध स्टॉक', 'शिल्लक साठा')}</th>
                                <th scope="col" className="num">{say('Minimum stock', 'न्यूनतम स्टॉक', 'किमान साठा')}</th>
                                <th scope="col" className="num">{say('Indent quantity', 'इंडेंट मात्रा', 'मागणी प्रमाण')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {lines.map(l => (
                                <tr key={`${l.facilityName}-${l.name}`}>
                                    <th scope="row">{l.name}</th>
                                    {!oneCentre && <td>{centreLabel(l.facilityId, l.facilityName, language)}</td>}
                                    <td className="num">{l.currentStock}</td>
                                    <td className="num">{l.minimumRequiredStock}</td>
                                    <td className="num font-semibold">{l.quantityToMinimum} {l.unit}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Dialog>
    );
}
