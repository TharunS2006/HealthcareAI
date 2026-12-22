/**
 * "The network is back. Enter your PIN to send your work."
 *
 * A session signed in while the relay was unreachable, or whose token has
 * expired, keeps working on this device but sends nothing to the network
 * (lib/referrals/transport.ts). The moment the relay can be reached this bar
 * asks for the PIN once, gets a token, and pushes what was waiting.
 */

'use client';

import { useEffect, useState } from 'react';
import { useAuthStore } from '@/stores/authStore';
import { useMeshStatus } from '@/lib/hooks/useMeshStatus';
import { relaySignIn } from '@/lib/auth/signIn';
import { useReferralStore } from '@/stores/referralStore';
import { useSay } from '@/lib/hooks/useSay';
import toast from 'react-hot-toast';

export default function NetworkSignIn() {
    const session = useAuthStore(s => s.session);
    const setToken = useAuthStore(s => s.setToken);
    const status = useMeshStatus();
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const say = useSay();

    // Re-check expiry each minute, so an expired token is noticed without a reload.
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(t);
    }, []);

    const hasToken = Boolean(session?.token && (session.tokenExpiresAt ?? 0) > now);
    if (!session || hasToken || status !== 'ONLINE') return null;

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const answer = await relaySignIn(session.userId, pin);
        setBusy(false);
        if (answer.kind === 'token') {
            setToken(answer.token, answer.expiresAt);
            setPin('');
            toast.success(say('Connected. Saved records are being sent.', 'जुड़ गया। सहेजे गए रिकॉर्ड भेजे जा रहे हैं।', 'जोडले. जतन केलेल्या नोंदी पाठवल्या जात आहेत.'));
            void useReferralStore.getState().pushPending();
        } else {
            setError(answer.kind === 'refused' ? answer.message : say('Network not available. Try again.', 'नेटवर्क उपलब्ध नहीं। फिर कोशिश करें।', 'नेटवर्क उपलब्ध नाही. पुन्हा प्रयत्न करा.'));
        }
    };

    return (
        <section aria-label={say('Connect to the referral network', 'रेफरल नेटवर्क से जुड़ें', 'संदर्भ नेटवर्कशी जोडा')} className="border-b border-brand-line bg-brand-tint">
            <form onSubmit={submit} className="wrap flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
                <label htmlFor="network-pin">
                    <strong className="font-semibold">{say('Referral network available.', 'रेफरल नेटवर्क उपलब्ध है।', 'संदर्भ नेटवर्क उपलब्ध आहे.')}</strong>{' '}
                    {say('Enter your PIN to send the records saved on this device.', 'इस डिवाइस पर सहेजे गए रिकॉर्ड भेजने के लिए अपना पिन डालें।', 'या उपकरणावर जतन केलेल्या नोंदी पाठवण्यासाठी तुमचा पिन टाका.')}
                </label>
                <input
                    id="network-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="current-password"
                    maxLength={6}
                    value={pin}
                    onChange={e => setPin(e.target.value.replace(/\D/g, ''))}
                    className="input input-sm w-24"
                />
                <button type="submit" disabled={busy || pin.length < 4} className="btn btn-primary btn-sm">
                    {busy ? say('Checking', 'जाँच जारी', 'तपासणी सुरू') : say('Connect', 'जोड़ें', 'जोडा')}
                </button>
                {error && <span role="alert" className="font-medium text-red">{error}</span>}
            </form>
        </section>
    );
}
