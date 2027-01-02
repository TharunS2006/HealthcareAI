/**
 * Lab tests: ordered, sample taken, at the lab, result. A result then shows in
 * the patient's record. An order is written to the device before the screen
 * says so. The list of which centre does which test is for reference.
 */

'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { v4 as uuidv4 } from 'uuid';
import { Tabs } from '@/components/ui/Choice';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import { Empty, Page, PageHead, Section } from '@/components/ui/Page';
import { can, scopeToFacility } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { shortName } from '@/lib/data/levels';
import { facilitiesInUse, facilityById, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { LAB_TESTS, nearestLab, testName } from '@/lib/lab/tests';
import { centreLabel } from '@/lib/utils/facilityName';
import { onePress } from '@/lib/utils/onePress';
import { timeAgo } from '@/lib/utils/time';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import type { DiagnosticOrder } from '@/types/facility';

type View = 'OPEN' | 'DONE' | 'ALL';

const isOpen = (d: DiagnosticOrder) => d.status !== 'COMPLETED' && d.status !== 'CANCELLED';
const press = onePress();

export default function DiagnosticsPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const { diagnostics: all, loadAll, setDiagnosticStatus } = useFacilityStore();
    const loadPatients = usePatientStore(s => s.loadPatients);

    const [view, setView] = useState<View>('OPEN');
    const [query, setQuery] = useState('');
    const [ordering, setOrdering] = useState(false);
    const [entering, setEntering] = useState<DiagnosticOrder | null>(null);

    useEffect(() => {
        void loadAll();
        void loadPatients();
    }, [loadAll, loadPatients]);

    // Orders at this officer's own lab, and orders they sent to another one
    // (an order records the lab and who ordered, so theirs are found by name).
    const orders = [
        ...scopeToFacility(all, session, d => [d.facilityId]),
        ...all.filter(d => session && d.facilityId !== session.facilityId && d.orderedBy.startsWith(session.name)),
    ].sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || new Date(b.orderedAt).getTime() - new Date(a.orderedAt).getTime());
    const text = query.trim().toLowerCase();
    const shown = orders.filter(d => (view === 'ALL' || (view === 'OPEN') === isOpen(d))
        && (!text || d.patientName.toLowerCase().includes(text) || testName(d.testName, language).toLowerCase().includes(text)));
    const here = facilityById(session?.facilityId, useFacilities());
    const seesRecords = session !== null && can(session.role, 'patient:view');

    const advance = async (order: DiagnosticOrder) => {
        try {
            await setDiagnosticStatus(order.id, order.status === 'ORDERED' ? 'SAMPLE_COLLECTED' : 'IN_PROGRESS');
        } catch (error) {
            console.error('Failed to update the lab order:', error);
            toast.error(say('The change could not be saved on this device', 'बदलाव इस डिवाइस पर सहेजा नहीं जा सका', 'बदल या उपकरणावर जतन झाला नाही'));
        }
    };

    const stateWord = (status: DiagnosticOrder['status']) => ({
        ORDERED: say('Sample pending', 'सैंपल लंबित', 'नमुना प्रलंबित'),
        SAMPLE_COLLECTED: say('Sample collected', 'सैंपल लिया गया', 'नमुना घेतला'),
        IN_PROGRESS: say('Received in laboratory', 'प्रयोगशाला में प्राप्त', 'प्रयोगशाळेत प्राप्त'),
        COMPLETED: say('Completed', 'पूर्ण', 'पूर्ण'),
        CANCELLED: say('Cancelled', 'रद्द', 'रद्द'),
    })[status];

    return (
        <Page>
            <PageHead title={say('Laboratory', 'प्रयोगशाला', 'प्रयोगशाळा')} note={here && shortName(here, language)}>
                <button type="button" onClick={() => setOrdering(true)} className="btn btn-primary">{say('New test request', 'नया जाँच अनुरोध', 'नवीन तपासणी विनंती')}</button>
            </PageHead>

            <Tabs<View>
                label={say('Show', 'दिखाएँ', 'दाखवा')}
                value={view}
                onChange={setView}
                options={[
                    { value: 'OPEN', label: say('Results pending', 'परिणाम लंबित', 'निकाल प्रलंबित'), count: orders.filter(isOpen).length },
                    { value: 'DONE', label: say('Completed', 'पूर्ण', 'पूर्ण'), count: orders.filter(d => !isOpen(d)).length },
                    { value: 'ALL', label: say('All', 'सभी', 'सर्व'), count: orders.length },
                ]}
            />
            <div className="filters joined one-line mb-5">
                <label htmlFor="lab-search" className="label">{say('Patient or test', 'मरीज़ या जाँच', 'रुग्ण किंवा तपासणी')}</label>
                <input id="lab-search" type="search" value={query} onChange={e => setQuery(e.target.value)} className="input" />
            </div>

            <Section main id="lab-register" title={say('Test register', 'जाँच रजिस्टर', 'तपासणी नोंदवही')} aside={text && say(`Total: ${shown.length}`, `कुल: ${shown.length}`, `एकूण: ${shown.length}`)}>
                {shown.length === 0 ? (
                    <Empty>
                        {text
                            ? say('No matching record.', 'कोई मेल खाता रिकॉर्ड नहीं।', 'जुळणारी नोंद नाही.')
                            : view === 'OPEN'
                              ? say('No results pending.', 'कोई परिणाम लंबित नहीं।', 'निकाल प्रलंबित नाही.')
                              : say('No completed tests.', 'कोई पूर्ण जाँच नहीं।', 'पूर्ण झालेली तपासणी नाही.')}
                    </Empty>
                ) : (
                    <table className="table table-stack">
                        <thead>
                            <tr>
                                <th scope="col" className="w-56">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                <th scope="col">{say('Test and result', 'जाँच और परिणाम', 'तपासणी आणि निकाल')}</th>
                                <th scope="col" className="w-48">{say('Requested by', 'अनुरोधकर्ता', 'विनंती करणारे')}</th>
                                {shown.some(isOpen) && <th scope="col" className="w-52">{say('Action', 'कार्रवाई', 'कृती')}</th>}
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map(order => (
                                <tr key={order.id}>
                                    <th scope="row">
                                        {seesRecords ? <Link href={`/record?id=${encodeURIComponent(order.patientId)}`} className="link text-base">{order.patientName}</Link> : <span className="text-base">{order.patientName}</span>}
                                        <span className="font-normal text-ink-2">, {order.patientAge}</span>
                                    </th>
                                    <td className="max-sm:mt-1">
                                        <p className="font-semibold">{testName(order.testName, language)}</p>
                                        {order.resultSummary ? (
                                            <>
                                                <p className={order.isAbnormal ? 'font-semibold text-red' : ''}>
                                                    {order.resultSummary}
                                                    {order.isAbnormal && <span className="tag tag-red ml-2">{say('Abnormal', 'असामान्य', 'असामान्य')}</span>}
                                                </p>
                                                {order.normalRange && <p className="text-ink-2">{say('Normal range:', 'सामान्य सीमा:', 'सामान्य मर्यादा:')} {order.normalRange}</p>}
                                            </>
                                        ) : <p>{stateWord(order.status)}</p>}
                                        {order.labNotes && <p className="text-ink-2">{order.labNotes}</p>}
                                    </td>
                                    <td className="max-sm:mt-1 max-sm:text-ink-2">
                                        {order.orderedBy}
                                        <span className="block text-ink-2">{timeAgo(order.orderedAt, Date.now(), language)}</span>
                                        {order.facilityId !== session?.facilityId && <span className="block text-ink-2">{centreLabel(order.facilityId, order.facilityName, language)}</span>}
                                    </td>
                                    {shown.some(isOpen) && (
                                        <td className={isOpen(order) ? 'max-sm:mt-2' : 'max-sm:hidden'}>
                                            {isOpen(order) && (
                                                <div className="flex flex-wrap items-start gap-2">
                                                    {!order.resultSummary && order.status !== 'IN_PROGRESS' && (
                                                        <button type="button" onClick={() => press(() => advance(order))} className="btn btn-sm">
                                                            {order.status === 'ORDERED' ? say('Sample collected', 'सैंपल लिया गया', 'नमुना घेतला') : say('Received in laboratory', 'प्रयोगशाला में प्राप्त', 'प्रयोगशाळेत प्राप्त')}
                                                        </button>
                                                    )}
                                                    <button type="button" onClick={() => setEntering(order)} className="btn btn-sm">{order.resultSummary ? say('Verify result', 'परिणाम सत्यापित करें', 'निकाल सत्यापित करा') : say('Enter result', 'परिणाम दर्ज करें', 'निकाल नोंदवा')}</button>
                                                </div>
                                            )}
                                        </td>
                                    )}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </Section>

            <Section
                title={say('Availability of tests', 'जाँच की उपलब्धता', 'तपासण्यांची उपलब्धता')}
                aside={say('Confirm by phone before sending a patient', 'मरीज़ भेजने से पहले फ़ोन पर पुष्टि करें', 'रुग्ण पाठवण्यापूर्वी फोनवर खात्री करा')}
                className="mt-5"
            >
                <table className="table">
                    <thead>
                        <tr>
                            <th scope="col">{say('Test', 'जाँच', 'तपासणी')}</th>
                            <th scope="col" className="max-sm:w-[58%]">{here ? say('Nearest facility', 'निकटतम केंद्र', 'सर्वात जवळची संस्था') : say('Facility', 'केंद्र', 'संस्था')}</th>
                            <th scope="col" className="max-sm:hidden">{say('Reporting time', 'रिपोर्ट का समय', 'अहवालाचा कालावधी')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {LAB_TESTS.map(test => {
                            const lab = nearestLab(test, here);
                            const sampleHere = here && test.sampleAt?.includes(here.type);
                            return (
                                <tr key={test.code}>
                                    <th scope="row">{test.name[language]}</th>
                                    <td>
                                        {lab.here && here
                                            ? shortName(here, language)
                                            : lab.facility && `${shortName(lab.facility, language)}${here ? `, ${Math.round(lab.km)} ${say('km', 'किमी', 'किमी')}` : ''}`}
                                        {sampleHere && <span className="block text-ink-2">{say('Sample collected at this facility', 'सैंपल इसी केंद्र पर लिया जाता है', 'नमुना याच संस्थेत घेतला जातो')}</span>}
                                        <span className="block text-ink-2 sm:hidden">{say('Reporting time', 'रिपोर्ट का समय', 'अहवालाचा कालावधी')}: {test.takes[language]}</span>
                                    </td>
                                    <td className="whitespace-nowrap max-sm:hidden">{test.takes[language]}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </Section>

            {ordering && <OrderDialog onClose={() => setOrdering(false)} />}
            {entering && <ResultDialog order={entering} onClose={() => setEntering(null)} />}
        </Page>
    );
}

function OrderDialog({ onClose }: { onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const patients = usePatientStore(s => s.patients);
    const addDiagnosticOrder = useFacilityStore(s => s.addDiagnosticOrder);
    const facilities = useFacilities();
    const here = facilityById(session?.facilityId, facilities);
    const [patientId, setPatientId] = useState('');
    const [code, setCode] = useState(LAB_TESTS[0].code);
    const [labId, setLabId] = useState(() => nearestLab(LAB_TESTS[0], here, facilities).facility?.id ?? facilities[0]?.id ?? '');
    const [notes, setNotes] = useState('');
    const [error, setError] = useState<string | null>(null);
    const test = LAB_TESTS.find(t => t.code === code) ?? LAB_TESTS[0];

    const save = async (event: FormEvent) => {
        event.preventDefault();
        // An order is for the patient the worker chose, never whoever is first on the device.
        const patient = patients.find(p => p.id === patientId);
        const lab = facilityById(labId, facilities);
        if (!patient || !lab) {
            setError(say('Select the patient', 'मरीज़ चुनें', 'रुग्ण निवडा'));
            return;
        }
        try {
            await addDiagnosticOrder({
                id: `diag-${uuidv4()}`,
                patientId: patient.id,
                patientName: patient.name,
                patientAge: patient.age,
                facilityId: lab.id,
                facilityName: lab.name,
                testName: test.name.en,
                category: test.category,
                orderedBy: session?.name ?? 'Unattributed',
                orderedAt: new Date().toISOString(),
                status: 'ORDERED',
                isAbnormal: false,
                ...(notes.trim() ? { labNotes: notes.trim() } : {}),
            });
        } catch (failure) {
            console.error('Failed to save the lab order:', failure);
            toast.error(say('The request could not be saved on this device.', 'अनुरोध इस डिवाइस पर सहेजा नहीं जा सका।', 'विनंती या उपकरणावर जतन झाली नाही.'));
            return;
        }
        toast.success(say(`Test request saved: ${patient.name}`, `जाँच अनुरोध सहेजा गया: ${patient.name}`, `तपासणी विनंती जतन झाली: ${patient.name}`));
        onClose();
    };

    return (
        <Dialog
            title={say('New test request', 'नया जाँच अनुरोध', 'नवीन तपासणी विनंती')}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="submit" form="lab-order" className="btn btn-primary">{say('Save request', 'अनुरोध सहेजें', 'विनंती जतन करा')}</button>
            </>}
        >
            <form id="lab-order" onSubmit={save} className="space-y-4">
                <Field label={say('Patient', 'मरीज़', 'रुग्ण')} htmlFor="lab-patient" error={error}>
                    <select id="lab-patient" required value={patientId} onChange={e => { setPatientId(e.target.value); setError(null); }} className="input">
                        <option value="">{say('Select patient', 'मरीज़ चुनें', 'रुग्ण निवडा')}</option>
                        {patients.map(p => <option key={p.id} value={p.id}>{p.name}, {p.age}, {p.village}</option>)}
                    </select>
                </Field>
                <Field label={say('Test', 'जाँच', 'तपासणी')} hint={say(`Reporting time: ${test.takes.en.toLowerCase()}`, `रिपोर्ट का समय: ${test.takes.hi}`, `अहवालाचा कालावधी: ${test.takes.mr}`)} htmlFor="lab-test">
                    <select
                        id="lab-test"
                        value={code}
                        onChange={e => {
                            setCode(e.target.value);
                            const chosen = LAB_TESTS.find(t => t.code === e.target.value);
                            const lab = chosen && nearestLab(chosen, here, facilities).facility;
                            if (lab) setLabId(lab.id);
                        }}
                        className="input"
                    >
                        {LAB_TESTS.map(t => <option key={t.code} value={t.code}>{t.name[language]}</option>)}
                    </select>
                </Field>
                <Field label={say('Laboratory', 'प्रयोगशाला', 'प्रयोगशाळा')} htmlFor="lab-place">
                    <select id="lab-place" value={labId} onChange={e => setLabId(e.target.value)} className="input">
                        {facilitiesInUse(facilities).filter(f => test.doneAt.includes(f.type) || test.sampleAt?.includes(f.type)).map(f => <option key={f.id} value={f.id}>{shortName(f, language)}</option>)}
                    </select>
                </Field>
                <Field label={say('Remarks', 'टिप्पणी', 'शेरा')} optional={say('optional', 'वैकल्पिक', 'ऐच्छिक')} htmlFor="lab-notes">
                    <textarea id="lab-notes" rows={2} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} className="input" />
                </Field>
            </form>
        </Dialog>
    );
}

function ResultDialog({ order, onClose }: { order: DiagnosticOrder; onClose: () => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const updateDiagnosticResult = useFacilityStore(s => s.updateDiagnosticResult);
    const [result, setResult] = useState(order.resultSummary ?? '');
    const [abnormal, setAbnormal] = useState(order.isAbnormal ?? false);

    const save = async (event: FormEvent) => {
        event.preventDefault();
        try {
            await updateDiagnosticResult(order.id, result.trim(), abnormal);
            onClose();
        } catch (error) {
            console.error('Failed to save the lab result:', error);
            toast.error(say('The result could not be saved on this device. Try again.', 'परिणाम इस डिवाइस पर सहेजा नहीं जा सका। फिर प्रयास करें।', 'निकाल या उपकरणावर जतन झाला नाही. पुन्हा प्रयत्न करा.'));
        }
    };

    return (
        <Dialog
            title={testName(order.testName, language)}
            note={`${order.patientName}, ${order.patientAge}`}
            onClose={onClose}
            footer={<>
                <button type="button" onClick={onClose} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                <button type="submit" form="lab-result" className="btn btn-primary">{say('Save result', 'परिणाम सहेजें', 'निकाल जतन करा')}</button>
            </>}
        >
            <form id="lab-result" onSubmit={save} className="space-y-4">
                <Field label={say('Result (with units)', 'परिणाम (इकाई सहित)', 'निकाल (एककासह)')} hint={order.normalRange && `${say('Normal range:', 'सामान्य सीमा:', 'सामान्य मर्यादा:')} ${order.normalRange}`} htmlFor="lab-result-text">
                    <textarea id="lab-result-text" required rows={3} value={result} onChange={e => setResult(e.target.value)} className="input" />
                </Field>
                <label className="flex items-start gap-3">
                    <input type="checkbox" checked={abnormal} onChange={e => setAbnormal(e.target.checked)} className="mt-1 h-[1.125rem] w-[1.125rem]" />
                    <span>{say('Abnormal: inform the Medical Officer', 'असामान्य: चिकित्सा अधिकारी को सूचित करें', 'असामान्य: वैद्यकीय अधिकाऱ्यांना कळवा')}</span>
                </label>
            </form>
        </Dialog>
    );
}
