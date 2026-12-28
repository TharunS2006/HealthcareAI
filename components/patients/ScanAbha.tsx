/** Fill a patient's details from the QR code on their ABHA card (lib/patients/abhaCard.ts). */

'use client';

import { useState } from 'react';
import toast from 'react-hot-toast';
import ScanDialog from '@/components/shared/ScanDialog';
import { useSay } from '@/lib/hooks/useSay';
import { readAbhaCard, type AbhaCard } from '@/lib/patients/abhaCard';

export default function ScanAbha({ onCard, className = 'btn' }: { onCard: (card: AbhaCard) => void; className?: string }) {
    const say = useSay();
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)} className={className}>{say('Scan ABHA card', 'ABHA कार्ड स्कैन करें', 'ABHA कार्ड स्कॅन करा')}</button>
            {open && (
                <ScanDialog
                    title={say('Scan ABHA card', 'ABHA कार्ड स्कैन करें', 'ABHA कार्ड स्कॅन करा')}
                    onClose={() => setOpen(false)}
                    onText={text => {
                        const card = readAbhaCard(text);
                        if (!card) return say('This is not the code of an ABHA card.', 'यह ABHA कार्ड का कोड नहीं है।', 'हा ABHA कार्डचा कोड नाही.');
                        setOpen(false);
                        onCard(card);
                        toast.success(say('Details filled from the card. Check them with the patient.', 'कार्ड से विवरण भरा गया। मरीज़ से जाँच लें।', 'कार्डवरून तपशील भरला. रुग्णाकडून तपासून घ्या.'));
                        return null;
                    }}
                />
            )}
        </>
    );
}
