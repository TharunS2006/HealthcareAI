/**
 * The two databases, as they are: this device's own, which works with no
 * network, and the district service's, which devices upload to when there is
 * one. For whoever has to check that a record made offline really arrived.
 *
 * Three things it must get right:
 *   - A district service that cannot be reached must not look like an empty
 *     one. "Nothing was uploaded" and "I could not ask" are opposite answers.
 *   - The device's side never shows seed data in place of an empty store.
 *     Other readers in lib/db.ts do, so that screens are not blank; here an
 *     empty store is a fact.
 *   - What is in both is worked out from the ids present on both sides.
 */

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import PilotStudyPanel from '@/components/dashboard/PilotStudyPanel';
import { Tabs } from '@/components/ui/Choice';
import Icon from '@/components/ui/Icon';
import { Empty, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { reportingBaseUrl } from '@/lib/cloudEndpoint';
import { PRODUCTION } from '@/lib/config/mode';
import { inspectStores, type StoreSnapshot } from '@/lib/db';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { fetchStore, type StoreDump, type StoreResult } from '@/lib/sync/cloudRecords';

/** How often both sides are read again, so an upload appears by itself. */
const POLL_MS = 15_000;

type Failure = Extract<StoreResult, { ok: false }>['reason'];
type Service = { kind: 'loading' } | { kind: 'ok'; store: StoreDump } | { kind: 'error'; reason: Failure };

/** What each of this device's stores holds. */
function storeName(name: string, say: Say): string {
    switch (name) {
        case 'appointments': return say('Appointments', 'अपॉइंटमेंट', 'भेटीच्या वेळा');
        case 'auditLog': return say('Audit trail', 'ऑडिट ट्रेल', 'ऑडिट ट्रेल');
        case 'diagnostics': return say('Laboratory tests', 'प्रयोगशाला जाँच', 'प्रयोगशाळा तपासण्या');
        case 'facilities': return say('Facilities', 'केंद्र', 'संस्था');
        case 'facilityResources': return say('Beds and staff on duty', 'बिस्तर व ड्यूटी पर कर्मचारी', 'खाटा व कर्तव्यावरील कर्मचारी');
        case 'maintenanceLog': return say('Faults and repairs', 'ख़राबी व मरम्मत', 'बिघाड व दुरुस्ती');
        case 'medicineStock': return say('Medicine stock', 'दवा स्टॉक', 'औषध साठा');
        case 'notifications': return say('Notifications', 'सूचनाएँ', 'सूचना');
        case 'patients': return say('Patients', 'मरीज़', 'रुग्ण');
        case 'queue': return say('OPD tokens', 'ओपीडी टोकन', 'ओपीडी टोकन');
        case 'referrals': return say('Referrals', 'रेफरल', 'संदर्भ');
        case 'syncQueue': return say('Pending upload', 'अपलोड लंबित', 'अपलोड प्रलंबित');
        case 'users': return say('User accounts', 'उपयोगकर्ता खाते', 'वापरकर्ता खाती');
        default: return name;
    }
}

export default function DataVerificationPage() {
    const say = useSay();
    const [view, setView] = useState<'RECORDS' | 'PILOT'>('RECORDS');
    return (
        <Page>
            <PageHead
                title={say('Data verification', 'डेटा सत्यापन', 'माहिती पडताळणी')}
                note={say('Records as stored on this device and at the district service.', 'इस डिवाइस और जिला सेवा पर सहेजे गए रिकॉर्ड।', 'या उपकरणावर आणि जिल्हा सेवेत साठवलेल्या नोंदी.')}
            />
            <Tabs
                label={say('What to show', 'क्या देखना है', 'काय पाहायचे')}
                value={view}
                onChange={setView}
                className="mb-5"
                options={[
                    { value: 'RECORDS', label: say('Records', 'रिकॉर्ड', 'नोंदी') },
                    { value: 'PILOT', label: say('Pilot study', 'पायलट अध्ययन', 'पथदर्शी अभ्यास') },
                ]}
            />
            {view === 'RECORDS' ? <Records /> : <PilotStudyPanel />}
        </Page>
    );
}

function Records() {
    const say = useSay();
    const [local, setLocal] = useState<StoreSnapshot[] | null>(null);
    const [localError, setLocalError] = useState<string | null>(null);
    const [service, setService] = useState<Service>({ kind: 'loading' });
    const [open, setOpen] = useState<Record<string, boolean>>({});
    const toggle = (key: string) => setOpen(prev => ({ ...prev, [key]: !prev[key] }));

    const reload = useCallback(async () => {
        // The device's database can be blocked, by private browsing for one, and a
        // blank list would then read as "nothing is stored here".
        try {
            setLocal(await inspectStores(25));
            setLocalError(null);
        } catch (err) {
            setLocalError(err instanceof Error ? err.message : 'IndexedDB');
        }
        const result = await fetchStore(50);
        setService(result.ok ? { kind: 'ok', store: result.store } : { kind: 'error', reason: result.reason });
    }, []);

    useEffect(() => {
        void reload();
        const poll = setInterval(() => void reload(), POLL_MS);
        return () => clearInterval(poll);
    }, [reload]);

    const idsHere = useMemo(() => {
        const patients = local?.find(s => s.name === 'patients')?.rows ?? [];
        return new Set(patients.map(r => (r as { id?: string }).id).filter(Boolean) as string[]);
    }, [local]);
    const store = service.kind === 'ok' ? service.store : null;
    const inBoth = store ? store.patient_records.filter(r => idsHere.has(r.id)).length : 0;

    return (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-2">
            <Section main id="device" title={say('Records on this device', 'इस डिवाइस के रिकॉर्ड', 'या उपकरणावरील नोंदी')} aside="IndexedDB">
                {localError ? (
                    <Notice tone="danger" role="alert">
                        <strong className="font-semibold">{say('The database on this device cannot be read.', 'इस डिवाइस का डेटाबेस पढ़ा नहीं जा सका।', 'या उपकरणाचा डेटाबेस वाचता आला नाही.')}</strong> {localError}
                    </Notice>
                ) : !local ? (
                    <Empty>{say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</Empty>
                ) : (
                    <Stores
                        open={open}
                        onToggle={toggle}
                        stores={local.map(s => ({
                            key: `local:${s.name}`,
                            label: storeName(s.name, say),
                            name: s.name,
                            count: s.count,
                            rows: s.rows,
                            encrypted: s.rows.length === 0 ? null : s.sealed === s.rows.length,
                        }))}
                    />
                )}
            </Section>

            <div className="min-w-0 space-y-5">
                <Section main id="service" title={say('Records at the district service', 'जिला सेवा के रिकॉर्ड', 'जिल्हा सेवेतील नोंदी')} aside="SQLite">
                    {service.kind === 'loading' && <Empty>{say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</Empty>}
                    {service.kind === 'error' && <NotRead reason={service.reason} />}
                    {store && (
                        <>
                            <Stores
                                open={open}
                                onToggle={toggle}
                                stores={[
                                    {
                                        key: 'service:patients',
                                        label: say('Patient records', 'मरीज़ रिकॉर्ड', 'रुग्ण नोंदी'),
                                        name: 'patient_records',
                                        count: store.patient_records_total,
                                        rows: store.patient_records,
                                        noteFor: row => idsHere.has((row as { id: string }).id)
                                            ? say('also on this device', 'इस डिवाइस पर भी', 'या उपकरणावरही')
                                            : say('from another device', 'दूसरे डिवाइस से', 'दुसऱ्या उपकरणावरून'),
                                    },
                                    {
                                        key: 'service:referrals',
                                        label: say('Referrals', 'रेफरल', 'संदर्भ'),
                                        name: 'care_referrals',
                                        count: store.care_referrals_total,
                                        rows: store.care_referrals,
                                    },
                                ]}
                            />
                            <p className="mt-3 text-sm text-ink-2">{say(`Patients also on this device: ${inBoth}`, `इस डिवाइस पर भी मौजूद मरीज़: ${inBoth}`, `या उपकरणावरही असलेले रुग्ण: ${inBoth}`)}</p>
                        </>
                    )}
                </Section>

                <Section id="follow" title={say('Checking synchronisation', 'सिंक की जाँच', 'सिंकची तपासणी')} side>
                    <ol className="list-decimal space-y-1.5 pl-5 text-sm">
                        <li>{say('Turn off the network and register a patient. “Pending upload” increases on this device.', 'नेटवर्क बंद करके एक मरीज़ का पंजीकरण करें। इस डिवाइस पर “अपलोड लंबित” बढ़ेगा।', 'नेटवर्क बंद करून एका रुग्णाची नोंदणी करा. या उपकरणावर “अपलोड प्रलंबित” वाढेल.')}</li>
                        <li>{say('Turn on the network. The record appears at the district service within a few seconds.', 'नेटवर्क चालू करें। कुछ सेकंड में रिकॉर्ड जिला सेवा पर दिखेगा।', 'नेटवर्क सुरू करा. काही सेकंदांत नोंद जिल्हा सेवेत दिसेल.')}</li>
                        <li>{say('Open the record on both sides and compare. The service keeps it unchanged under “payload”.', 'दोनों ओर रिकॉर्ड खोलकर मिलाएँ। सेवा उसे “payload” में बिना बदले रखती है।', 'दोन्ही बाजूंना नोंद उघडून पडताळा. सेवा ती “payload” मध्ये न बदलता ठेवते.')}</li>
                    </ol>
                </Section>
            </div>
        </div>
    );
}

function NotRead({ reason }: { reason: Failure }) {
    const say = useSay();
    const why: Record<Failure, string> = {
        offline: say('This device is offline.', 'यह डिवाइस ऑफ़लाइन है।', 'हे उपकरण ऑफलाइन आहे.'),
        unreachable: say(`No response from ${reportingBaseUrl()}.`, `${reportingBaseUrl()} से कोई उत्तर नहीं।`, `${reportingBaseUrl()} कडून उत्तर नाही.`),
        timeout: say('No response in time.', 'समय पर उत्तर नहीं मिला।', 'वेळेत उत्तर मिळाले नाही.'),
        forbidden: say('Access not permitted for this role.', 'इस भूमिका को पहुँच की अनुमति नहीं।', 'या भूमिकेला प्रवेशाची परवानगी नाही.'),
        'no-session': say('Available after sign-in with a network connection.', 'नेटवर्क के साथ साइन इन करने पर उपलब्ध।', 'नेटवर्कसह साइन इन केल्यावर उपलब्ध.'),
        error: say('The service returned an error.', 'सेवा में त्रुटि है।', 'सेवेत त्रुटी आहे.'),
    };
    return (
        <Notice tone="attention" role="status">
            <p><strong className="font-semibold">{say('District service not available.', 'जिला सेवा उपलब्ध नहीं।', 'जिल्हा सेवा उपलब्ध नाही.')}</strong> {why[reason]}</p>
            <p className="mt-1">{say('Records on this device are not affected.', 'इस डिवाइस के रिकॉर्ड पर कोई असर नहीं।', 'या उपकरणावरील नोंदींवर परिणाम नाही.')}</p>
            {!PRODUCTION && reason === 'unreachable' && (
                <p className="mt-2">{say('To start it on this computer:', 'इस कंप्यूटर पर चालू करने के लिए:', 'या संगणकावर सुरू करण्यासाठी:')} <code className="text-sm">cd backend &amp;&amp; uvicorn app.main:app --port 8000</code></p>
            )}
        </Notice>
    );
}

interface Store {
    key: string;
    label: string;
    /** The store's name in the database. */
    name: string;
    count: number;
    rows: unknown[];
    /** Null where there is no row to tell by. Left out where it does not apply. */
    encrypted?: boolean | null;
    noteFor?: (row: unknown) => string;
}

/** Every store with its size, and its newest rows when opened. */
function Stores({ stores, open, onToggle }: { stores: Store[]; open: Record<string, boolean>; onToggle: (key: string) => void }) {
    const say = useSay();
    const locks = stores.some(s => s.encrypted !== undefined);
    return (
        <table className="table">
            <thead>
                <tr>
                    <th scope="col">{say('Record', 'रिकॉर्ड', 'नोंद')}</th>
                    {locks && <th scope="col" className="w-28">{say('Encrypted', 'एन्क्रिप्टेड', 'एन्क्रिप्टेड')}</th>}
                    <th scope="col" className="num w-20">{say('Rows', 'पंक्तियाँ', 'ओळी')}</th>
                </tr>
            </thead>
            {stores.map(s => (
                <tbody key={s.key}>
                    <tr className="sm:[&>*]:align-middle">
                        <th scope="row" className="!p-0">
                            <button type="button" onClick={() => onToggle(s.key)} aria-expanded={Boolean(open[s.key])} className="touch-target flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-wash">
                                <Icon name="chevron-down" className={`h-4 w-4 shrink-0 text-ink-2 ${open[s.key] ? '' : '-rotate-90'}`} />
                                <span className="min-w-0">
                                    <span className="font-semibold">{s.label}</span>{' '}
                                    <span className="block font-normal text-ink-2 [overflow-wrap:anywhere]">{s.name}</span>
                                </span>
                            </button>
                        </th>
                        {locks && <td>{s.encrypted == null ? '' : s.encrypted ? say('Yes', 'हाँ', 'होय') : say('No', 'नहीं', 'नाही')}</td>}
                        <td className="num font-semibold">{s.count}</td>
                    </tr>
                    {open[s.key] && (
                        <tr>
                            <td colSpan={locks ? 3 : 2}>
                                {s.count === 0 && <p className="text-ink-2">{say('No records.', 'कोई रिकॉर्ड नहीं।', 'नोंदी नाहीत.')}</p>}
                                {s.count > s.rows.length && <p className="mb-2 text-ink-2">{say(`Latest ${s.rows.length} of ${s.count}`, `${s.count} में नवीनतम ${s.rows.length}`, `${s.count} पैकी अलीकडील ${s.rows.length}`)}</p>}
                                {s.rows.map((row, i) => (
                                    <details key={rowKey(row, i)} className="border-t first:border-t-0">
                                        <summary className="cursor-pointer py-1.5">
                                            {rowTitle(row, i)}
                                            {s.noteFor && <span className="text-ink-2">, {s.noteFor(row)}</span>}
                                        </summary>
                                        {/* Laid out from zero width, so that a long line scrolls here and does not widen the table. */}
                                        <pre className="mb-3 max-h-96 w-0 min-w-full overflow-auto bg-wash p-3 text-xs leading-relaxed" tabIndex={0}>{JSON.stringify(row, null, 2)}</pre>
                                    </details>
                                ))}
                            </td>
                        </tr>
                    )}
                </tbody>
            ))}
            <tfoot>
                <tr>
                    <th scope="row">{say('Total', 'कुल', 'एकूण')}</th>
                    {locks && <td />}
                    <td className="num">{stores.reduce((sum, s) => sum + s.count, 0)}</td>
                </tr>
            </tfoot>
        </table>
    );
}

function rowKey(row: unknown, index: number): string {
    const id = (row as { id?: unknown })?.id;
    return typeof id === 'string' ? id : `row-${index}`;
}

/** A line to know a row by, from the few fields the stores have in common. */
function rowTitle(row: unknown, index: number): string {
    const r = (row ?? {}) as Record<string, unknown>;
    const text = (key: string) => (typeof r[key] === 'string' ? (r[key] as string) : null);
    const name = text('name') ?? text('patientName') ?? text('medicineName') ?? text('action');
    const id = text('id') ?? text('facilityId');
    return [name, id].filter(Boolean).join(', ') || `${index + 1}`;
}
