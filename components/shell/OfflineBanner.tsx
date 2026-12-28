/**
 * Says so when the device loses its connection (GIGW: an offline state must be
 * told to the reader, never left to look like a fault).
 */

'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSay } from '@/lib/hooks/useSay';
import { useAuthStore } from '@/stores/authStore';

export default function OfflineBanner() {
    const [online, setOnline] = useState(true);
    const say = useSay();
    // Only staff keep records here. A hospital's reply to a slip is sent or it is not.
    const signedIn = useAuthStore(s => Boolean(s.session));
    const keepsRecords = usePathname() !== '/reply' && signedIn;

    useEffect(() => {
        const read = () => setOnline(navigator.onLine);
        read();
        window.addEventListener('online', read);
        window.addEventListener('offline', read);
        return () => {
            window.removeEventListener('online', read);
            window.removeEventListener('offline', read);
        };
    }, []);

    if (online) return null;

    return (
        <div role="alert" className="border-b border-yellow bg-yellow-tint text-sm">
            <p className="wrap py-2">
                <strong className="font-semibold">{say('No internet connection.', 'इंटरनेट कनेक्शन नहीं है।', 'इंटरनेट जोडणी नाही.')}</strong>{' '}
                {keepsRecords && say(
                    'Records are saved on this device and will be sent when the connection is restored.',
                    'रिकॉर्ड इस डिवाइस पर सहेजे जा रहे हैं और कनेक्शन आने पर भेजे जाएँगे।',
                    'नोंदी या उपकरणावर जतन होत आहेत व जोडणी आल्यावर पाठवल्या जातील.'
                )}
            </p>
        </div>
    );
}
