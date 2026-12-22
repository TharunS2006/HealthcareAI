/**
 * Inactivity lock — covers the screen of a signed-in session nobody is using.
 *
 * The clock is in lib/auth/idleLock.ts. When it runs out, the session is
 * marked locked (stores/authStore.ts) and this component draws an opaque,
 * full-screen PIN prompt above everything, toasts included, and makes the page
 * underneath inert so neither the keyboard nor a screen reader can reach it.
 * The page is not unmounted: a half-filled OPD form is still there after the
 * unlock. Referral sync carries on underneath, and an Emergency alert still
 * sounds (at the first touch, on a page not touched since it loaded); the lock
 * screen shows only how many alerts are waiting, never whose.
 *
 * Only the signed-in user can unlock (lib/auth/signIn.ts unlockWithPin). Five
 * wrong PINs here sign the session out entirely, on top of the relay's and the
 * device's own lockouts.
 *
 * The same screen opens this device's encrypted records (lib/security/vault.ts)
 * when a session is signed in but the key is not in memory — after a reload,
 * which forgets it. The PIN opens them with the user's own copy of the key.
 * A user with no copy here (never opened them on this device, or their PIN has
 * changed since) is offered the other ways in: the relay's recovery copy, with
 * signal; a colleague who has opened them here, with their own PIN; their
 * previous PIN, if it changed; and, when no colleague posted here can open
 * them and nothing on the device is waiting to upload, starting the device
 * over for them (lib/db.ts startDeviceOver — never by staff of another
 * facility). Those ways in skip the user's own PIN, so they are offered only
 * after it has been proven, never over an idle lock, and none of them unlocks
 * the session itself. A production build on a device an evaluation build used
 * opens none of its records, and offers only to start it over, once the relay
 * has checked the user's PIN.
 */

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/authStore';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import { ROLE_LABELS } from '@/lib/auth/permissions';
import { unlockWithPin } from '@/lib/auth/signIn';
import { verifyPin } from '@/lib/auth/pin';
import { logAudit, startDeviceOver, startOverCheck, type StartOverRefusal } from '@/lib/db';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { useVaultState } from '@/lib/security/useVaultState';
import {
    openVaultForUser,
    openVaultWithColleague,
    openVaultWithOwnCopy,
    recoverWithRelay,
    vaultNeedsHelp,
    vaultOwner,
    type VaultHelpReason,
} from '@/lib/security/vault';
import {
    IDLE_LOCK_MS,
    IDLE_RESUME_EVENT,
    idleLockMinutes,
    idleLockPaused,
    isIdle,
    markActive,
    readLastActive,
    resetIdleClock,
} from '@/lib/auth/idleLock';

const MAX_UNLOCK_FAILURES = 5;

/** May this user start the device over (lib/db.ts startOverCheck)? */
type StartOverState = { state: 'allowed' } | { state: 'refused'; refusal: StartOverRefusal } | { state: 'unchecked' };

/** Why starting over is refused, and what to do instead. */
function startOverRefusalText(refusal: StartOverRefusal, ownerName: string): string {
    switch (refusal.kind) {
        case 'waiting': {
            const parts: string[] = [];
            if (refusal.waiting > 0) parts.push(`${refusal.waiting} record${refusal.waiting === 1 ? ' has' : 's have'} not reached the district service yet and exist only on this device.`);
            if (refusal.labOrders > 0) parts.push(`${refusal.labOrders} lab order${refusal.labOrders === 1 ? ' is' : 's are'} kept only on this device.`);
            parts.push(`Only staff of ${ownerName} can open them. Ask one of them to open the records here with signal, so they upload; the device can then be started over.`);
            return parts.join(' ');
        }
        case 'other-facility':
            return `This device belongs to ${ownerName}. Only a district officer can start it over to hand it to another facility; you can then set it up for yourself.`;
        case 'colleague':
            return `${refusal.names.join(', ')} can still open the records on this device. Ask them to open them for you with their own Staff ID and PIN (above); you then get a copy of your own.`;
        case 'open-elsewhere':
            return 'The records are open in another tab of this app on this device. Close that tab, or sign out there, and try again.';
    }
}
const CHECK_EVERY_MS = 15_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;
const LOCK_ROOT_ID = 'nalammesh-session-lock';

export default function SessionLock() {
    const session = useAuthStore(s => s.session);
    const lock = useAuthStore(s => s.lock);
    const unlock = useAuthStore(s => s.unlock);
    const setToken = useAuthStore(s => s.setToken);
    const logout = useAuthStore(s => s.logout);
    const language = useLanguageStore(s => s.language);
    // Stored alerts, and those that arrived while the records were locked (not storable until they open).
    const waitingAlerts = useReferralStore(s => {
        if (!session) return 0;
        const stored = s.notifications.filter(n => n.recipient_user_id === session.userId && !n.is_read);
        const storedIds = new Set(stored.map(n => n.id));
        return stored.length + s.heldAlerts.filter(a => a.recipientUserId === session.userId && !storedIds.has(a.id)).length;
    });
    const router = useRouter();

    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const failures = useRef(0);
    const pinInput = useRef<HTMLInputElement>(null);

    const userId = session?.userId ?? null;
    const locked = Boolean(session?.locked);
    const vault = useVaultState();
    // Signed in, but this device's records are sealed and the key is not in memory.
    const vaultLocked = Boolean(session) && vault === 'locked';
    const covered = locked || vaultLocked;
    /** The PIN was proven but opened nothing: offer the relay and a colleague. */
    const [help, setHelp] = useState<VaultHelpReason | null>(null);
    const [colleagueId, setColleagueId] = useState('');
    const [colleaguePin, setColleaguePin] = useState('');
    const [previousPin, setPreviousPin] = useState('');
    const [freshPin, setFreshPin] = useState('');
    /** Whether this user may start the device over now, and if not why; null while it is being checked. */
    const [startOver, setStartOver] = useState<StartOverState | null>(null);
    // The help panel's ways in skip the user's own PIN, so it is shown only
    // once that PIN has been proven in this session: never over an idle lock.
    const showHelp = vaultLocked && help !== null && !locked;

    useEffect(() => {
        setHelp(userId && vaultLocked ? vaultNeedsHelp(userId) : null);
        if (!vaultLocked) {
            setColleagueId('');
            setColleaguePin('');
            setPreviousPin('');
            setFreshPin('');
        }
    }, [userId, vaultLocked]);

    useEffect(() => {
        if (!showHelp || !session) return;
        let alive = true;
        setStartOver(null);
        void startOverCheck({ userId: session.userId, facilityId: session.facilityId, role: session.role })
            .then(refusal => alive && setStartOver(refusal ? { state: 'refused', refusal } : { state: 'allowed' }))
            .catch(() => alive && setStartOver({ state: 'unchecked' }));
        return () => {
            alive = false;
        };
    }, [showHelp, session]);

    // An idle lock over the help panel: what was typed into it goes.
    useEffect(() => {
        if (!locked) return;
        setColleagueId('');
        setColleaguePin('');
        setPreviousPin('');
        setFreshPin('');
    }, [locked]);

    // ── the clock ──────────────────────────────────────────────────────────
    useEffect(() => {
        if (!userId || locked || IDLE_LOCK_MS <= 0) return;

        const check = () => {
            if (!idleLockPaused() && isIdle(readLastActive(), Date.now())) lock();
        };
        // A reload, or a phone waking from sleep, may already be past the limit.
        if (readLastActive() === 0) resetIdleClock();
        else check();

        const onActivity = () => markActive();
        const onVisible = () => {
            if (document.visibilityState === 'visible') check();
        };
        for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { capture: true, passive: true });
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener(IDLE_RESUME_EVENT, check);
        const timer = window.setInterval(check, CHECK_EVERY_MS);
        return () => {
            for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity, { capture: true });
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener(IDLE_RESUME_EVENT, check);
            window.clearInterval(timer);
        };
    }, [userId, locked, lock]);

    // ── keep the page underneath out of reach while locked ─────────────────
    useEffect(() => {
        if (!covered) return;
        const touched = new Set<Element>();
        const shut = () => {
            for (const child of Array.from(document.body.children)) {
                if (child.id === LOCK_ROOT_ID || child.hasAttribute('inert')) continue;
                child.setAttribute('inert', '');
                touched.add(child);
            }
        };
        shut();
        // Toasts and dialogs mounted after the lock get the same treatment.
        const observer = new MutationObserver(shut);
        observer.observe(document.body, { childList: true });
        setTimeout(() => pinInput.current?.focus(), 0);
        return () => {
            observer.disconnect();
            touched.forEach(el => el.removeAttribute('inert'));
        };
    }, [covered]);

    useEffect(() => {
        if (!covered) {
            setPin('');
            setError(null);
            failures.current = 0;
        }
    }, [covered]);

    const signOut = useCallback(() => {
        logout();
        router.replace('/staff/login');
    }, [logout, router]);

    if (!session || !covered) return null;

    const isEn = language === 'en';
    const isHi = language === 'hi';
    const minutes = idleLockMinutes();
    const t = {
        title: isEn ? 'Session locked' : isHi ? 'सत्र लॉक है' : 'सत्र लॉक आहे',
        why: isEn
            ? `Locked after ${minutes} minutes without use. Patient information stays hidden until you re-enter your PIN.`
            : isHi
                ? `${minutes} मिनट तक उपयोग न होने पर लॉक हुआ। PIN दोबारा डालने तक मरीज़ों की जानकारी छिपी रहेगी।`
                : `${minutes} मिनिटे वापर न झाल्याने लॉक झाले. PIN पुन्हा टाकेपर्यंत रुग्णांची माहिती लपलेली राहील.`,
        pin: isEn ? 'PIN' : isHi ? 'पिन' : 'पिन',
        unlock: isEn ? 'Unlock' : isHi ? 'अनलॉक करें' : 'अनलॉक करा',
        checking: isEn ? 'Checking…' : isHi ? 'जाँच हो रही है…' : 'तपासत आहे…',
        notYou: isEn ? 'Not you? Sign out' : isHi ? 'आप नहीं हैं? साइन आउट करें' : 'तुम्ही नाही? साइन आउट करा',
        // A locked screen must never stand between anyone and an ambulance.
        emergency: isEn ? 'Emergency? No PIN needed:' : isHi ? 'आपातकाल? PIN की ज़रूरत नहीं:' : 'आणीबाणी? PIN ची गरज नाही:',
        call108: isEn ? 'Call 108 Ambulance' : isHi ? '१०८ एम्बुलेंस कॉल करें' : '१०८ रुग्णवाहिका बोलवा',
        call102: isEn ? 'Call 102 Maternal' : isHi ? '१०२ जननी एक्सप्रेस' : '१०२ जननी-शिशु वाहन',
        alerts: (n: number) => isEn
            ? `${n} referral alert${n === 1 ? '' : 's'} waiting — unlock to view.`
            : isHi
                ? `${n} रेफरल सूचना प्रतीक्षा में — देखने के लिए अनलॉक करें।`
                : `${n} संदर्भ सूचना प्रतीक्षेत — पाहण्यासाठी अनलॉक करा.`,
        tooMany: isEn ? 'Too many wrong PINs — signed out.' : isHi ? 'बहुत अधिक गलत PIN — साइन आउट किया गया।' : 'खूप चुकीचे PIN — साइन आउट केले.',
        vaultTitle: isEn ? "Open this device's records" : isHi ? 'इस डिवाइस के रिकॉर्ड खोलें' : 'या डिव्हाइसवरील नोंदी उघडा',
        vaultWhy: isEn
            ? 'Patient records on this device are encrypted. Enter your PIN to open them — the key is not kept when the page reloads or you sign out.'
            : isHi
                ? 'इस डिवाइस पर मरीज़ों के रिकॉर्ड एन्क्रिप्टेड हैं। उन्हें खोलने के लिए अपना PIN डालें — पेज दोबारा लोड होने या साइन आउट करने पर कुंजी नहीं रखी जाती।'
                : 'या डिव्हाइसवरील रुग्णांच्या नोंदी एन्क्रिप्टेड आहेत. त्या उघडण्यासाठी तुमचा PIN टाका — पेज पुन्हा लोड झाल्यावर किंवा साइन आउट केल्यावर की ठेवली जात नाही.',
        open: isEn ? 'Open records' : isHi ? 'रिकॉर्ड खोलें' : 'नोंदी उघडा',
    };

    const done = () => {
        if (useAuthStore.getState().session?.locked) unlock();
    };

    const owner = vaultOwner();
    const ownerName = !owner
        ? 'its facility'
        : owner.facilityId === null
            ? 'the district office that set it up'
            : owner.facilityId === session.facilityId
                ? 'your facility'
                : FACILITY_NETWORK.find(f => f.id === owner.facilityId)?.name ?? owner.facilityId;

    /** The relay's recovery copy, with this session's token. */
    const tryRelay = async () => {
        if (busy || locked || !session.token) return;
        setBusy(true);
        setError(null);
        const result = await recoverWithRelay(session.token);
        setBusy(false);
        if (result.ok) {
            // The records are open; the session was already unlocked by the user's own PIN.
            void logAudit('SESSION', session.userId, 'DEVICE RECORDS OPENED WITH THE RELAY RECOVERY KEY');
            return;
        }
        setError(result.message);
    };

    /** A colleague who has opened the records here opens them, with their own Staff ID and PIN. */
    const tryColleague = async (event: React.FormEvent) => {
        event.preventDefault();
        if (busy || locked) return;
        const directory = useDirectoryStore.getState();
        if (!directory.loaded) await directory.load();
        const wanted = colleagueId.trim().toUpperCase();
        const colleague = useDirectoryStore.getState().users.find(u => u.staffId.trim().toUpperCase() === wanted);
        if (!colleague || !colleague.active) {
            setError('No active colleague with that Staff ID on this device');
            return;
        }
        setBusy(true);
        setError(null);
        const result = await openVaultWithColleague(colleague.id, colleaguePin);
        setBusy(false);
        setColleaguePin('');
        if (!result.ok) {
            setError(result.message);
            return;
        }
        void logAudit('SESSION', session.userId, 'DEVICE RECORDS OPENED BY A COLLEAGUE', { after: { by: colleague.staffId } }, {
            actor: { actorId: colleague.id, actorRole: colleague.role, actorName: colleague.name, actorFacilityId: colleague.facilityId },
        });
    };

    /** After a PIN change: the previous PIN opens the old copy, and the new PIN gets a copy of its own. */
    const tryPreviousPin = async () => {
        if (busy || locked || previousPin.length < 4) return;
        setBusy(true);
        setError(null);
        const opened = await openVaultWithOwnCopy(session.userId, previousPin);
        setBusy(false);
        setPreviousPin('');
        if (opened) {
            void logAudit('SESSION', session.userId, 'DEVICE RECORDS OPENED WITH THE PREVIOUS PIN');
            return;
        }
        failures.current += 1;
        if (failures.current >= MAX_UNLOCK_FAILURES) {
            setError(t.tooMany);
            signOut();
            return;
        }
        setError('That is not your previous PIN on this device');
    };

    /** Nobody here can open them and nothing is waiting to upload: clear the device and set it up for this user. */
    const tryStartOver = async () => {
        if (busy || locked || freshPin.length < 4) return;
        setBusy(true);
        setError(null);
        const directory = useDirectoryStore.getState();
        if (!directory.loaded) await directory.load();
        const deviceCopy = useDirectoryStore.getState().users.find(u => u.id === session.userId);
        // The new vault's only copy is made with this PIN: prove it first, or a
        // mistyped PIN would lock the user out of their own device.
        const proof = await unlockWithPin(session.userId, freshPin, deviceCopy);
        // A device the evaluation build used may still list accounts it made,
        // with PINs someone chose there: only the relay vouches for a real one.
        if (proof.ok && help === 'demonstration' && proof.mode !== 'NETWORK') {
            setBusy(false);
            setFreshPin('');
            setError('Connect to the network and try again: the relay must check your PIN before this device is set up for real records');
            return;
        }
        if (!proof.ok) {
            setBusy(false);
            setFreshPin('');
            failures.current += 1;
            if (failures.current >= MAX_UNLOCK_FAILURES) {
                setError(t.tooMany);
                signOut();
                return;
            }
            setError(proof.message);
            return;
        }
        if (proof.mode === 'NETWORK') setToken(proof.token, proof.expiresAt);
        const result = await startDeviceOver({ userId: session.userId, facilityId: session.facilityId, role: session.role }, freshPin);
        setBusy(false);
        setFreshPin('');
        if (!result.ok) {
            setStartOver({ state: 'refused', refusal: result.refusal });
            setError('The device was not cleared');
        }
    };

    // The demonstration screen's only field is the PIN to start over with: Enter starts over.
    const startOverOnEnter = (event: React.FormEvent) => {
        event.preventDefault();
        void tryStartOver();
    };

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        const directory = useDirectoryStore.getState();
        if (!directory.loaded) await directory.load();
        const deviceCopy = useDirectoryStore.getState().users.find(u => u.id === session.userId);
        // Their own copy of the key opens the records, and with the PIN this
        // device knows for them it proves it in one step. Never for an account
        // the device knows was deactivated (its copy is kept when it is the last
        // way in), and never on the copy alone while the PIN can be checked: after
        // a PIN reset the old PIN still opens the old copy, and must not reopen
        // the session. With no PIN hash here the relay is asked first.
        const mayUseOwnCopy = vaultLocked && deviceCopy?.active !== false;
        if (mayUseOwnCopy && deviceCopy?.pinHash && (await verifyPin(pin, deviceCopy.pinHash)) && (await openVaultWithOwnCopy(session.userId, pin))) {
            setBusy(false);
            setPin('');
            done();
            return;
        }
        const result = await unlockWithPin(session.userId, pin, deviceCopy);
        // Offline, and nothing on this device to check the PIN against: their
        // own copy of the key, opening, is the only proof there is — enough to
        // open the records after a reload, never to unlock a session that
        // locked while idle, since a PIN changed since would open the copy too.
        if (!result.ok && result.code === 'cannot-check' && mayUseOwnCopy && !locked && (await openVaultWithOwnCopy(session.userId, pin))) {
            setBusy(false);
            setPin('');
            done();
            return;
        }
        if (result.ok) {
            const token = result.mode === 'NETWORK' ? result.token : session.token;
            if (result.mode === 'NETWORK') setToken(result.token, result.expiresAt);
            if (vaultLocked) {
                const opened = await openVaultForUser({ userId: session.userId, facilityId: session.facilityId }, pin, token ?? null);
                if (opened.state === 'locked') setHelp(opened.reason);
            }
            setBusy(false);
            setPin('');
            done();
            return;
        }
        setBusy(false);
        setPin('');
        failures.current += 1;
        if (failures.current >= MAX_UNLOCK_FAILURES) {
            setError(t.tooMany);
            signOut();
            return;
        }
        setError(result.message);
        pinInput.current?.focus();
    };

    return (
        <div
            id={LOCK_ROOT_ID}
            role="dialog"
            aria-modal="true"
            aria-labelledby="session-lock-title"
            className="fixed inset-0 z-[10000] flex items-center justify-center bg-[#0F1F3D] p-safe-4"
        >
            {/* With the help panel up, Enter submits the colleague's PIN, never an empty PIN of the user's. */}
            <form onSubmit={!showHelp ? submit : help === 'demonstration' ? startOverOnEnter : tryColleague} className="w-full max-w-sm rounded border border-[#B9C5D6] bg-white p-6 shadow-2xl">
                <h2 id="session-lock-title" className="text-lg font-bold text-[#1F3A6E]">{vaultLocked ? t.vaultTitle : t.title}</h2>
                <p className="mt-1 text-[0.8125rem] leading-snug text-slate-600">{vaultLocked ? t.vaultWhy : t.why}</p>
                <p className="mt-4 rounded bg-[#F4F6FA] px-3 py-2 text-[0.8125rem] text-[#0F172A]">
                    <span className="font-semibold">{session.name}</span>
                    {' · '}
                    {ROLE_LABELS[session.role] ?? session.role}
                    {session.facilityName ? ` · ${session.facilityName}` : ''}
                </p>
                {waitingAlerts > 0 && (
                    <p className="mt-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-[0.8125rem] font-semibold text-red-800" role="status">
                        {t.alerts(waitingAlerts)}
                    </p>
                )}
                {showHelp && help ? (
                    <VaultHelp
                        reason={help}
                        hasToken={Boolean(session.token)}
                        busy={busy}
                        error={error}
                        onRelay={() => void tryRelay()}
                        colleagueId={colleagueId}
                        colleaguePin={colleaguePin}
                        setColleagueId={setColleagueId}
                        setColleaguePin={setColleaguePin}
                        previousPin={previousPin}
                        setPreviousPin={setPreviousPin}
                        onPreviousPin={() => void tryPreviousPin()}
                        ownerName={ownerName}
                        startOver={startOver}
                        freshPin={freshPin}
                        setFreshPin={setFreshPin}
                        onStartOver={() => void tryStartOver()}
                        onSignOut={signOut}
                        signOutLabel={t.notYou}
                    />
                ) : (
                <>
                <label htmlFor="session-lock-pin" className="mt-4 block text-[0.75rem] font-semibold text-slate-700">{t.pin}</label>
                <input
                    ref={pinInput}
                    id="session-lock-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    maxLength={6}
                    value={pin}
                    // Read-only while a PIN is being checked: the field is cleared
                    // when the answer comes, so typing meanwhile would be lost.
                    readOnly={busy}
                    onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
                    className="mt-1 w-full rounded border border-slate-400 px-3 py-2 font-mono text-lg tracking-widest focus:border-[#1F3A6E] focus:outline-none focus:ring-1 focus:ring-[#1F3A6E]"
                />
                {error && <p role="alert" className="mt-2 text-[0.8125rem] font-semibold text-red-700">{error}</p>}
                <button
                    type="submit"
                    disabled={busy || pin.length < 4}
                    className="mt-4 w-full rounded bg-[#1F3A6E] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#162B52] disabled:cursor-not-allowed disabled:bg-slate-400"
                >
                    {busy ? t.checking : vaultLocked ? t.open : t.unlock}
                </button>
                <button
                    type="button"
                    onClick={signOut}
                    className="mt-2 w-full rounded px-4 py-2 text-[0.8125rem] font-semibold text-[#1F3A6E] underline-offset-2 hover:underline focus:outline-none focus:ring-2 focus:ring-[#1F3A6E]"
                >
                    {t.notYou}
                </button>
                </>
                )}
                <p className="mt-4 border-t border-slate-200 pt-3 text-[0.75rem] font-semibold text-slate-700">{t.emergency}</p>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                    <a href="tel:108" className="rounded bg-red-700 px-2 py-2 text-center text-[0.75rem] font-bold text-white hover:bg-red-800 focus:outline-none focus:ring-2 focus:ring-red-900">{t.call108}</a>
                    <a href="tel:102" className="rounded bg-emerald-800 px-2 py-2 text-center text-[0.75rem] font-bold text-white hover:bg-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-950">{t.call102}</a>
                </div>
            </form>
        </div>
    );
}

/**
 * The PIN was right but opened nothing. Two other ways in: the relay's
 * recovery copy (with signal and a token), or a colleague who has opened the
 * records on this device. Once in, this user gets a copy of their own, where
 * the device may keep one.
 */
function VaultHelp(props: {
    reason: VaultHelpReason;
    hasToken: boolean;
    busy: boolean;
    error: string | null;
    onRelay: () => void;
    colleagueId: string;
    colleaguePin: string;
    setColleagueId: (v: string) => void;
    setColleaguePin: (v: string) => void;
    previousPin: string;
    setPreviousPin: (v: string) => void;
    onPreviousPin: () => void;
    /** Whose records these are: "your facility", a facility's name, or the district office. */
    ownerName: string;
    /** Whether this user may start the device over; null while it is being checked. */
    startOver: StartOverState | null;
    freshPin: string;
    setFreshPin: (v: string) => void;
    onStartOver: () => void;
    onSignOut: () => void;
    signOutLabel: string;
}) {
    const field = 'mt-1 w-full rounded border border-slate-400 px-3 py-2 text-sm focus:border-[#1F3A6E] focus:outline-none focus:ring-1 focus:ring-[#1F3A6E]';
    const freshPinField = (
        <>
            <label htmlFor="vault-fresh-pin" className="mt-2 block text-[0.75rem] font-semibold text-slate-700">Your PIN, to set the device up for you</label>
            <input
                id="vault-fresh-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={props.freshPin}
                readOnly={props.busy}
                onChange={e => props.setFreshPin(e.target.value.replace(/\D/g, ''))}
                className={`${field} font-mono tracking-widest`}
            />
            <button
                type="button"
                onClick={props.onStartOver}
                disabled={props.busy || props.freshPin.length < 4}
                className="mt-2 w-full rounded border border-red-700 px-4 py-2 text-sm font-bold text-red-800 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
                Clear this device and set it up for me
            </button>
        </>
    );
    const signOutButton = (
        <button
            type="button"
            onClick={props.onSignOut}
            className="w-full rounded px-4 py-2 text-[0.8125rem] font-semibold text-[#1F3A6E] underline-offset-2 hover:underline focus:outline-none focus:ring-2 focus:ring-[#1F3A6E]"
        >
            {props.signOutLabel}
        </button>
    );
    // A production build, on a device the evaluation build used: nothing on it
    // is real and nothing opens it; starting over is the only way on.
    if (props.reason === 'demonstration') {
        return (
            <div className="mt-4 space-y-4">
                <section aria-labelledby="vault-demonstration" className="rounded border border-[#B9C5D6] p-3">
                    <h3 id="vault-demonstration" className="text-[0.8125rem] font-bold text-[#1F3A6E]">This device was used with the evaluation build</h3>
                    <p className="mt-1 text-[0.75rem] leading-snug text-slate-700">
                        Its records are the evaluation build&rsquo;s demonstration data, kept under its public PIN, so this build does not open them. Starting over clears them and sets the device up for you; your facility&rsquo;s records then come from the relay and Restore records. You need signal: the relay checks your PIN first. This is recorded in the audit trail.
                    </p>
                    {freshPinField}
                </section>
                {props.error && <p role="alert" className="text-[0.8125rem] font-semibold text-red-700">{props.error}</p>}
                {signOutButton}
            </div>
        );
    }
    return (
        <div className="mt-4 space-y-4">
            <p className="text-[0.8125rem] leading-snug text-slate-700">
                {props.reason === 'pin-changed'
                    ? 'Your PIN has changed since you last opened the records on this device, so your copy of the key no longer opens them.'
                    : 'You have not opened the patient records on this device before.'}{' '}
                They can be opened in either of these ways.
            </p>
            <section aria-labelledby="vault-relay" className="rounded border border-[#B9C5D6] p-3">
                <h3 id="vault-relay" className="text-[0.8125rem] font-bold text-[#1F3A6E]">With signal: the relay&rsquo;s recovery key</h3>
                <p className="mt-1 text-[0.75rem] text-slate-600">
                    {props.hasToken
                        ? 'The district relay holds a recovery copy of this device’s key, and opens it for staff of this facility. The request is logged.'
                        : 'Sign out and sign in again while connected to the network; the relay can then open the records.'}
                </p>
                {props.hasToken && (
                    <button
                        type="button"
                        onClick={props.onRelay}
                        disabled={props.busy}
                        className="mt-2 w-full rounded bg-[#1F3A6E] px-4 py-2 text-sm font-bold text-white hover:bg-[#162B52] disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                        {props.busy ? 'Asking the relay…' : 'Open with the relay'}
                    </button>
                )}
            </section>
            <section aria-labelledby="vault-colleague" className="rounded border border-[#B9C5D6] p-3">
                <h3 id="vault-colleague" className="text-[0.8125rem] font-bold text-[#1F3A6E]">A colleague who has used this device</h3>
                <p className="mt-1 text-[0.75rem] text-slate-600">They enter their own Staff ID and PIN. It is recorded in the audit trail under their name.</p>
                <label htmlFor="vault-colleague-id" className="mt-2 block text-[0.75rem] font-semibold text-slate-700">Colleague&rsquo;s Staff ID</label>
                <input
                    id="vault-colleague-id"
                    autoComplete="off"
                    value={props.colleagueId}
                    onChange={e => props.setColleagueId(e.target.value)}
                    className={`${field} font-mono uppercase`}
                />
                <label htmlFor="vault-colleague-pin" className="mt-2 block text-[0.75rem] font-semibold text-slate-700">Colleague&rsquo;s PIN</label>
                <input
                    id="vault-colleague-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={6}
                    value={props.colleaguePin}
                    readOnly={props.busy}
                    onChange={e => props.setColleaguePin(e.target.value.replace(/\D/g, ''))}
                    className={`${field} font-mono tracking-widest`}
                />
                <button
                    type="submit"
                    disabled={props.busy || props.colleaguePin.length < 4 || !props.colleagueId.trim()}
                    className="mt-2 w-full rounded border border-[#1F3A6E] px-4 py-2 text-sm font-bold text-[#1F3A6E] hover:bg-[#F4F6FA] disabled:cursor-not-allowed disabled:opacity-50"
                >
                    Open with a colleague&rsquo;s PIN
                </button>
            </section>
            {props.reason === 'pin-changed' && (
                <section aria-labelledby="vault-previous" className="rounded border border-[#B9C5D6] p-3">
                    <h3 id="vault-previous" className="text-[0.8125rem] font-bold text-[#1F3A6E]">Your previous PIN</h3>
                    <p className="mt-1 text-[0.75rem] text-slate-600">If you remember the PIN you used here before, it opens your old copy, and your new PIN gets a copy of its own.</p>
                    <label htmlFor="vault-previous-pin" className="mt-2 block text-[0.75rem] font-semibold text-slate-700">Previous PIN</label>
                    <input
                        id="vault-previous-pin"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={6}
                        value={props.previousPin}
                        readOnly={props.busy}
                        onChange={e => props.setPreviousPin(e.target.value.replace(/\D/g, ''))}
                        className={`${field} font-mono tracking-widest`}
                    />
                    <button
                        type="button"
                        onClick={props.onPreviousPin}
                        disabled={props.busy || props.previousPin.length < 4}
                        className="mt-2 w-full rounded border border-[#1F3A6E] px-4 py-2 text-sm font-bold text-[#1F3A6E] hover:bg-[#F4F6FA] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        Open with my previous PIN
                    </button>
                </section>
            )}
            <details className="rounded border border-[#B9C5D6] p-3">
                <summary className="cursor-pointer text-[0.8125rem] font-bold text-[#1F3A6E]">Nobody here can open them?</summary>
                {props.startOver === null ? (
                    <p className="mt-2 text-[0.75rem] text-slate-600">Checking what is on this device…</p>
                ) : props.startOver.state === 'unchecked' ? (
                    <p className="mt-2 text-[0.75rem] text-slate-600">This device&rsquo;s storage could not be checked, so it cannot be started over.</p>
                ) : props.startOver.state === 'refused' ? (
                    <p className="mt-2 text-[0.75rem] leading-snug text-slate-700">{startOverRefusalText(props.startOver.refusal, props.ownerName)}</p>
                ) : (
                    <>
                        <p className="mt-2 text-[0.75rem] leading-snug text-slate-700">
                            Everything on this device has reached the district service. Starting over clears this device&rsquo;s copy of the records of {props.ownerName} and sets it up for you. Your facility&rsquo;s records come back through Restore records and the relay. This is recorded in the audit trail.
                        </p>
                        {freshPinField}
                    </>
                )}
            </details>
            {props.error && <p role="alert" className="text-[0.8125rem] font-semibold text-red-700">{props.error}</p>}
            {signOutButton}
        </div>
    );
}
