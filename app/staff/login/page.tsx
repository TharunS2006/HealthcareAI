/**
 * Staff login: role, posting, person, PIN.
 *
 * The PIN is verified (lib/auth/signIn.ts): by the mesh relay when it can be
 * reached, which returns the token the network requires, else on this device.
 * What sign-in establishes is the session every other screen relies on — the
 * role (what you may do) and the facility (whose patients). Postings offered
 * follow the role's tier, and the person must exist in the staff directory at
 * that posting, so a session can never claim a role at a facility that has no
 * such post.
 */

'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/stores/authStore';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useFacilityStore } from '@/stores/facilityStore';
import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { DEMO_LOGIN_USER_IDS, DEMO_PIN, type StaffUser } from '@/lib/auth/users';
import { signInStaff, signInWithStaffId } from '@/lib/auth/signIn';
import { openVaultForUser } from '@/lib/security/vault';
import { PRODUCTION } from '@/lib/config/mode';
import {
    ROLE_FACILITY_TIERS,
    ROLE_HOME,
    ROLE_POSTING_LABEL,
    STAFF_ROLES,
    canAccessRoute,
    type StaffRole,
} from '@/lib/auth/permissions';
import Field from '@/components/ui/Field';
import { Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { officeName, roleName } from '@/lib/auth/roleNames';
import { fullName, shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import { useLanguageStore } from '@/stores/languageStore';
import { useSessionRestored } from '@/components/auth/RouteGuard';
import toast from 'react-hot-toast';

/** Only same-site paths — a sign-in page must not become an open redirect. */
function safeNext(raw: string | null): string | null {
    if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return null;
    return raw;
}

function LoginForm() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const router = useRouter();
    const params = useSearchParams();
    const next = safeNext(params?.get('next') ?? null);
    const login = useAuthStore(s => s.login);
    const logout = useAuthStore(s => s.logout);
    const current = useAuthStore(s => s.session);
    const restored = useSessionRestored();
    const users = useDirectoryStore(s => s.users);
    const storedFacilities = useFacilityStore(s => s.facilities);
    const facilities = storedFacilities.length ? storedFacilities : FACILITY_NETWORK;

    const [role, setRole] = useState<StaffRole>('ANM');
    const [facilityId, setFacilityId] = useState<string>('');
    const [userId, setUserId] = useState<string>('');
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [staffIdText, setStaffIdText] = useState('');
    const [staffIdPin, setStaffIdPin] = useState('');
    const [error, setError] = useState<string | null>(null);

    const tiers = ROLE_FACILITY_TIERS[role];
    const postings = useMemo(() => facilities.filter(f => tiers.includes(f.type)), [facilities, tiers]);
    const staff = useMemo(
        () => users.filter(u => u.active && u.role === role && (tiers.length === 0 ? u.facilityId === null : u.facilityId === facilityId)),
        [users, role, facilityId, tiers]
    );

    // Arriving from "Sign out": end the session here, on a public page — once
    // the session has been read, so a reload of this URL cannot skip it.
    useEffect(() => {
        if (params?.get('signout') !== '1' || !restored) return;
        if (current) {
            logout();
            toast.success(say('Signed out', 'साइन आउट हो गया', 'साइन आउट झाले'));
        }
        router.replace('/staff/login');
    }, [params, current, restored, logout, router, say]);

    // Keep the posting and the person valid for the chosen role.
    useEffect(() => {
        if (tiers.length === 0) setFacilityId('');
        else if (!postings.some(f => f.id === facilityId)) setFacilityId(postings[0]?.id ?? '');
    }, [role, tiers, postings, facilityId]);
    useEffect(() => {
        if (!staff.some(u => u.id === userId)) setUserId(staff[0]?.id ?? '');
    }, [staff, userId]);

    const signIn = async (user: StaffUser, enteredPin: string) => {
        setBusy(user.id);
        setError(null);
        const result = await signInStaff(user, enteredPin);
        if (!result.ok) {
            setBusy(null);
            setError(result.message);
            return;
        }
        await finishSignIn(user, result, enteredPin);
        setBusy(null);
    };

    /** Staff ID and PIN: how someone signs in on a device that does not know them yet. */
    const signInByStaffId = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy('staff-id');
        setError(null);
        const result = await signInWithStaffId(staffIdText, staffIdPin, users);
        if (!result.ok) {
            setBusy(null);
            setError(result.message);
            return;
        }
        // Keep the account on this device; the relay sends its PIN hash on the
        // next sync, so the next sign-in here can be offline.
        if (result.mode === 'NETWORK') await useDirectoryStore.getState().ingest(result.user);
        const entered = staffIdPin;
        setStaffIdPin('');
        await finishSignIn(result.user, result, entered);
        setBusy(null);
    };

    const finishSignIn = async (
        user: StaffUser,
        result: { mode: 'NETWORK'; token: string; expiresAt: number } | { mode: 'OFFLINE' },
        provenPin: string,
    ) => {
        // The PIN is proven: open this device's encrypted records with it (or set
        // them up, on the first sign-in). If it cannot, the session still starts
        // and the lock screen offers the other ways in (components/auth/SessionLock).
        try {
            await openVaultForUser(
                { userId: user.id, facilityId: user.facilityId },
                provenPin,
                result.mode === 'NETWORK' ? result.token : null,
            );
        } catch (error) {
            console.error('Could not open this device\'s records:', error);
        }
        const facility = facilities.find(f => f.id === user.facilityId);
        login({
            userId: user.id,
            name: user.name,
            role: user.role,
            staffId: user.staffId,
            facilityId: user.facilityId,
            facilityName: facility?.name ?? ROLE_POSTING_LABEL[user.role] ?? 'Unassigned',
            facilityType: facility?.type ?? null,
            ...(result.mode === 'NETWORK' ? { token: result.token, tokenExpiresAt: result.expiresAt } : {}),
        });
        setPin('');
        if (result.mode === 'NETWORK') {
            toast.success(say(`Signed in as ${user.name}`, `${user.name} के रूप में साइन इन`, `${user.name} म्हणून साइन इन`));
        } else {
            toast(say(
                'Signed in on this device only, because the network could not be reached. Your work is kept here and is sent once you enter your PIN again with a signal.',
                'नेटवर्क न मिलने से केवल इस डिवाइस पर साइन इन हुआ। आपका काम यहीं रहेगा और सिग्नल मिलने पर दोबारा पिन भरने के बाद भेजा जाएगा।',
                'नेटवर्क नसल्याने फक्त या उपकरणावर साइन इन झाले. तुमचे काम येथे राहील आणि सिग्नल असताना पुन्हा पिन भरल्यावर पाठवले जाईल.'
            ), { duration: 8000 });
        }
        router.replace(next && canAccessRoute(user.role, next) ? next : ROLE_HOME[user.role]);
    };

    const submit = (e: React.FormEvent) => {
        e.preventDefault();
        const user = staff.find(u => u.id === userId);
        if (!user) {
            toast.error(say('Choose your name', 'अपना नाम चुनें', 'तुमचे नाव निवडा'));
            return;
        }
        if (!/^\d{4,6}$/.test(pin)) {
            setError(say('Enter your PIN: 4 to 6 digits.', 'अपना पिन भरें: 4 से 6 अंक।', 'तुमचा पिन भरा: 4 ते 6 अंक.'));
            return;
        }
        void signIn(user, pin);
    };

    const quick = DEMO_LOGIN_USER_IDS.map(id => users.find(u => u.id === id)).filter((u): u is StaffUser => Boolean(u && u.active));
    const pinHint = say('4 to 6 digits', '4 से 6 अंक', '4 ते 6 अंक');

    return (
        <Page>
            <PageHead
                title={say('Staff login', 'कर्मचारी लॉगिन', 'कर्मचारी लॉगिन')}
                note={say('For authorised health staff of the district', 'जिले के अधिकृत स्वास्थ्य कर्मियों के लिए', 'जिल्ह्यातील अधिकृत आरोग्य कर्मचाऱ्यांसाठी')}
            />

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
                <Section main id="sign-in" title={say('Sign in', 'साइन इन', 'साइन इन')}>
                    <form onSubmit={submit} className="space-y-4">
                        <Field label={say('Role', 'भूमिका', 'भूमिका')} htmlFor="role">
                            <select id="role" value={role} onChange={e => setRole(e.target.value as StaffRole)} className="input">
                                {STAFF_ROLES.map(r => <option key={r} value={r}>{roleName(r, language)}</option>)}
                            </select>
                        </Field>

                        {tiers.length === 0 ? (
                            <div>
                                <p className="label">{say('Place of posting', 'तैनाती स्थान', 'नेमणुकीचे ठिकाण')}</p>
                                <p>{officeName(role, language)}</p>
                            </div>
                        ) : (
                            <Field label={say('Place of posting', 'तैनाती स्थान', 'नेमणुकीचे ठिकाण')} htmlFor="posting">
                                <select id="posting" value={facilityId} onChange={e => setFacilityId(e.target.value)} className="input">
                                    {postings.map(f => <option key={f.id} value={f.id}>{fullName(f, language)}</option>)}
                                </select>
                            </Field>
                        )}

                        {staff.length === 0 ? (
                            <Notice tone="attention">
                                {say(
                                    'No user is posted here in this role. Contact the Super Admin.',
                                    'इस भूमिका में यहाँ कोई उपयोगकर्ता तैनात नहीं है। सुपर एडमिन से संपर्क करें।',
                                    'या भूमिकेत येथे वापरकर्ता नेमलेला नाही. सुपर ॲडमिनशी संपर्क करा.'
                                )}
                            </Notice>
                        ) : (
                            <Field label={say('Name', 'नाम', 'नाव')} htmlFor="user">
                                <select id="user" value={userId} onChange={e => setUserId(e.target.value)} className="input">
                                    {staff.map(u => <option key={u.id} value={u.id}>{u.name} ({u.staffId})</option>)}
                                </select>
                            </Field>
                        )}

                        <Field label={say('PIN', 'पिन', 'पिन')} htmlFor="pin" hint={pinHint} error={error}>
                            <input
                                id="pin"
                                type="password"
                                inputMode="numeric"
                                autoComplete="off"
                                value={pin}
                                onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
                                maxLength={6}
                                aria-invalid={error ? true : undefined}
                                className="input max-w-[12rem]"
                            />
                        </Field>

                        <button type="submit" disabled={staff.length === 0 || busy !== null} className="btn btn-primary btn-lg w-full sm:w-auto">
                            {busy ? say('Checking', 'जाँच रहे हैं', 'तपासत आहे') : say('Sign in', 'साइन इन करें', 'साइन इन करा')}
                        </button>
                    </form>

                    <p className="mt-5 border-t border-line pt-3 text-sm text-ink-2">
                        {say(
                            'Offline sign-in is available on a device used before. The account is locked for 5 minutes after 5 wrong PINs.',
                            'पहले उपयोग किए गए डिवाइस पर ऑफलाइन साइन इन उपलब्ध है। 5 गलत पिन के बाद खाता 5 मिनट के लिए लॉक होता है।',
                            'आधी वापरलेल्या उपकरणावर ऑफलाइन साइन इन उपलब्ध आहे. 5 चुकीच्या पिननंतर खाते 5 मिनिटांसाठी लॉक होते.'
                        )}
                    </p>
                </Section>

                {PRODUCTION ? (
                    <Section side id="by-staff-id" title={say('First sign-in on this device', 'इस डिवाइस पर पहला साइन इन', 'या उपकरणावर पहिले साइन इन')}>
                        <p className="mb-4 text-sm">
                            {say(
                                'Use your Staff ID. A network connection is required the first time.',
                                'अपनी कर्मचारी ID का उपयोग करें। पहली बार नेटवर्क कनेक्शन आवश्यक है।',
                                'तुमचा कर्मचारी ID वापरा. पहिल्यांदा नेटवर्क जोडणी आवश्यक आहे.'
                            )}
                        </p>
                        <form onSubmit={signInByStaffId} className="space-y-4">
                            <Field label={say('Staff ID', 'कर्मचारी ID', 'कर्मचारी ID')} hint={say('For example ANM-PEM-1021', 'जैसे ANM-PEM-1021', 'उदा. ANM-PEM-1021')} htmlFor="staff-id">
                                <input id="staff-id" value={staffIdText} onChange={e => setStaffIdText(e.target.value)} autoComplete="username" autoCapitalize="characters" className="input" />
                            </Field>
                            <Field label={say('PIN', 'पिन', 'पिन')} hint={pinHint} htmlFor="staff-id-pin">
                                <input id="staff-id-pin" type="password" inputMode="numeric" autoComplete="off" value={staffIdPin} onChange={e => setStaffIdPin(e.target.value.replace(/\D/g, ''))} maxLength={6} className="input max-w-[12rem]" />
                            </Field>
                            <button type="submit" disabled={busy !== null} className="btn">
                                {busy === 'staff-id' ? say('Checking', 'जाँच रहे हैं', 'तपासत आहे') : say('Sign in with Staff ID', 'कर्मचारी ID से साइन इन', 'कर्मचारी ID ने साइन इन')}
                            </button>
                        </form>
                        <p className="mt-4 text-sm text-ink-2">
                            {say('Staff ID and PIN are issued by the Super Admin.', 'कर्मचारी ID और पिन सुपर एडमिन जारी करते हैं।', 'कर्मचारी ID व पिन सुपर ॲडमिन देतात.')}
                        </p>
                    </Section>
                ) : (
                    <Section side id="demo-accounts" title={say('Demo accounts', 'डेमो खाते', 'डेमो खाती')} aside={say(`PIN ${DEMO_PIN}`, `पिन ${DEMO_PIN}`, `पिन ${DEMO_PIN}`)}>
                        <ul className="flush divide-y divide-line">
                            {quick.map(u => {
                                const facility = facilities.find(f => f.id === u.facilityId);
                                return (
                                    <li key={u.id}>
                                        <button type="button" onClick={() => void signIn(u, DEMO_PIN)} disabled={busy !== null} className="flex w-full items-center justify-between gap-4 py-2 text-left hover:bg-brand-tint">
                                            <span className="min-w-0">
                                                <span className="block font-semibold leading-snug">{roleName(u.role, language)}</span>
                                                <span className="block text-sm text-ink-2">{[u.name, facility ? shortName(facility, language) : u.role === 'DHO' ? officeName(u.role, language) : ''].filter(Boolean).join(', ')}</span>
                                            </span>
                                            <span className="btn-text shrink-0">{busy === u.id ? say('Checking', 'जाँच रहे हैं', 'तपासत आहे') : say('Sign in', 'साइन इन', 'साइन इन')}</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    </Section>
                )}
            </div>
        </Page>
    );
}

export default function StaffLoginPage() {
    return (
        <Suspense fallback={<Page><p className="text-ink-2">Loading</p></Page>}>
            <LoginForm />
        </Suspense>
    );
}
