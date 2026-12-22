/**
 * Whether this device can reach the referral network, in a sentence. Records
 * are kept on the device either way, so having no network is a normal way to
 * work here and not a fault.
 */

'use client';

import { useMeshStatus } from '@/lib/hooks/useMeshStatus';
import { useSay } from '@/lib/hooks/useSay';

export default function ConnectionState({ className = '' }: { className?: string }) {
    const status = useMeshStatus();
    const say = useSay();

    const [state, note] = status === 'ONLINE'
        ? [say('Online', 'ऑनलाइन', 'ऑनलाइन'), say('Referral network connected.', 'रेफरल नेटवर्क से जुड़ा है।', 'संदर्भ नेटवर्कशी जोडलेले.')]
        : status === 'STANDALONE'
            ? [say('Offline', 'ऑफलाइन', 'ऑफलाइन'), say('Data saved on this device.', 'डेटा इस डिवाइस पर सुरक्षित है।', 'माहिती या उपकरणावर जतन आहे.')]
            : [say('Connecting', 'जुड़ रहा है', 'जोडत आहे'), say('Referral network.', 'रेफरल नेटवर्क।', 'संदर्भ नेटवर्क.')];

    return (
        <div role="status" className={`text-xs text-ink-2 ${className}`}>
            <p className="flex items-center gap-2 font-medium text-ink">
                <span className={`h-2 w-2 rounded-full border ${status === 'ONLINE' ? 'border-brand bg-brand' : 'border-ink-3'}`} aria-hidden="true" />
                {state}
            </p>
            <p className="mt-0.5">{note}</p>
        </div>
    );
}
