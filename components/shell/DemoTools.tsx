/**
 * Evaluation builds only: the shortcuts someone showing the app needs, kept in
 * the demonstration strip and off the screens staff work on.
 */

'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Dialog from '@/components/ui/Dialog';
import { canAccessRoute, isDistrictWide } from '@/lib/auth/permissions';
import { REFERRALS_ONLY } from '@/lib/config/scope';
import { isDemoRunning, startDemoMode, stopDemoMode } from '@/lib/demoMode';
import { useSay } from '@/lib/hooks/useSay';
import { useAuthStore } from '@/stores/authStore';

function Tool({ title, note, children }: { title: string; note: string; children: ReactNode }) {
    return (
        <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 !py-3">
            <div className="min-w-0 flex-1 basis-60">
                <p className="font-semibold">{title}</p>
                <p className="text-sm text-ink-2">{note}</p>
            </div>
            {children}
        </li>
    );
}

export default function DemoTools() {
    const say = useSay();
    const router = useRouter();
    const session = useAuthStore(s => s.session);
    const [open, setOpen] = useState(false);
    const [adding, setAdding] = useState(false);

    const role = session?.role ?? null;
    const registers = Boolean(session?.facilityId) && canAccessRoute(role, '/opd');
    const district = isDistrictWide(role) && !REFERRALS_ONLY;
    const simulates = canAccessRoute(role, '/demo/simulation') && Boolean(session);
    if (!registers && !district && !simulates) return null;

    const show = () => {
        setAdding(isDemoRunning());
        setOpen(true);
    };
    const toggle = () => {
        if (adding) stopDemoMode();
        else startDemoMode();
        setAdding(!adding);
    };

    return (
        <>
            <button type="button" onClick={show} aria-haspopup="dialog" className="link whitespace-nowrap">{say('Demo tools', 'डेमो के साधन', 'डेमोची साधने')}</button>
            {open && (
                <Dialog title={say('Demo tools', 'डेमो के साधन', 'डेमोची साधने')} onClose={() => setOpen(false)}>
                    <ul className="rows -mx-4 -my-4 text-base">
                        {registers && (
                            <Tool
                                title={say('Emergency registration', 'आपातकालीन पंजीकरण', 'आपत्कालीन नोंदणी')}
                                note={say('OPD form filled with a sample high-risk pregnancy.', 'उच्च जोखिम गर्भावस्था के नमूने से भरा ओपीडी फ़ॉर्म।', 'अतिजोखमीच्या गरोदरपणाच्या नमुन्याने भरलेला ओपीडी फॉर्म.')}
                            >
                                <button type="button" className="btn btn-sm" onClick={() => { setOpen(false); router.push('/opd?demo=1'); }}>{say('Open', 'खोलें', 'उघडा')}</button>
                            </Tool>
                        )}
                        {district && (
                            <Tool
                                title={say('Sample patients', 'नमूना मरीज़', 'नमुना रुग्ण')}
                                note={say('One fictional patient registered every 10 seconds.', 'हर 10 सेकंड में एक काल्पनिक मरीज़ का पंजीकरण।', 'दर 10 सेकंदांनी एका काल्पनिक रुग्णाची नोंदणी.')}
                            >
                                <button type="button" aria-pressed={adding} className="btn btn-sm" onClick={toggle}>{adding ? say('Stop', 'रोकें', 'थांबवा') : say('Start', 'शुरू करें', 'सुरू करा')}</button>
                            </Tool>
                        )}
                        {simulates && (
                            <Tool
                                title={say('Two-user demonstration', 'दो उपयोगकर्ता प्रदर्शन', 'दोन वापरकर्ता प्रात्यक्षिक')}
                                note={say('Nurse and Medical Officer side by side, from referral to discharge.', 'नर्स और चिकित्सा अधिकारी साथ-साथ, रेफरल से छुट्टी तक।', 'परिचारिका व वैद्यकीय अधिकारी शेजारी, संदर्भापासून डिस्चार्जपर्यंत.')}
                            >
                                <Link href="/demo/simulation" onClick={() => setOpen(false)} className="btn btn-sm">{say('Open', 'खोलें', 'उघडा')}</Link>
                            </Tool>
                        )}
                    </ul>
                </Dialog>
            )}
        </>
    );
}
