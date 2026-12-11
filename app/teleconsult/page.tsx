/**
 * Assisted Teleconsultation Suite — NalamMesh (e-Sanjeevani-style)
 * Structured assisted-consult workspace: shared vitals, clinical notes stream, and
 * specialist orders. The video panel is a SIMULATED PREVIEW — there is no WebRTC/getUserMedia
 * capture or live signalling here, and the UI is worded so it does not imply a live A/V call.
 * Connecting Frontline Health Workers (ASHA/CHO) with District Specialists */

'use client';

import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import Sidebar from '@/components/shared/Sidebar';
import MobileMenu from '@/components/shared/MobileMenu';
import Icon from '@/components/gov/Icon';
import { SEED_TELECONSULT } from '@/lib/data/facilities';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import { useSession } from '@/lib/auth/session';
import { can } from '@/lib/auth/permissions';
import { TeleconsultSession } from '@/types/facility';
import toast from 'react-hot-toast';
import Link from 'next/link';
import { PRODUCTION } from '@/lib/config/mode';
import { useStaffText } from '@/components/shared/useStaffText';

/**
 * A production build has no demonstration consult to show, and this screen's
 * record is built around one — a fixed patient, example specialist orders and
 * a referral for that patient. Until the consult record is built for real
 * patients, a production build says so and sends the worker to the tools that
 * are real: eSanjeevani for the call, Referrals for the referral.
 */
export default function TeleconsultPage() {
    return PRODUCTION ? <TeleconsultUnavailable /> : <TeleconsultDemonstration />;
}

function TeleconsultUnavailable() {
    const tx = useStaffText();
    return (
        <div className="flex bg-bg-page min-h-screen font-sans text-txt-primary">
            <Sidebar />
            <main className="flex-1 p-4 md:p-6 overflow-y-auto min-w-0">
                <MobileMenu />
                <div className="max-w-3xl mx-auto surface-card p-6 space-y-3">
                    <h1 className="text-xl font-extrabold text-emerald-deep">{tx('tele.unavailTitle')}</h1>
                    <p className="text-sm text-txt-secondary">
                        {tx('tele.unavailText')}
                    </p>
                    <div className="flex gap-3 flex-wrap">
                        <a href="https://esanjeevani.mohfw.gov.in" target="_blank" rel="noreferrer" className="gov-btn gov-btn-primary text-xs">{tx('tele.openEsanjeevani')}</a>
                        <Link href="/referrals" className="gov-btn gov-btn-secondary text-xs">{tx('tele.referralsLink')}</Link>
                    </div>
                </div>
            </main>
        </div>
    );
}

/** The evaluation build's worked example of an assisted consult (see the page banner). */
function TeleconsultDemonstration() {
    const { patients } = usePatientStore();
    const createReferral = useReferralStore(s => s.create);
    const staff = useSession();
    const tx = useStaffText();
    // The district's apex hospital in the device's facility list — named on
    // the referral button and the referral's destination.
    const facilities = useFacilities();
    const districtHospital = facilities.find(f => f.type === 'DH');
    // Specialists advise; the referral itself is raised by the facility the
    // patient is at, by someone who may raise referrals there.
    const referringFacility = staff && can(staff.role, 'referral:create') && staff.facilityId
        ? facilityById(staff.facilityId, facilities)
        : undefined;

    const [session, setSession] = useState<TeleconsultSession>(SEED_TELECONSULT);
    const [isMuted, setIsMuted] = useState(false);
    const [isVideoOff, setIsVideoOff] = useState(false);
    const [isLowBandwidth, setIsLowBandwidth] = useState(false);
    const [callDuration, setCallDuration] = useState(0); // session time from page open; not a live-call duration
    const [specialistNotes, setSpecialistNotes] = useState(
        'Patient presents with impending preeclampsia at 32 weeks gestation. Administer Tab Labetalol 100mg stat and arrange immediate transfer via 102 Janani Shishu Ambulance.'
    );
    const [prescriptions, setPrescriptions] = useState([
        { medicine: 'Tab Labetalol', dosage: '100mg', frequency: 'Stat (Now)', duration: '1 dose' },
        { medicine: 'Inj Magnesium Sulfate (50%)', dosage: '4g IV slowly over 10 min', frequency: 'Loading Dose', duration: 'Stat under monitoring' }
    ]);
    const [newMed, setNewMed] = useState('');
    const [newDose, setNewDose] = useState('');

    useEffect(() => {
        const timer = setInterval(() => {
            setCallDuration(prev => prev + 1);
        }, 1000);
        return () => clearInterval(timer);
    }, []);

    const formatTimer = (seconds: number) => {
        const m = Math.floor(seconds / 60).toString().padStart(2, '0');
        const s = (seconds % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
    };

    const handleAddPrescription = () => {
        if (!newMed.trim()) return;
        // Only what the specialist entered: the app never supplies a dose, frequency
        // or duration of its own.
        setPrescriptions(prev => [
            ...prev,
            { medicine: newMed.trim(), dosage: newDose.trim() || 'dose not specified', frequency: 'frequency not specified', duration: 'duration not specified' }
        ]);
        setNewMed('');
        setNewDose('');
        toast.success(tx('tele.toastRxAdded'));
    };

    const handleDispatchReferral = async () => {
        const target = districtHospital;
        if (!staff || !referringFacility || !target) {
            toast.error(tx('tele.onlyReferring'));
            return;
        }
        const result = await createReferral(
            {
                patient: { id: session.patientId, name: session.patientName, age: session.patientAge, gender: session.patientGender },
                from: { id: referringFacility.id, name: referringFacility.name, type: referringFacility.type },
                to: { id: target.id, name: target.name, type: target.type },
                reason: `Teleconsultation decision (${session.specialistDoctorName}): ${session.reasonForConsult}`,
                priority: 'EMERGENCY',
                transportMode: 'AMBULANCE_102',
                clinicalSummary: specialistNotes,
                vitals: session.currentVitals,
            },
            staff
        );
        if (!result.ok) {
            toast.error(result.message);
            return;
        }
        toast.success(tx('tele.toastReferral', { id: result.value.id, facility: target.name }));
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
                            {/* No pulsing red dot: nothing here is live or being recorded. */}
                            <div className="flex items-center gap-2 mb-1">
                                <span className="text-xs font-bold text-rose-700 uppercase tracking-wider">
                                    {tx('tele.kicker')}
                                </span>
                            </div>
                            <h1 className="text-2xl md:text-3xl font-extrabold text-emerald-deep tracking-tight">
                                {tx('tele.title')}
                            </h1>
                        </div>

                        <div className="flex items-center gap-3">
                            {/* Time since the page opened — not a call or a recording, so no record dot. */}
                            <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-50 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold">
                                {tx('tele.previewClock', { time: formatTimer(callDuration) })}
                            </div>
                            <button
                                onClick={() => {
                                    setIsLowBandwidth(!isLowBandwidth);
                                    toast(isLowBandwidth ? tx('tele.toastHd') : tx('tele.toastLowBw'));
                                }}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                                    isLowBandwidth
                                        ? 'bg-amber-500 text-white border-amber-600'
                                        : 'bg-white text-txt-secondary border-border-subtle hover:bg-gray-50'
                                }`}
                            >
                                <Icon name="signal" className="w-3.5 h-3.5" /> {isLowBandwidth ? tx('tele.lowBwActive') : tx('tele.lowBw')}
                            </button>
                        </div>
                    </div>

                    {/* Main Teleconsult Grid */}
                    <div className="grid lg:grid-cols-12 gap-6">

                        {/* Left Column (7 cols): Simulated Video Feed & Controls */}
                        <div className="lg:col-span-7 space-y-4">

                            {/* Video / Call Container */}
                            <div className="bg-slate-950 rounded-3xl overflow-hidden shadow-2xl relative aspect-[16/10] flex flex-col justify-between p-6 border-2 border-slate-800">

                                {/* Top Overlay Badges */}
                                <div className="flex justify-between items-center z-10">
                                    <div className="flex items-center gap-2 bg-slate-900/80 backdrop-blur px-3 py-1 rounded-full border border-slate-700 text-xs text-white">
                                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                        <span className="font-bold">{session.specialistDoctorName}</span>
                                        <span className="text-slate-400 text-[10px]">({session.specialty})</span>
                                    </div>

                                    <div className="bg-slate-900/80 backdrop-blur px-2.5 py-1 rounded-full border border-slate-700 text-[10px] text-teal-300 font-mono">
                                        {session.initiatingFacilityName} ↔ {session.specialistHospital}
                                    </div>
                                </div>

                                {/* Main Visual Video Area */}
                                <div className="my-auto text-center space-y-3">
                                    {isLowBandwidth || isVideoOff ? (
                                        <div className="w-24 h-24 rounded-full bg-teal-900/80 border-2 border-teal-500 text-teal-300 flex items-center justify-center mx-auto shadow-inner">
                                            <Icon name="clinician" className="w-10 h-10" />
                                        </div>
                                    ) : (
                                        <div className="w-28 h-28 rounded-full border-2 border-teal-500 p-1 mx-auto animate-pulse">
                                            <div className="w-full h-full rounded-full bg-slate-900 flex items-center justify-center text-teal-300">
                                                <Icon name="stethoscope" className="w-12 h-12" />
                                            </div>
                                        </div>
                                    )}

                                    <div>
                                        <h3 className="text-xl font-bold text-white tracking-wide">
                                            {session.specialistHospital}
                                        </h3>
                                        <p className="text-xs text-slate-400 max-w-sm mx-auto">
                                            {tx('tele.assistedWith', { name: session.initiatorName })}
                                        </p>
                                        <p className="text-[10px] text-amber-300/90 max-w-sm mx-auto mt-1 font-semibold">
                                            {tx('tele.simulatedNote')}
                                        </p>
                                    </div>
                                </div>

                                {/* Inset Self Video (Frontline Health Worker) */}
                                <div className="absolute bottom-20 right-6 w-32 h-20 bg-slate-900 border-2 border-teal-500/60 rounded-xl overflow-hidden shadow-lg p-2 flex flex-col justify-between">
                                    <span className="text-[9px] font-bold text-teal-300">{tx('tele.choDevice')}</span>
                                    <div className="flex justify-center text-teal-300"><Icon name="community-worker" className="w-5 h-5" /></div>
                                    <span className="text-[8px] text-slate-400 truncate">Sunita Gunjal</span>
                                </div>

                                {/* Call Action Bar */}
                                <div className="bg-slate-900/90 backdrop-blur p-3 rounded-2xl border border-slate-800 flex justify-center items-center gap-4 z-10">
                                    <button
                                        onClick={() => setIsMuted(!isMuted)}
                                        className={`inline-flex items-center gap-1.5 p-3 rounded-full text-sm font-bold transition-all ${
                                            isMuted ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                                        }`}
                                    >
                                        <Icon name={isMuted ? 'mic-off' : 'mic'} className="w-4 h-4" /> {isMuted ? tx('tele.unmute') : tx('tele.mute')}
                                    </button>

                                    <button
                                        onClick={() => setIsVideoOff(!isVideoOff)}
                                        className={`inline-flex items-center gap-1.5 p-3 rounded-full text-sm font-bold transition-all ${
                                            isVideoOff ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                                        }`}
                                    >
                                        <Icon name={isVideoOff ? 'video-off' : 'video'} className="w-4 h-4" /> {isVideoOff ? tx('tele.showVideo') : tx('tele.hideVideo')}
                                    </button>

                                    <button
                                        onClick={() => toast(tx('tele.toastVitals'))}
                                        className="inline-flex items-center gap-1.5 p-3 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-full text-sm font-bold"
                                    >
                                        <Icon name="upload" className="w-4 h-4" /> {tx('tele.shareVitals')}
                                    </button>

                                    <button
                                        onClick={() => {
                                            toast(tx('tele.toastEnded'));
                                        }}
                                        className="px-5 py-3 bg-red-600 hover:bg-red-700 text-white rounded-full text-sm font-bold shadow-lg"
                                    >
                                        {tx('tele.endSession')}
                                    </button>
                                </div>
                            </div>

                            {/* Low-Bandwidth Real-time Audio Transcript / Chat */}
                            <div className="surface-card p-4">
                                <span className="text-[10px] font-bold text-txt-muted uppercase tracking-wider block mb-2">
                                    {tx('tele.notesStream')}
                                </span>
                                {/* Clinical exchange — stays in English on every language. */}
                                <div className="space-y-2 text-xs max-h-32 overflow-y-auto">
                                    <div className="p-2 bg-gray-50 rounded-lg">
                                        <strong className="text-emerald-deep">Dr. Priya Sharma:</strong> &ldquo;Check fetal heart sounds with Doppler. Is patient experiencing visual disturbance or epigastric pain?&rdquo;
                                    </div>
                                    <div className="p-2 bg-teal-50 rounded-lg">
                                        <strong className="text-teal-800">CHO Sunita (Pemgiri):</strong> &ldquo;Yes doctor, FHR is 142 bpm. Patient complains of frontal headache and visual blurring since 2 hours.&rdquo;
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Right Column (5 cols): Patient Context & Prescription Generator */}
                        <div className="lg:col-span-5 space-y-6">

                            {/* Patient Demographics & Live Vitals */}
                            <div className="surface-card p-5 space-y-4">
                                <div className="flex justify-between items-start">
                                    <div>
                                        <span className="text-[10px] bg-rose-100 text-rose-800 font-bold px-2 py-0.5 rounded-full">
                                            {/* Clinical flag — English on every language. */}
                                            High-Risk Maternal Flag
                                        </span>
                                        <h3 className="text-lg font-bold text-emerald-deep mt-1">
                                            {session.patientName}
                                        </h3>
                                        <p className="text-xs text-txt-muted">
                                            {tx('tele.age', { age: session.patientAge })} • {session.initiatingFacilityName} • 32 Weeks ANC
                                        </p>
                                    </div>
                                    <span className="font-mono text-xs text-txt-muted">
                                        ABHA-9128-XXXX
                                    </span>
                                </div>

                                {/* Live Vitals Pill Matrix */}
                                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                                    <div className="p-2 bg-red-50 text-status-red rounded-xl font-bold border border-red-200">
                                        <span className="text-[10px] block font-normal uppercase text-txt-muted">BP (High)</span>
                                        {session.currentVitals.bloodPressure ? `${session.currentVitals.bloodPressure.systolic}/${session.currentVitals.bloodPressure.diastolic}` : '—'}
                                    </div>
                                    <div className="p-2 bg-gray-50 rounded-xl font-bold border">
                                        <span className="text-[10px] block font-normal uppercase text-txt-muted">SpO2</span>
                                        {session.currentVitals.spo2 > 0 ? `${session.currentVitals.spo2}%` : '—'}
                                    </div>
                                    <div className="p-2 bg-amber-50 text-amber-800 rounded-xl font-bold border border-amber-200">
                                        <span className="text-[10px] block font-normal uppercase text-txt-muted">Pulse</span>
                                        {session.currentVitals.heartRate} bpm
                                    </div>
                                </div>
                            </div>

                            {/* Specialist Clinical Prescription & Actions */}
                            <div className="surface-card p-5 space-y-4">
                                <h3 className="text-xs font-bold text-emerald-deep uppercase tracking-wider">
                                    {tx('tele.orderTitle')}
                                </h3>

                                <textarea
                                    rows={3}
                                    value={specialistNotes}
                                    onChange={(e) => setSpecialistNotes(e.target.value)}
                                    className="w-full p-2.5 bg-gray-50 border rounded-xl text-xs outline-none focus:border-teal-accent"
                                    placeholder={tx('tele.notesPlaceholder')}
                                />

                                {/* Prescription Items */}
                                <div className="space-y-2">
                                    <span className="text-[11px] font-bold text-txt-muted block">{tx('tele.prescribed')}</span>
                                    {prescriptions.map((rx, i) => (
                                        <div key={i} className="flex justify-between items-center p-2 bg-gray-50 rounded-lg text-xs">
                                            <div>
                                                <span className="font-bold text-emerald-deep">{rx.medicine}</span>
                                                <span className="text-[10px] text-txt-muted ml-2">({rx.dosage} • {rx.frequency})</span>
                                            </div>
                                            <span className="text-[10px] text-emerald-700 font-bold bg-emerald-100 px-1.5 py-0.5 rounded">
                                                {rx.duration}
                                            </span>
                                        </div>
                                    ))}

                                    <div className="flex gap-2 pt-1">
                                        <input
                                            type="text"
                                            placeholder={tx('tele.medPlaceholder')}
                                            value={newMed}
                                            onChange={(e) => setNewMed(e.target.value)}
                                            className="flex-1 p-2 bg-gray-50 border rounded-lg text-xs outline-none"
                                        />
                                        <input
                                            type="text"
                                            placeholder={tx('tele.dosePlaceholder')}
                                            value={newDose}
                                            onChange={(e) => setNewDose(e.target.value)}
                                            className="w-24 p-2 bg-gray-50 border rounded-lg text-xs outline-none"
                                        />
                                        <button
                                            type="button"
                                            onClick={handleAddPrescription}
                                            className="px-3 bg-teal-accent text-white font-bold rounded-lg text-xs"
                                        >
                                            {tx('tele.add')}
                                        </button>
                                    </div>
                                </div>

                                {/* Critical Actions */}
                                <div className="space-y-2 pt-2 border-t">
                                    <button
                                        onClick={handleDispatchReferral}
                                        disabled={!referringFacility}
                                        title={referringFacility ? undefined : tx('tele.raisedByTitle')}
                                        className="w-full py-2.5 bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <Icon name="ambulance" className="w-4 h-4" /> {tx('tele.raiseReferral', { facility: districtHospital?.name ?? tx('tele.theDh') })}
                                    </button>
                                    {!referringFacility && (
                                        <p className="text-[11px] text-slate-600">{tx('tele.specialistsAdvise')}</p>
                                    )}

                                    <button
                                        onClick={() => toast(tx('tele.toastSaved'))}
                                        className="w-full py-2.5 bg-emerald-deep text-white font-bold text-xs rounded-xl hover:bg-emerald-dark"
                                    >
                                        {tx('tele.finalize')}
                                    </button>
                                </div>
                            </div>

                        </div>
                    </div>

                </div>
            </main>
        </div>
    );
}
