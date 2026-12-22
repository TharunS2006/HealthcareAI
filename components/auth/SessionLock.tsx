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
import VaultHelp, { type StartOverState } from '@/components/auth/VaultHelp';
import StateEmblem from '@/components/brand/StateEmblem';
import { useAuthStore } from '@/stores/authStore';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useReferralStore } from '@/stores/referralStore';
import { officeName, roleName } from '@/lib/auth/roleNames';
import { centreLabel } from '@/lib/utils/facilityName';
import { unlockWithPin } from '@/lib/auth/signIn';
import { verifyPin } from '@/lib/auth/pin';
import { logAudit, startDeviceOver, startOverCheck } from '@/lib/db';
import { useSay } from '@/lib/hooks/useSay';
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

const CHECK_EVERY_MS = 15_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;
const LOCK_ROOT_ID = 'nalammesh-session-lock';

export default function SessionLock() {
    const say = useSay();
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

    const minutes = idleLockMinutes();
    const t = {
        title: say('Session locked', 'सत्र लॉक है', 'सत्र लॉक आहे'),
        why: say(
            `Locked after ${minutes} minutes without use. Enter your PIN to continue.`,
            `${minutes} मिनट उपयोग न होने पर लॉक हुआ। जारी रखने के लिए अपना पिन डालें।`,
            `${minutes} मिनिटे वापर न झाल्याने लॉक झाले. पुढे सुरू ठेवण्यासाठी तुमचा पिन टाका.`
        ),
        tooMany: say('Too many wrong PINs. Signed out.', 'कई बार गलत पिन डाला गया। साइन आउट किया गया।', 'अनेक वेळा चुकीचा पिन टाकला. साइन आउट केले.'),
        vaultTitle: say('Patient records locked', 'मरीज़ों के रिकॉर्ड लॉक हैं', 'रुग्णांच्या नोंदी लॉक आहेत'),
        vaultWhy: say(
            'Enter your PIN to open the patient records on this device.',
            'इस डिवाइस के मरीज़ों के रिकॉर्ड खोलने के लिए अपना पिन डालें।',
            'या उपकरणावरील रुग्णांच्या नोंदी उघडण्यासाठी तुमचा पिन टाका.'
        ),
    };

    const done = () => {
        if (useAuthStore.getState().session?.locked) unlock();
    };

    const owner = vaultOwner();
    const ownerName = !owner
        ? say('its facility', 'इसके केंद्र', 'त्याच्या संस्थे')
        : owner.facilityId === null
            ? say('the district office', 'जिला कार्यालय', 'जिल्हा कार्यालया')
            : owner.facilityId === session.facilityId
                ? say('your facility', 'आपके केंद्र', 'तुमच्या संस्थे')
                : centreLabel(owner.facilityId, owner.facilityId, language);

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
            setError(say('No active staff member with this staff ID on this device.', 'इस डिवाइस पर इस स्टाफ़ आईडी का कोई सक्रिय कर्मचारी नहीं है।', 'या उपकरणावर या स्टाफ आयडीचा सक्रिय कर्मचारी नाही.'));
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
        setError(say('Wrong previous PIN.', 'पिछला पिन गलत है।', 'आधीचा पिन चुकीचा आहे.'));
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
            setError(say('Network connection required. Your PIN is verified by the relay before the device is set up.', 'नेटवर्क आवश्यक है। डिवाइस तैयार करने से पहले रिले आपके पिन की जाँच करता है।', 'नेटवर्क आवश्यक आहे. उपकरण तयार करण्यापूर्वी रिले तुमचा पिन तपासतो.'));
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
            setError(say('Device not reset.', 'डिवाइस रीसेट नहीं हुआ।', 'उपकरण रीसेट झाले नाही.'));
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
            className="fixed inset-0 z-[10000] overflow-y-auto bg-bar-dark"
        >
            <div className="absolute inset-x-0 top-[var(--sat)] grid h-1 grid-cols-3" aria-hidden="true">
                <span className="bg-saffron" />
                <span className="bg-[#fff]" />
                <span className="bg-flag-green" />
            </div>
            {/* With the help panel up, Enter submits the colleague's PIN, never an empty PIN of the user's. */}
            <div className="flex min-h-full items-center justify-center p-safe-4">
                <form onSubmit={!showHelp ? submit : help === 'demonstration' ? startOverOnEnter : tryColleague} className="w-full max-w-[26rem] border border-brand bg-page">
                    <div className="flex items-center gap-3 px-5 py-3">
                        <StateEmblem size={44} />
                        <p>
                            <span className="block text-xl font-bold leading-tight text-brand">NalamMesh</span>
                            <span className="block text-xs font-medium text-ink-2">{say('Rural health services portal', 'ग्रामीण स्वास्थ्य सेवा पोर्टल', 'ग्रामीण आरोग्य सेवा पोर्टल')}</span>
                        </p>
                    </div>
                    <div className="pop-head !px-5"><h2 id="session-lock-title">{vaultLocked ? t.vaultTitle : t.title}</h2></div>
                    <div className="px-5 pb-5 pt-4">
                        <p className="text-sm text-ink-2">{vaultLocked ? t.vaultWhy : t.why}</p>
                        <p className="mt-4 border border-brand-line bg-wash px-3 py-2 text-sm">
                            <span className="block font-bold text-brand">{session.name}</span>
                            <span className="block">
                                {roleName(session.role, language)}, {session.facilityId ? centreLabel(session.facilityId, session.facilityName, language) : officeName(session.role, language)}
                            </span>
                        </p>
                        {waitingAlerts > 0 && (
                            <p className="mt-4 bg-red-tint px-3 py-2 text-sm font-semibold text-red" role="status">
                                {say(
                                    `Unread referral alerts: ${waitingAlerts}`,
                                    `अपठित रेफरल सूचनाएँ: ${waitingAlerts}`,
                                    `न वाचलेल्या संदर्भ सूचना: ${waitingAlerts}`
                                )}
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
                                signOutLabel={say('Sign out', 'साइन आउट करें', 'साइन आउट करा')}
                            />
                        ) : (
                            <>
                                <label htmlFor="session-lock-pin" className="label mt-4">{say('PIN', 'पिन', 'पिन')}</label>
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
                                    className="input min-h-[3rem] text-xl tracking-[0.3em]"
                                />
                                {error && <p role="alert" className="mt-2 text-sm font-medium text-red">{error}</p>}
                                <button
                                    type="submit"
                                    disabled={busy || pin.length < 4}
                                    className="btn btn-primary mt-4 w-full"
                                >
                                    {busy ? say('Checking', 'जाँच जारी', 'तपासणी सुरू') : vaultLocked ? say('Open records', 'रिकॉर्ड खोलें', 'नोंदी उघडा') : say('Unlock', 'अनलॉक करें', 'अनलॉक करा')}
                                </button>
                                <button
                                    type="button"
                                    onClick={signOut}
                                    className="btn-text mt-3 min-h-[2.75rem]"
                                >
                                    {say('Sign out', 'साइन आउट करें', 'साइन आउट करा')}
                                </button>
                            </>
                        )}
                        <div className="mt-4 border-t border-brand-line pt-4">
                            {/* A locked screen must never stand between anyone and an ambulance. */}
                            <p className="text-sm text-ink-2">{say('Emergency (PIN not required)', 'आपातकाल (पिन आवश्यक नहीं)', 'आपत्कालीन (पिन आवश्यक नाही)')}</p>
                            <div className="mt-2 flex flex-wrap gap-2">
                                <a href="tel:108" className="btn btn-danger flex-1 whitespace-nowrap">{say('Ambulance 108', 'एम्बुलेंस 108', 'रुग्णवाहिका 108')}</a>
                                <a href="tel:102" className="btn flex-1 whitespace-nowrap">{say('Maternity 102', 'प्रसूति 102', 'प्रसूती 102')}</a>
                            </div>
                        </div>
                    </div>
                </form>
            </div>
        </div>
    );
}
