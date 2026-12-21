/**
 * Essential Medicine Inventory & Diagnostic Coordination — NalamMesh
 * Indian Public Health Standards (IPHS) Compliance
 * Full Trilingual Localization: English, Marathi (मराठी), and Hindi (हिन्दी) */

'use client';

import { useState, useEffect } from 'react';
import Sidebar from '@/components/shared/Sidebar';
import MobileMenu from '@/components/shared/MobileMenu';
import Icon from '@/components/gov/Icon';
import { useFacilityStore } from '@/stores/facilityStore';
import { useLanguageStore } from '@/stores/languageStore';
import { MedicineStockItem, DiagnosticOrder } from '@/types/facility';
import toast from 'react-hot-toast';
import { useSession } from '@/lib/auth/session';
import { scopeToFacility } from '@/lib/auth/permissions';
import { districtSuffix } from '@/lib/config/deployment';
import { requisitionCsv, requisitionLines, type StockMovementKind } from '@/lib/stock/movement';
import { saveTextFile } from '@/lib/native/files';

export default function MedicinePage() {
    const {
        medicines: allMedicines,
        diagnostics: allDiagnostics,
        loadAll,
        recordStockMovement,
        updateDiagnosticResult
    } = useFacilityStore();
    // Stock and lab results of the officer's own facility only.
    const session = useSession();
    const medicines = scopeToFacility(allMedicines, session, m => [m.facilityId]);
    const diagnostics = scopeToFacility(allDiagnostics, session, d => [d.facilityId]);

    const { language } = useLanguageStore();
    const isEn = language === 'en';
    const isHi = language === 'hi';

    const [filterCategory, setFilterCategory] = useState<string>('ALL');
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedDiag, setSelectedDiag] = useState<DiagnosticOrder | null>(null);
    const [labResultText, setLabResultText] = useState('');
    const [isAbnormal, setIsAbnormal] = useState(false);
    const [showRequisition, setShowRequisition] = useState(false);
    const [movementFor, setMovementFor] = useState<MedicineStockItem | null>(null);
    const [movementKind, setMovementKind] = useState<StockMovementKind>('RECEIVED');
    const [movementQty, setMovementQty] = useState('');
    const [movementBatch, setMovementBatch] = useState('');
    const [movementExpiry, setMovementExpiry] = useState('');
    const [movementError, setMovementError] = useState<string | null>(null);
    const [movementBusy, setMovementBusy] = useState(false);

    useEffect(() => {
        loadAll();
    }, [loadAll]);

    const filteredMeds = medicines.filter(m => {
        const matchesCat = filterCategory === 'ALL' || m.category.toLowerCase().includes(filterCategory.toLowerCase());
        const matchesSearch = searchQuery === '' || m.name.toLowerCase().includes(searchQuery.toLowerCase()) || m.facilityName.toLowerCase().includes(searchQuery.toLowerCase());
        return matchesCat && matchesSearch;
    });

    const outOfStockMeds = medicines.filter(m => m.status === 'OUT_OF_STOCK');
    const lowStockMeds = medicines.filter(m => m.status === 'LOW' || m.status === 'NEAR_EXPIRY');
    const reorder = requisitionLines(medicines);

    const openMovement = (med: MedicineStockItem) => {
        setMovementFor(med);
        setMovementKind('RECEIVED');
        setMovementQty('');
        setMovementBatch('');
        setMovementExpiry('');
        setMovementError(null);
    };

    const saveMovement = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!movementFor || movementBusy) return;
        setMovementBusy(true);
        const error = await recordStockMovement(movementFor.id, movementKind, Number(movementQty), {
            batchNumber: movementBatch,
            expiryDate: movementExpiry,
        });
        setMovementBusy(false);
        if (error) setMovementError(error);
        else setMovementFor(null);
    };

    const requisitionText = () => reorder
        .map(l => `${l.name} (${l.dosageForm}) — ${l.facilityName}: ${l.currentStock}/${l.minimumRequiredStock} ${l.unit}, need ${l.quantityToMinimum}`)
        .join('\n');

    const copyRequisition = async () => {
        try {
            await navigator.clipboard.writeText(requisitionText());
            toast.success(isEn ? 'Reorder list copied' : isHi ? 'पुनः मांग सूची कॉपी की गई' : 'पुनर्मागणी यादी कॉपी केली');
        } catch {
            toast.error(isEn ? 'This browser did not allow copying — use Download instead' : isHi ? 'ब्राउज़र ने कॉपी की अनुमति नहीं दी — डाउनलोड करें' : 'ब्राउझरने कॉपीची परवानगी दिली नाही — डाउनलोड वापरा');
        }
    };

    // A download in a browser; the share sheet in the Android and iOS apps.
    const downloadRequisition = async () => {
        const d = new Date();
        const name = `reorder-list-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.csv`;
        try {
            await saveTextFile(name, requisitionCsv(reorder), 'text/csv;charset=utf-8');
        } catch {
            toast.error(isEn ? 'The reorder list could not be saved — use Copy instead' : isHi ? 'पुनः मांग सूची सहेजी नहीं जा सकी — कॉपी करें' : 'पुनर्मागणी यादी जतन झाली नाही — कॉपी वापरा');
        }
    };

    const handleSaveLabResult = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedDiag || !labResultText.trim()) return;
        await updateDiagnosticResult(selectedDiag.id, labResultText, isAbnormal);
        setSelectedDiag(null);
        setLabResultText('');
    };

    const txt = {
        deptTag: isEn ? 'Indian Public Health Standards (IPHS) Drug & Diagnostic Portal' : isHi ? 'भारतीय सार्वजनिक स्वास्थ्य मानक (IPHS) दवा व निदान पोर्टल' : 'भारतीय सार्वजनिक आरोग्य मानक (IPHS) औषध व निदान पोर्टल',
        title: isEn ? 'Medicine Inventory & Diagnostic Coordination' : isHi ? 'आवश्यक दवा स्टॉक एवं निदान समन्वय' : 'अत्यावश्यक औषध साठा व निदान समन्वय',
        subTitle: isEn
            ? `Stock received and issued, reorder alerts, and cross-tier lab test tracking${districtSuffix(language)}`
            : isHi
            ? `दवा स्टॉक प्राप्ति व वितरण, पुनः मांग सूचना व बहु-स्तरीय परीक्षण ट्रैकिंग${districtSuffix(language)}`
            : `औषध साठा प्राप्ती व वितरण, पुनर्मागणी सूचना आणि सर्व स्तरीय लॅब चाचण्यांची स्थिती${districtSuffix(language)}`,
        emergencyReqBtn: isEn ? `Reorder List (${reorder.length})` : isHi ? `पुनः मांग सूची (${reorder.length})` : `पुनर्मागणी यादी (${reorder.length})`,
        criticalAlert: isEn
            ? `Critical Stock Alert: ${outOfStockMeds.length} items Out-of-Stock, ${lowStockMeds.length} items Low`
            : isHi
            ? `गंभीर स्टॉक चेतावनी: ${outOfStockMeds.length} दवाएं अनुपलब्ध, ${lowStockMeds.length} कम स्टॉक में`
            : `गंभीर साठा सूचना: ${outOfStockMeds.length} औषधे संपली आहेत, ${lowStockMeds.length} औषधे कमी साठ्यात आहेत`,
        alertSub: isEn
            ? `Reorder from the district drug store: ${outOfStockMeds.map(m => m.name).join(', ') || 'see the reorder list'}.`
            : isHi
            ? `जिला औषधि भंडार से पुनः मंगाएं: ${outOfStockMeds.map(m => m.name).join(', ') || 'पुनः मांग सूची देखें'}।`
            : `जिल्हा औषध भांडारातून पुन्हा मागवा: ${outOfStockMeds.map(m => m.name).join(', ') || 'पुनर्मागणी यादी पहा'}.`,
        autoRestockBtn: isEn ? 'View Reorder List' : isHi ? 'पुनः मांग सूची देखें' : 'पुनर्मागणी यादी पहा',
        tableTitle: isEn ? 'Essential Medicine Stock (IPHS)' : isHi ? 'आवश्यक दवा स्टॉक (IPHS सूची)' : 'अत्यावश्यक औषध साठा (IPHS मानके)',
        filterPlaceholder: isEn ? 'Filter drug...' : isHi ? 'दवा खोजें...' : 'औषध शोधा...',
        allCategories: isEn ? 'All Categories' : isHi ? 'सभी श्रेणियां' : 'सर्व प्रकार',
        thMed: isEn ? 'Medicine / Form' : isHi ? 'दवा व प्रकार' : 'औषध व प्रकार',
        thStock: isEn ? 'Stock Level' : isHi ? 'स्टॉक स्तर' : 'साठा पातळी',
        thStatus: isEn ? 'Status' : isHi ? 'स्थिति' : 'स्थिती',
        thFacility: isEn ? 'Facility' : isHi ? 'स्वास्थ्य केंद्र' : 'आरोग्य केंद्र',
        thAction: isEn ? 'Action' : isHi ? 'कार्रवाई' : 'क्रिया',
        restockAction: isEn ? 'Record stock' : isHi ? 'स्टॉक दर्ज करें' : 'साठा नोंदवा',
        labOrdersTitle: isEn ? 'Diagnostic Lab Orders' : isHi ? 'लैब परीक्षण ऑर्डर्स' : 'लॅब तपासणी ऑर्डर्स',
        resultsEntryTitle: isEn ? 'Enter Lab Result' : isHi ? 'लैब रिपोर्ट दर्ज करें' : 'लॅब अहवाल नोंदवा',
        sampleCollected: isEn ? 'Sample Collected' : isHi ? 'सैंपल संकलित' : 'नमुना गोळा केला',
        labProcessing: isEn ? 'Processing at Lab' : isHi ? 'लैब में प्रक्रियाधीन' : 'प्रयोगशाळेत तपासणी सुरू',
        completed: isEn ? 'Completed' : isHi ? 'पूर्ण' : 'पूर्ण झाले',
        saveResultBtn: isEn ? 'Save result' : isHi ? 'परिणाम सुरक्षित करें' : 'अहवाल जतन करा',
        cancelBtn: isEn ? 'Cancel' : isHi ? 'रद्द करें' : 'रद्द करा',
    };

    return (
        <div className="flex bg-bg-page min-h-screen font-sans text-txt-primary">
            <Sidebar />

            <main className="flex-1 p-4 md:p-6 overflow-y-auto min-w-0">
                <MobileMenu />

                <div className="max-w-7xl mx-auto space-y-6">

                    {/* Header */}
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                        <div>
                            <div className="flex items-center gap-2 mb-1">
                                <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-pulse" />
                                <span className="text-xs font-bold text-rose-700 uppercase tracking-wider">
                                    {txt.deptTag}
                                </span>
                            </div>
                            <h1 className="text-2xl md:text-3xl font-extrabold text-[#1F3A6E] tracking-tight">
                                {txt.title}
                            </h1>
                            <p className="text-xs text-txt-secondary mt-0.5">
                                {txt.subTitle}
                            </p>
                        </div>

                        <button
                            onClick={() => setShowRequisition(v => !v)}
                            aria-expanded={showRequisition}
                            className="gov-btn gov-btn-danger text-xs"
                        >
                            <Icon name="alert-siren" className="w-3.5 h-3.5" /> {txt.emergencyReqBtn}
                        </button>
                    </div>

                    {/* Critical Out of Stock Alert Banner */}
                    {(outOfStockMeds.length > 0 || lowStockMeds.length > 0) && (
                        <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl flex items-center justify-between text-xs text-amber-950 shadow-sm">
                            <div className="flex items-center gap-3">
                                <Icon name="warning" className="w-6 h-6 text-amber-700" />
                                <div>
                                    <strong className="block text-amber-900 text-sm font-extrabold">
                                        {txt.criticalAlert}
                                    </strong>
                                    <span className="text-amber-800">
                                        {txt.alertSub}
                                    </span>
                                </div>
                            </div>
                            <button
                                onClick={() => setShowRequisition(true)}
                                className="px-3 py-1.5 bg-amber-700 text-white font-bold rounded-lg hover:bg-amber-800 transition-all shrink-0 ml-4 cursor-pointer"
                            >
                                {txt.autoRestockBtn}
                            </button>
                        </div>
                    )}

                    {/* Reorder list: built from the stock lines below their minimum. It is
                        handed to the district drug store (or entered in its system) by
                        staff — this app does not send it anywhere, and says so. */}
                    {showRequisition && (
                        <section aria-label={txt.emergencyReqBtn} className="surface-card p-5 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h2 className="text-sm font-bold text-[#1F3A6E] uppercase tracking-wider">{txt.emergencyReqBtn}</h2>
                                <div className="flex gap-2">
                                    <button type="button" onClick={copyRequisition} disabled={reorder.length === 0} className="gov-btn gov-btn-secondary text-xs disabled:opacity-50">
                                        {isEn ? 'Copy list' : isHi ? 'सूची कॉपी करें' : 'यादी कॉपी करा'}
                                    </button>
                                    <button type="button" onClick={() => void downloadRequisition()} disabled={reorder.length === 0} className="gov-btn gov-btn-primary text-xs disabled:opacity-50">
                                        {isEn ? 'Download CSV' : isHi ? 'CSV डाउनलोड करें' : 'CSV डाउनलोड करा'}
                                    </button>
                                </div>
                            </div>
                            <p className="text-[11px] text-txt-secondary">
                                {isEn
                                    ? 'Lines that are empty or below their minimum, with the quantity that brings each back to the minimum. Submit it to the district drug store through its usual indent — this app does not send it.'
                                    : isHi
                                    ? 'खाली या न्यूनतम से कम स्टॉक वाली दवाएं, और न्यूनतम तक पहुँचने हेतु आवश्यक मात्रा। इसे जिला औषधि भंडार को सामान्य मांग-पत्र से भेजें — यह ऐप इसे नहीं भेजता।'
                                    : 'संपलेली किंवा किमान पातळीखालील औषधे आणि किमान पातळी गाठण्यासाठी लागणारे प्रमाण. ही यादी जिल्हा औषध भांडाराकडे नेहमीच्या मागणीपत्राने पाठवा — हे ॲप ती पाठवत नाही.'}
                            </p>
                            {reorder.length === 0 ? (
                                <p className="text-xs text-txt-muted">{isEn ? 'Every line is at or above its minimum.' : isHi ? 'सभी दवाएं न्यूनतम स्तर पर या उससे ऊपर हैं।' : 'सर्व औषधे किमान पातळीवर किंवा त्याहून अधिक आहेत.'}</p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-xs">
                                        <thead>
                                            <tr className="border-b border-border-subtle text-left text-txt-muted uppercase font-bold">
                                                <th className="pb-2">{txt.thMed}</th>
                                                <th className="pb-2">{txt.thFacility}</th>
                                                <th className="pb-2 text-right">{isEn ? 'In stock / min' : isHi ? 'स्टॉक / न्यूनतम' : 'साठा / किमान'}</th>
                                                <th className="pb-2 text-right">{isEn ? 'Needed' : isHi ? 'आवश्यक' : 'आवश्यक'}</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-border-subtle">
                                            {reorder.map(l => (
                                                <tr key={`${l.facilityName}-${l.name}`}>
                                                    <td className="py-2 font-bold text-[#1F3A6E]">{l.name} <span className="font-normal text-txt-muted">({l.dosageForm})</span></td>
                                                    <td className="py-2 text-txt-secondary">{l.facilityName}</td>
                                                    <td className="py-2 text-right font-mono">{l.currentStock} / {l.minimumRequiredStock} {l.unit}</td>
                                                    <td className="py-2 text-right font-mono font-bold">{l.quantityToMinimum} {l.unit}</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>
                    )}

                    {/* 3-Column Layout */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                        {/* Column 1 (7 cols): Medicine Stock Table */}
                        <div className="lg:col-span-7 surface-card p-5 space-y-4">
                            <div className="flex justify-between items-center flex-wrap gap-2">
                                <h2 className="text-sm font-bold text-[#1F3A6E] uppercase tracking-wider">
                                    {txt.tableTitle}
                                </h2>

                                <div className="flex items-center gap-2">
                                    <input
                                        type="text"
                                        aria-label={txt.filterPlaceholder}
                                        placeholder={txt.filterPlaceholder}
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="px-3 py-1 bg-gray-50 border rounded-lg text-xs outline-none w-32"
                                    />
                                    <select
                                        aria-label={txt.allCategories}
                                        value={filterCategory}
                                        onChange={(e) => setFilterCategory(e.target.value)}
                                        className="p-1 bg-gray-50 border rounded-lg text-xs font-semibold"
                                    >
                                        <option value="ALL">{txt.allCategories}</option>
                                        <option value="Analgesic">{isEn ? 'Analgesic' : isHi ? 'दर्द निवारक' : 'वेदना शामक'}</option>
                                        <option value="Antibiotic">{isEn ? 'Antibiotic' : isHi ? 'एंटीबायोटिक' : 'प्रतिजैविके'}</option>
                                        <option value="Maternal">{isEn ? 'Maternal / ANC' : isHi ? 'मातृ स्वास्थ्य' : 'मातृ आरोग्य'}</option>
                                        <option value="Anti-diabetic">{isEn ? 'Anti-diabetic' : isHi ? 'मधुमेह' : 'मधुमेह'}</option>
                                        <option value="Emergency">{isEn ? 'Emergency' : isHi ? 'आपातकालीन' : 'आपत्कालीन'}</option>
                                    </select>
                                </div>
                            </div>

                            <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead>
                                        <tr className="border-b border-border-subtle text-left text-txt-muted uppercase font-bold">
                                            <th className="pb-2">{txt.thMed}</th>
                                            <th className="pb-2">{txt.thStock}</th>
                                            <th className="pb-2">{txt.thStatus}</th>
                                            <th className="pb-2">{txt.thFacility}</th>
                                            <th className="pb-2 text-right">{txt.thAction}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border-subtle">
                                        {filteredMeds.map((med) => (
                                            <tr key={med.id} className="hover:bg-teal-50/30 transition-colors">
                                                <td className="py-2.5">
                                                    <div className="font-bold text-[#1F3A6E]">{med.name}</div>
                                                    <span className="text-[10px] text-txt-muted">{med.category} • {med.dosageForm}</span>
                                                </td>
                                                <td className="py-2.5 font-mono font-bold">
                                                    <span className={med.currentStock === 0 ? 'text-status-red' : med.currentStock < med.minimumRequiredStock ? 'text-amber-700' : 'text-[#1F3A6E]'}>
                                                        {med.currentStock} {med.unit}
                                                    </span>
                                                    <span className="text-[9px] text-txt-muted block">Min: {med.minimumRequiredStock}{med.expiryDate ? ` · Exp: ${med.expiryDate}` : ''}</span>
                                                </td>
                                                <td className="py-2.5">
                                                    <span className={`px-2 py-0.5 rounded text-[9px] font-extrabold ${
                                                        med.status === 'OUT_OF_STOCK' ? 'bg-red-100 text-red-700' :
                                                        med.status === 'LOW' ? 'bg-yellow-100 text-yellow-800' :
                                                        med.status === 'NEAR_EXPIRY' ? 'bg-orange-100 text-orange-800' :
                                                        'bg-green-100 text-green-800'
                                                    }`}>
                                                        {med.status === 'OUT_OF_STOCK' ? (isEn ? 'OUT OF STOCK' : isHi ? 'अनुपलब्ध' : 'साठा संपला') :
                                                         med.status === 'LOW' ? (isEn ? 'LOW STOCK' : isHi ? 'कम स्टॉक' : 'कमी साठा') :
                                                         med.status === 'NEAR_EXPIRY' ? (isEn ? 'NEAR EXPIRY' : isHi ? 'निकट समाप्ति' : 'मुदत संपत आलेले') :
                                                         (isEn ? 'IN STOCK' : isHi ? 'उपलब्ध' : 'उपलब्ध')}
                                                    </span>
                                                </td>
                                                <td className="py-2.5 text-[10px] text-txt-secondary truncate max-w-[110px]">
                                                    {med.facilityName}
                                                </td>
                                                <td className="py-2.5 text-right">
                                                    <button
                                                        onClick={() => openMovement(med)}
                                                        className="px-2 py-1 bg-teal-50 text-teal-700 hover:bg-teal-100 font-bold rounded text-[10px] cursor-pointer"
                                                    >
                                                        {txt.restockAction}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Column 2 (5 cols): Diagnostic Lab Orders */}
                        <div className="lg:col-span-5 surface-card p-5 space-y-4">
                            <h2 className="text-sm font-bold text-[#1F3A6E] uppercase tracking-wider">
                                {txt.labOrdersTitle}
                            </h2>

                            <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
                                {diagnostics.map((diag) => (
                                    <div
                                        key={diag.id}
                                        className="p-3 bg-white border border-gray-200 rounded-xl transition-all space-y-2"
                                    >
                                        <div className="flex justify-between items-start">
                                            <div>
                                                <strong className="text-xs font-bold text-[#1F3A6E] block">{diag.testName}</strong>
                                                <span className="text-[10px] text-txt-muted">
                                                    {diag.patientName} • {diag.facilityName}
                                                </span>
                                            </div>
                                            <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full ${
                                                diag.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-800' :
                                                diag.status === 'IN_PROGRESS' ? 'bg-blue-100 text-blue-800' :
                                                'bg-amber-100 text-amber-800'
                                            }`}>
                                                {diag.status === 'COMPLETED' ? txt.completed :
                                                 diag.status === 'IN_PROGRESS' ? txt.labProcessing : txt.sampleCollected}
                                            </span>
                                        </div>

                                        {diag.resultSummary ? (
                                            <div className="p-2 bg-slate-50 border rounded text-[11px]">
                                                <span className="font-bold text-slate-700">{isEn ? 'Result:' : isHi ? 'परिणाम:' : 'अहवाल:'}</span>{' '}
                                                <span className={diag.isAbnormal ? 'text-red-700 font-bold' : 'text-slate-800'}>{diag.resultSummary}</span>
                                            </div>
                                        ) : (
                                            <button
                                                onClick={() => setSelectedDiag(diag)}
                                                className="w-full py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold rounded text-xs transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5"
                                            >
                                                <Icon name="edit" className="w-3 h-3" /> {txt.resultsEntryTitle}
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>

                    </div>

                    {/* Stock movement: a counted receipt or issue — the only way a balance changes. */}
                    {movementFor && (
                        <div className="fixed inset-0 z-50 flex items-center justify-center p-safe-4 bg-black/60">
                            <form onSubmit={saveMovement} role="dialog" aria-modal="true" aria-labelledby="movement-title" className="bg-white rounded p-6 max-w-md w-full shadow-xl space-y-4">
                                <h3 id="movement-title" className="text-base font-black text-[#1F3A6E]">
                                    {txt.restockAction}: {movementFor.name}
                                </h3>
                                <p className="text-xs text-slate-600">
                                    {movementFor.facilityName} · {isEn ? 'in stock' : isHi ? 'स्टॉक में' : 'साठ्यात'}: <strong>{movementFor.currentStock} {movementFor.unit}</strong>
                                </p>
                                <div className="flex gap-2" role="radiogroup" aria-label={isEn ? 'Movement' : isHi ? 'प्रकार' : 'प्रकार'}>
                                    {(['RECEIVED', 'ISSUED'] as const).map(kind => (
                                        <button
                                            key={kind}
                                            type="button"
                                            role="radio"
                                            aria-checked={movementKind === kind}
                                            onClick={() => setMovementKind(kind)}
                                            className={`flex-1 py-2 rounded text-xs font-bold border ${movementKind === kind ? 'bg-[#1F3A6E] text-white border-[#1F3A6E]' : 'bg-white text-[#1F3A6E] border-slate-300'}`}
                                        >
                                            {kind === 'RECEIVED'
                                                ? (isEn ? 'Received' : isHi ? 'प्राप्त' : 'प्राप्त')
                                                : (isEn ? 'Issued / dispensed' : isHi ? 'वितरित' : 'वितरित')}
                                        </button>
                                    ))}
                                </div>
                                <label className="block text-xs font-bold text-slate-700">
                                    {isEn ? `Quantity (${movementFor.unit})` : isHi ? `मात्रा (${movementFor.unit})` : `प्रमाण (${movementFor.unit})`}
                                    <input
                                        type="number"
                                        inputMode="numeric"
                                        min={1}
                                        step={1}
                                        required
                                        value={movementQty}
                                        onChange={e => setMovementQty(e.target.value)}
                                        className="mt-1 w-full p-2.5 border border-slate-300 rounded text-sm font-mono outline-none focus:ring-2 focus:ring-[#1F3A6E]"
                                    />
                                </label>
                                {movementKind === 'RECEIVED' && (
                                    <div className="grid grid-cols-2 gap-2">
                                        <label className="block text-xs font-bold text-slate-700">
                                            {isEn ? 'Batch (if new)' : isHi ? 'बैच (यदि नया)' : 'बॅच (नवीन असल्यास)'}
                                            <input value={movementBatch} onChange={e => setMovementBatch(e.target.value)} maxLength={40}
                                                className="mt-1 w-full p-2 border border-slate-300 rounded text-xs outline-none focus:ring-2 focus:ring-[#1F3A6E]" />
                                        </label>
                                        <label className="block text-xs font-bold text-slate-700">
                                            {isEn ? 'Expiry (if new)' : isHi ? 'समाप्ति (यदि नई)' : 'मुदत (नवीन असल्यास)'}
                                            <input type="date" value={movementExpiry} onChange={e => setMovementExpiry(e.target.value)}
                                                className="mt-1 w-full p-2 border border-slate-300 rounded text-xs outline-none focus:ring-2 focus:ring-[#1F3A6E]" />
                                        </label>
                                    </div>
                                )}
                                {movementError && <p role="alert" className="text-xs font-semibold text-red-700">{movementError}</p>}
                                <div className="flex gap-2 pt-2">
                                    <button type="button" onClick={() => setMovementFor(null)} className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer">
                                        {txt.cancelBtn}
                                    </button>
                                    <button type="submit" disabled={movementBusy} className="flex-1 py-2 bg-[#1F3A6E] hover:bg-emerald-800 text-white font-bold rounded-xl text-xs cursor-pointer disabled:opacity-50">
                                        {isEn ? 'Save' : isHi ? 'सुरक्षित करें' : 'जतन करा'}
                                    </button>
                                </div>
                            </form>
                        </div>
                    )}

                    {/* Result Entry Modal */}
                    {selectedDiag && (
                        <div className="fixed inset-0 z-50 flex items-center justify-center p-safe-4 bg-black/60">
                            <div className="bg-white rounded p-6 max-w-md w-full shadow-xl space-y-4">
                                <h3 className="text-base font-black text-[#1F3A6E]">
                                    {txt.resultsEntryTitle}: {selectedDiag.testName}
                                </h3>
                                <p className="text-xs text-slate-600">
                                    {selectedDiag.patientName} • {selectedDiag.facilityName}
                                </p>

                                <form onSubmit={handleSaveLabResult} className="space-y-3">
                                    <div>
                                        <label className="block text-xs font-bold text-slate-700 mb-1">
                                            {isEn ? 'Clinical Findings / Values' : isHi ? 'परीक्षण परिणाम / निष्कर्ष' : 'लॅब अहवाल मूल्य व निष्कर्ष'}
                                        </label>
                                        <textarea
                                            required
                                            rows={3}
                                            value={labResultText}
                                            onChange={(e) => setLabResultText(e.target.value)}
                                            placeholder={isEn ? 'e.g. Hb 8.4 g/dL (Moderate Anemia)' : isHi ? 'उदा. Hb ८.४ g/dL (एनीमिया)' : 'उदा. हिमोग्लोबिन ८.४ g/dL (अ‍ॅनिमिया)'}
                                            className="w-full p-2.5 border border-slate-300 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500"
                                        />
                                    </div>

                                    <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                                        <input
                                            type="checkbox"
                                            checked={isAbnormal}
                                            onChange={(e) => setIsAbnormal(e.target.checked)}
                                            className="rounded text-red-600 focus:ring-red-500"
                                        />
                                        <span>{isEn ? 'Mark as Abnormal / Alert Doctor' : isHi ? 'असामान्य (Abnormal) चिह्नित करें' : 'असामान्य (Abnormal) चिन्हांकित करा'}</span>
                                    </label>

                                    <div className="flex gap-2 pt-2">
                                        <button
                                            type="button"
                                            onClick={() => setSelectedDiag(null)}
                                            className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs cursor-pointer"
                                        >
                                            {txt.cancelBtn}
                                        </button>
                                        <button
                                            type="submit"
                                            className="flex-1 py-2 bg-[#1F3A6E] hover:bg-emerald-800 text-white font-bold rounded-xl text-xs cursor-pointer"
                                        >
                                            {txt.saveResultBtn}
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    )}

                </div>
            </main>
        </div>
    );
}
