/**
 * Two-user demo: a sub-centre nurse and a health centre's Medical Officer,
 * side by side.
 *
 * Each pane is the real app acting as that person: the same board, referral,
 * bell and buttons, wrapped in its own session. Nothing here is faked for the
 * demo. A referral created on the left is saved, delivered, opened, accepted
 * and admitted through lib/referrals/workflow exactly as it would be on two
 * devices, and it stays in the district's records afterwards (the command
 * centre shows it).
 *
 * "Play a whole referral" goes through the flow step by step with short
 * pauses, driving the same store actions the buttons use. The unanswered
 * emergency runs the real escalation clock with a 20-second limit, marked as
 * such in the referral's history, so that it can be shown without waiting ten
 * minutes.
 */

'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Notice, Page, PageHead, Section } from '@/components/ui/Page';
import NotificationBell from '@/components/notifications/NotificationBell';
import NotificationToaster from '@/components/notifications/NotificationToaster';
import NewReferralForm, { type ReferralFormPrefill } from '@/components/referrals/NewReferralForm';
import ReferralBoard from '@/components/referrals/ReferralBoard';
import ReferralDetail from '@/components/referrals/ReferralDetail';
import { DeliveryReceiver } from '@/components/referrals/ReferralRuntime';
import DraftTranslationNotice from '@/components/shared/DraftTranslationNotice';
import { can } from '@/lib/auth/permissions';
import { roleName } from '@/lib/auth/roleNames';
import { SessionProvider } from '@/lib/auth/session';
import { relaySignIn } from '@/lib/auth/signIn';
import { DEMO_PIN } from '@/lib/auth/users';
import { availabilityFor, capacityCheck } from '@/lib/capacity/availability';
import { requirementsFor } from '@/lib/capacity/requirements';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { useFramed } from '@/lib/hooks/useFramed';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { REFERRAL_TIMING } from '@/lib/referrals/config';
import * as wf from '@/lib/referrals/workflow';
import { centreLabel } from '@/lib/utils/facilityName';
import { useAuthStore, type StaffSession } from '@/stores/authStore';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import { useResourceStore } from '@/stores/resourceStore';
import type { Facility } from '@/types/facility';
import { WARD_LABELS } from '@/types/resources';

type View = { mode: 'board' } | { mode: 'form'; prefill?: ReferralFormPrefill; signal?: number } | { mode: 'detail'; id: string };

const LEFT_USER = 'u-anm-kothi';
const RIGHT_USER = 'u-mo-bhamragad';

/** The nine steps: a word for the line of points, and what happens in full. */
const stepsIn = (say: Say): { word: string; line: string }[] => [
    { word: say('Form', 'फ़ॉर्म', 'फॉर्म'), line: say('Patient registered and referral form filled by the ANM.', 'ANM द्वारा मरीज़ का पंजीकरण और रेफरल फ़ॉर्म भरा गया।', 'ANM कडून रुग्णाची नोंदणी आणि संदर्भ फॉर्म भरला.') },
    { word: say('Sent', 'भेजा गया', 'पाठवले'), line: say('Referral sent. The PHC is notified.', 'रेफरल भेजा गया। PHC को सूचना।', 'संदर्भ पाठवला. PHC ला सूचना.') },
    { word: say('Opened', 'खोला गया', 'उघडले'), line: say('Referral opened by the Medical Officer.', 'चिकित्सा अधिकारी ने रेफरल खोला।', 'वैद्यकीय अधिकाऱ्यांनी संदर्भ उघडला.') },
    { word: say('Acknowledged', 'पावती', 'पोच'), line: say('Referral acknowledged. The ANM is notified.', 'रेफरल की पावती दी गई। ANM को सूचना।', 'संदर्भाची पोच दिली. ANM ला सूचना.') },
    { word: say('Accepted', 'स्वीकृत', 'स्वीकारले'), line: REFERRALS_ONLY ? say('Referral accepted. The ANM is notified.', 'रेफरल स्वीकृत। ANM को सूचना।', 'संदर्भ स्वीकारला. ANM ला सूचना.') : say('Bed reserved and referral accepted.', 'बिस्तर आरक्षित और रेफरल स्वीकृत।', 'खाट राखीव आणि संदर्भ स्वीकारला.') },
    { word: say('Messages', 'संदेश', 'संदेश'), line: say('Messages between the two facilities.', 'दोनों केंद्रों के बीच संदेश।', 'दोन्ही संस्थांमधील संदेश.') },
    { word: say('Departed', 'रवाना', 'रवाना'), line: say('Patient departed by 108 ambulance.', 'मरीज़ 108 एम्बुलेंस से रवाना।', 'रुग्ण 108 रुग्णवाहिकेने रवाना.') },
    { word: say('Admitted', 'भर्ती', 'दाखल'), line: REFERRALS_ONLY ? say('Patient arrived and admitted.', 'मरीज़ पहुँचे और भर्ती हुए।', 'रुग्ण पोहोचले आणि दाखल झाले.') : say('Patient arrived and admitted. Bed position updated.', 'मरीज़ पहुँचे और भर्ती हुए। बिस्तरों की स्थिति अद्यतन।', 'रुग्ण पोहोचले आणि दाखल झाले. खाटांची स्थिती अद्ययावत.') },
    { word: say('Discharged', 'छुट्टी', 'डिस्चार्ज'), line: REFERRALS_ONLY ? say('Treatment recorded and patient discharged.', 'उपचार दर्ज, मरीज़ को छुट्टी।', 'उपचार नोंदवले, रुग्णाला डिस्चार्ज.') : say('Treatment recorded, patient discharged, bed released.', 'उपचार दर्ज, मरीज़ को छुट्टी, बिस्तर ख़ाली।', 'उपचार नोंदवले, रुग्णाला डिस्चार्ज, खाट मोकळी.') },
];

type PaneToken = { token: string; expiresAt: number };

function sessionFor(userId: string, users: ReturnType<typeof useDirectoryStore.getState>['users'], facilities: readonly Facility[], auth?: PaneToken): StaffSession | null {
    const u = users.find(x => x.id === userId);
    if (!u) return null;
    const f = facilityById(u.facilityId, facilities);
    return {
        userId: u.id,
        name: u.name,
        role: u.role,
        staffId: u.staffId,
        facilityId: u.facilityId,
        facilityName: f?.name ?? 'Unassigned',
        facilityType: f?.type ?? null,
        signedInAt: new Date().toISOString(),
        ...(auth ? { token: auth.token, tokenExpiresAt: auth.expiresAt } : {}),
    };
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function Pane({ session, view, setView }: { session: StaffSession; view: View; setView: (v: View) => void }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const id = useId();
    const scroller = useRef<HTMLDivElement>(null);
    const open = (referralId: string) => setView({ mode: 'detail', id: referralId });

    // Each pane scrolls by itself; a new view starts at its top.
    const place = view.mode === 'detail' ? view.id : view.mode;
    useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0; }, [place]);

    return (
        <SessionProvider session={session}>
            <section aria-labelledby={id} className="box stacked relative flex min-h-[34rem] flex-col lg:h-[calc(100dvh-23rem)] lg:min-h-[30rem]">
                <DeliveryReceiver session={session} />
                <header className="box-head !flex-nowrap !pr-2">
                    <div className="min-w-0">
                        <h2 id={id} className="truncate text-base">{session.name}</h2>
                        <p className="text-sm">{roleName(session.role, language)}, {centreLabel(session.facilityId ?? '', session.facilityName, language)}</p>
                    </div>
                    <NotificationBell session={session} onOpenReferral={open} onBar />
                </header>
                <div ref={scroller} className="flex-1 overflow-y-auto bg-ground p-3">
                    {view.mode === 'form' && (
                        <Section level={3} title={say('New referral', 'नया रेफरल', 'नवीन संदर्भ')}>
                            <NewReferralForm
                                key={`form-${view.prefill ? 'scripted' : 'manual'}`}
                                session={session}
                                prefill={view.prefill}
                                submitSignal={view.signal}
                                onCreated={r => open(r.id)}
                                onCancel={() => setView({ mode: 'board' })}
                            />
                        </Section>
                    )}
                    {view.mode === 'detail' && <ReferralDetail referralId={view.id} session={session} heading="h3" onClose={() => setView({ mode: 'board' })} onOpenReferral={open} />}
                    {view.mode === 'board' && (
                        <>
                            {can(session.role, 'referral:create') && (
                                <button type="button" onClick={() => setView({ mode: 'form' })} className="btn btn-sm mb-3">
                                    {say('New referral', 'नया रेफरल', 'नवीन संदर्भ')}
                                </button>
                            )}
                            <ReferralBoard session={session} onOpen={open} compact />
                        </>
                    )}
                </div>
                <NotificationToaster session={session} mode="inline" onOpenReferral={open} />
            </section>
        </SessionProvider>
    );
}

/** The nine points of the script, joined; the words fit from a tablet up. */
function Steps({ step, steps }: { step: number; steps: { word: string }[] }) {
    return (
        <ol className="flex" aria-hidden="true">
            {steps.map(({ word }, i) => (
                <li key={word} className="relative flex-1 text-center">
                    {i > 0 && <span className={`absolute right-[calc(50%+0.5rem)] top-[7px] h-0.5 w-[calc(100%-1rem)] ${i <= step ? 'bg-brand' : 'bg-line-strong'}`} />}
                    <span className={`relative mx-auto block h-4 w-4 rounded-full border-2 ${i < step ? 'border-brand bg-brand' : i === step ? 'border-brand bg-page' : 'border-line-strong bg-page'}`} />
                    <span className={`mt-1 hidden text-sm md:block ${i === step ? 'font-semibold text-brand' : 'text-ink-2'}`}>{word}</span>
                </li>
            ))}
        </ol>
    );
}

export default function TwoUserDemoPage() {
    const say = useSay();
    const users = useDirectoryStore(s => s.users);
    const facilities = useFacilities();
    const viewer = useAuthStore(s => s.session);
    // Each pane signs in to the network as its own user, with the public demo
    // PIN, so the relay accepts each pane's actions under that user's token. If
    // the network is out of reach (or a Super Admin changed those PINs) the
    // panes still work here, because they share this device, and the page says so.
    const [paneAuth, setPaneAuth] = useState<{ left?: PaneToken; right?: PaneToken; checked: boolean }>({ checked: false });
    useEffect(() => {
        let cancelledSignIn = false;
        void Promise.all([relaySignIn(LEFT_USER, DEMO_PIN), relaySignIn(RIGHT_USER, DEMO_PIN)]).then(([l, r]) => {
            if (cancelledSignIn) return;
            setPaneAuth({
                left: l.kind === 'token' ? { token: l.token, expiresAt: l.expiresAt } : undefined,
                right: r.kind === 'token' ? { token: r.token, expiresAt: r.expiresAt } : undefined,
                checked: true,
            });
        });
        return () => { cancelledSignIn = true; };
    }, []);
    const left = useMemo(() => sessionFor(LEFT_USER, users, facilities, paneAuth.left), [users, facilities, paneAuth.left]);
    const right = useMemo(() => sessionFor(RIGHT_USER, users, facilities, paneAuth.right), [users, facilities, paneAuth.right]);

    const [leftView, setLeftView] = useState<View>({ mode: 'board' });
    const [rightView, setRightView] = useState<View>({ mode: 'board' });
    const framed = useFramed();
    const [step, setStep] = useState(-1);
    const [running, setRunning] = useState(false);
    const [fast, setFast] = useState(false);
    const [unanswered, setUnanswered] = useState<null | 'WAITING' | 'ANSWERED' | 'ESCALATED'>(null);
    const cancelled = useRef(false);

    const title = say('Two-user demonstration', 'दो उपयोगकर्ता प्रदर्शन', 'दोन वापरकर्ता प्रात्यक्षिक');
    const steps = stepsIn(say);

    if (!left || !right) {
        return (
            <Page>
                <PageHead title={title} />
                <Notice>
                    {say(
                        'Not available. The demonstration accounts for SC Pemgiri and PHC Dhandarphal are not in the user list.',
                        'उपलब्ध नहीं। SC पेमगिरी और PHC धांदरफळ के प्रदर्शन खाते उपयोगकर्ता सूची में नहीं हैं।',
                        'उपलब्ध नाही. SC पेमगिरी आणि PHC धांदरफळ यांची प्रात्यक्षिक खाती वापरकर्ता यादीत नाहीत.'
                    )}
                </Notice>
            </Page>
        );
    }

    const pause = async (ms: number) => {
        await sleep(fast ? ms / 2 : ms);
        if (cancelled.current) throw new Error('stopped');
    };

    const find = (id: string) => useReferralStore.getState().referrals.find(r => r.id === id);

    /** Waits until the store shows the referral in the given state (or gives up). */
    const until = async (id: string, test: (r: NonNullable<ReturnType<typeof find>>) => boolean) => {
        for (let i = 0; i < 40; i++) {
            const r = find(id);
            if (r && test(r)) return r;
            await pause(150);
        }
        throw new Error(say('No response in time.', 'समय पर उत्तर नहीं मिला।', 'वेळेत उत्तर मिळाले नाही.'));
    };

    const must = async (action: Promise<{ ok: boolean; message?: string }>) => {
        const result = await action;
        if (!result.ok) throw new Error(result.message);
    };

    const runScript = async () => {
        cancelled.current = false;
        setRunning(true);
        const store = useReferralStore.getState();
        const known = new Set(store.referrals.map(r => r.id));
        try {
            setStep(0);
            setRightView({ mode: 'board' });
            const prefill: ReferralFormPrefill = {
                newPatient: { name: 'Gangubai Wakchaure', age: '61', gender: 'F', village: 'Pemgiri' },
                consent: { basis: 'CONSENT', language: 'mr' },
                spo2: '96', pulse: '118', systolic: '88', diastolic: '58', temperature: '99.0', respiratoryRate: '22',
                reason: 'Acute gastroenteritis, 12 watery stools since last night, cannot keep fluids down, BP 88/58. Severe dehydration: needs IV fluids and observation.',
                priority: 'EMERGENCY',
                transport: 'AMBULANCE_108',
                targetId: right.facilityId ?? undefined,
            };
            setLeftView({ mode: 'form', prefill });
            await pause(3200);

            setStep(1);
            setLeftView({ mode: 'form', prefill, signal: Date.now() });
            // The new referral is whichever id was not there before the submit.
            let id = '';
            for (let i = 0; i < 40 && !id; i++) {
                await pause(150);
                id = useReferralStore.getState().referrals.find(r => !known.has(r.id) && r.patientName === 'Gangubai Wakchaure')?.id ?? '';
            }
            if (!id) throw new Error(say('Referral not created. The reason is on the form at the left.', 'रेफरल नहीं बना। कारण बाईं ओर के फ़ॉर्म में है।', 'संदर्भ तयार झाला नाही. कारण डावीकडील फॉर्ममध्ये आहे.'));
            await until(id, r => r.status !== 'CREATED');
            await pause(2600);

            setStep(2);
            setRightView({ mode: 'detail', id });
            await until(id, r => r.status === 'DELIVERED');
            await pause(1200);
            setLeftView({ mode: 'detail', id });
            await pause(2600);

            setStep(3);
            await must(store.act(id, { action: 'ACKNOWLEDGE' }, right));
            await pause(2600);

            setStep(4);
            const current = find(id)!;
            const res = useResourceStore.getState();
            const avail = availabilityFor(current.toFacilityId, res.resources.find(r => r.facilityId === current.toFacilityId), res.tickets, useReferralStore.getState().referrals, Date.now());
            const check = capacityCheck(requirementsFor(wf.requirementInputOf(current)), avail);
            await must(
                store.act(id, {
                    action: 'ACCEPT',
                    reservation: !REFERRALS_ONLY && check.bedAvailable && check.bedWard
                        ? { ward: check.bedWard, label: `${WARD_LABELS[check.bedWard]} ward bed`, handoverInstructions: 'Keep the IV fluids running, and call us when you leave.' }
                        : undefined,
                    override: check.overall !== 'OK' ? { reason: 'Short of what this patient needs, accepting to stabilise before sending on' } : undefined,
                }, right)
            );
            await pause(3000);

            setStep(5);
            await must(store.comment(id, `${REFERRALS_ONLY ? '' : 'The bed is held. '}Start ORS, and if you can get a line in, begin IV Ringer lactate before you leave.`, right));
            await pause(1800);
            await must(store.comment(id, 'IV line is in, Ringer lactate running. Leaving with the 108 now.', left));
            await pause(2200);

            setStep(6);
            await must(store.act(id, { action: 'DISPATCH', dispatch: { vehicleNo: 'MH-16-AMB-1087', etaMinutes: 25 } }, left));
            await pause(2800);

            setStep(7);
            await must(store.act(id, { action: 'MARK_ARRIVED' }, right));
            await pause(1600);
            await must(store.act(id, { action: 'ADMIT' }, right));
            await pause(3000);

            setStep(8);
            await must(store.act(id, { action: 'TREATMENT_NOTE', note: '2 L Ringer lactate given, BP 110/70, passing urine, keeping ORS down.' }, right));
            await pause(1600);
            await must(store.act(id, { action: 'DISCHARGE', note: 'Rehydrated and stable. Nurse to visit at home in 2 days.' }, right));
            setStep(steps.length);
        } catch (e) {
            const message = (e as Error).message;
            if (message !== 'stopped') toast.error(say(`Demonstration stopped. ${message}`, `प्रदर्शन रुक गया। ${message}`, `प्रात्यक्षिक थांबले. ${message}`), { duration: 8000 });
        } finally {
            setRunning(false);
        }
    };

    const runUnanswered = async () => {
        const store = useReferralStore.getState();
        const seconds = 20;
        const created = await store.create(
            {
                patient: { id: `p-sim-${Date.now().toString(36)}`, name: 'Rama Dighe', age: 34, gender: 'M' },
                from: { id: left.facilityId!, name: left.facilityName, type: 'SC' },
                to: { id: right.facilityId!, name: right.facilityName, type: 'PHC' },
                reason: 'Fell from a tree 30 minutes ago. Head injury, vomited twice, drowsy. Left forearm may be fractured.',
                priority: 'EMERGENCY',
                transportMode: 'AMBULANCE_108',
                vitals: { spo2: 95, heartRate: 58, bloodPressure: { systolic: 150, diastolic: 90 }, consciousness: 'VOICE', injuryType: 'Head injury after fall' },
            },
            left
        );
        if (!created.ok) {
            toast.error(created.message);
            return;
        }
        const id = created.value.id;
        setLeftView({ mode: 'detail', id });
        setRightView({ mode: 'board' });
        setUnanswered('WAITING');
        await sleep(seconds * 1000 + 300);
        const ref = find(id);
        if (!ref || !['SENT', 'DELIVERED'].includes(ref.status)) {
            setUnanswered('ANSWERED');
            return;
        }
        await store.sweep(Date.now(), {
            timing: { EMERGENCY_ACK_MINUTES: seconds / 60, EMERGENCY_REALERT_MINUTES: 60 },
            note: `demo clock: ${seconds} s instead of ${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} min`,
            onlyIds: [id],
        });
        setUnanswered('ESCALATED');
    };

    const now = step < 0
        ? say('Nine steps, from the referral form to discharge. Duration: under one minute.', 'नौ चरण, रेफरल फ़ॉर्म से छुट्टी तक। अवधि: एक मिनट से कम।', 'नऊ टप्पे, संदर्भ फॉर्मपासून डिस्चार्जपर्यंत. कालावधी: एका मिनिटापेक्षा कमी.')
        : step >= steps.length
            ? say('Complete. The full history is shown on both sides.', 'पूर्ण। पूरा इतिहास दोनों ओर दिख रहा है।', 'पूर्ण. संपूर्ण इतिहास दोन्ही बाजूंना दिसतो.')
            : steps[step].line;

    return (
        <Page className="!max-w-[100rem]">
            <PageHead
                title={title}
                note={say(
                    'The application as seen by two users at the same time.',
                    'एक ही समय में दो उपयोगकर्ताओं को दिखने वाला ऐप।',
                    'एकाच वेळी दोन वापरकर्त्यांना दिसणारे ॲप.'
                )}
            >
                <button type="button" disabled={running || unanswered === 'WAITING'} onClick={() => void runUnanswered()} className="btn">
                    {say('Unacknowledged emergency', 'बिना पावती का आपातकालीन रेफरल', 'पोच न मिळालेला आपत्कालीन संदर्भ')}
                </button>
                {running
                    ? <button type="button" onClick={() => { cancelled.current = true; }} className="btn btn-primary">{say('Stop', 'रोकें', 'थांबवा')}</button>
                    : <button type="button" onClick={() => void runScript()} className="btn btn-primary">{say('Run complete referral', 'पूरा रेफरल चलाएँ', 'संपूर्ण संदर्भ चालवा')}</button>}
            </PageHead>
            {/* The panes are staff screens whoever opens the page. The frame says this only to signed-in staff. */}
            {!framed && <SessionProvider session={left}><DraftTranslationNotice className="mb-4" /></SessionProvider>}

            <div className="box mb-5 p-4">
                <Steps step={step} steps={steps} />
                <div className="mt-3 flex flex-wrap items-center justify-between gap-x-8 gap-y-2">
                    <p aria-live="polite">
                        {step >= 0 && step < steps.length && <span className="tnum font-semibold">{say(`Step ${step + 1} of ${steps.length}. `, `चरण ${step + 1}, कुल ${steps.length}. `, `टप्पा ${step + 1}, एकूण ${steps.length}. `)}</span>}
                        {now}
                        {step >= steps.length && can(viewer?.role ?? null, 'command_center:view') && <> <Link href="/dashboard" className="link">{say('View in the command centre', 'कमांड सेंटर में देखें', 'कमांड केंद्रात पाहा')}</Link></>}
                    </p>
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                        <input type="checkbox" checked={fast} onChange={e => setFast(e.target.checked)} className="h-5 w-5" />
                        {say('Faster', 'तेज़ गति', 'वेगाने')}
                    </label>
                </div>
            </div>

            <div aria-live="polite">
                {unanswered === 'WAITING' && (
                    <Notice tone="attention" className="mb-5">
                        {say(
                            `Emergency referral sent. If it is not acknowledged within 20 seconds, it is escalated to the District Health Officer. The limit in regular use is ${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} minutes.`,
                            `आपातकालीन रेफरल भेजा गया। 20 सेकंड में पावती न मिलने पर जिला स्वास्थ्य अधिकारी को भेजा जाएगा। सामान्य उपयोग में सीमा ${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} मिनट है।`,
                            `आपत्कालीन संदर्भ पाठवला. 20 सेकंदांत पोच न मिळाल्यास जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग होईल. नियमित वापरात मर्यादा ${REFERRAL_TIMING.EMERGENCY_ACK_MINUTES} मिनिटे आहे.`
                        )}
                    </Notice>
                )}
                {unanswered === 'ANSWERED' && (
                    <Notice className="mb-5">{say('Acknowledged in time. Not escalated.', 'समय पर पावती मिली। आगे नहीं भेजा गया।', 'वेळेत पोच मिळाली. वरिष्ठांकडे वर्ग नाही.')}</Notice>
                )}
                {unanswered === 'ESCALATED' && (
                    <Notice tone="danger" className="mb-5">
                        {say(
                            'Not acknowledged. Escalated to the District Health Officer, and a reminder sent to the Medical Officer.',
                            'पावती नहीं मिली। जिला स्वास्थ्य अधिकारी को भेजा गया, और चिकित्सा अधिकारी को स्मरण संदेश।',
                            'पोच मिळाली नाही. जिल्हा आरोग्य अधिकाऱ्यांकडे वर्ग, आणि वैद्यकीय अधिकाऱ्यांना स्मरणपत्र.'
                        )}
                    </Notice>
                )}
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <Pane session={left} view={leftView} setView={setLeftView} />
                <Pane session={right} view={rightView} setView={setRightView} />
            </div>
            <p className="mt-4 text-sm text-ink-2" aria-live="polite">
                {!paneAuth.checked
                    ? say('Referral network: connecting.', 'रेफरल नेटवर्क: कनेक्ट हो रहा है।', 'संदर्भ नेटवर्क: जोडणी सुरू आहे.')
                    : paneAuth.left && paneAuth.right
                        ? say('Referral network: connected. Changes also appear on other devices.', 'रेफरल नेटवर्क: कनेक्टेड। बदलाव दूसरे डिवाइस पर भी दिखते हैं।', 'संदर्भ नेटवर्क: जोडलेले. बदल इतर उपकरणांवरही दिसतात.')
                        : say('Referral network: not connected. Changes stay on this device.', 'रेफरल नेटवर्क: कनेक्ट नहीं। बदलाव इसी डिवाइस पर रहते हैं।', 'संदर्भ नेटवर्क: जोडलेले नाही. बदल याच उपकरणावर राहतात.')}
            </p>
        </Page>
    );
}
