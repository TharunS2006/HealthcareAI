/**
 * Open a referral from the QR code on the patient's slip, with no network:
 * with this device's camera, or a handheld scanner, which types the code into
 * the box like a keyboard. The picture is read on the device, frame by frame,
 * and none is kept.
 */

'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Dialog from '@/components/ui/Dialog';
import Field from '@/components/ui/Field';
import { useSay } from '@/lib/hooks/useSay';
import type { StaffSession } from '@/stores/authStore';
import { useReferralStore } from '@/stores/referralStore';

/** The widest square looked at in a frame: enough for the densest slip, small enough for a cheap phone. */
const FRAME = 1080;
const PAUSE_MS = 120;

type CameraProblem = 'REFUSED' | 'NONE';

function Camera({ onRead, onProblem }: { onRead: (text: string) => void; onProblem: (problem: CameraProblem) => void }) {
    const say = useSay();
    const video = useRef<HTMLVideoElement>(null);
    const handlers = useRef({ onRead, onProblem });
    handlers.current = { onRead, onProblem };

    useEffect(() => {
        let stopped = false;
        let stream: MediaStream | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        void (async () => {
            try {
                const [{ default: jsQR }, opened] = await Promise.all([
                    import('jsqr'),
                    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } }),
                ]);
                stream = opened;
                const el = video.current;
                if (stopped || !el) return stream.getTracks().forEach(t => t.stop());
                el.srcObject = stream;
                await el.play();
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d', { willReadFrequently: true });
                const look = () => {
                    if (stopped || !context) return;
                    // The middle square, which is what the person points at the code.
                    const side = Math.min(el.videoWidth, el.videoHeight);
                    if (side > 0) {
                        const size = Math.min(side, FRAME);
                        canvas.width = canvas.height = size;
                        context.drawImage(el, (el.videoWidth - side) / 2, (el.videoHeight - side) / 2, side, side, 0, 0, size, size);
                        const found = jsQR(context.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: 'dontInvert' });
                        if (found?.data) handlers.current.onRead(found.data);
                    }
                    timer = setTimeout(look, PAUSE_MS);
                };
                look();
            } catch (error) {
                stream?.getTracks().forEach(t => t.stop());
                if (!stopped) handlers.current.onProblem((error as Error)?.name === 'NotAllowedError' ? 'REFUSED' : 'NONE');
            }
        })();
        return () => {
            stopped = true;
            clearTimeout(timer);
            stream?.getTracks().forEach(t => t.stop());
        };
    }, []);

    return (
        <video
            ref={video}
            muted
            playsInline
            aria-label={say('Camera view. Hold the code inside it.', 'कैमरा दृश्य। कोड को इसके भीतर रखें।', 'कॅमेरा दृश्य. कोड त्याच्या आत धरा.')}
            className="mx-auto aspect-square w-full max-w-[24rem] bg-ink object-cover"
        />
    );
}

export default function ScanSlip({ session, onOpened, onClose }: {
    session: StaffSession;
    /** The referral is on this device now, as delivered to this facility. */
    onOpened: (referralId: string) => void;
    onClose: () => void;
}) {
    const say = useSay();
    const receiveSlip = useReferralStore(s => s.receiveSlip);
    const [camera, setCamera] = useState(false);
    const [code, setCode] = useState('');
    const [error, setError] = useState<string | null>(null);
    // The camera sees one code many times a second: each is tried once.
    const tried = useRef('');
    const hasCamera = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

    const read = useCallback(async (text: string) => {
        if (tried.current === text) return;
        tried.current = text;
        setError(null);
        const result = await receiveSlip(text, session);
        if (result.ok) return onOpened(result.value.id);
        setError(result.message);
    }, [receiveSlip, session, onOpened]);

    const submit = (e: FormEvent) => {
        e.preventDefault();
        tried.current = '';
        void read(code).then(() => setCode(''));
    };

    return (
        <Dialog title={say('Scan referral slip', 'रेफरल पर्ची स्कैन करें', 'संदर्भ चिठ्ठी स्कॅन करा')} onClose={onClose}>
            <div className="space-y-5">
                {camera ? (
                    <Camera
                        onRead={text => void read(text)}
                        onProblem={problem => {
                            setCamera(false);
                            setError(problem === 'REFUSED'
                                ? say('The camera is not allowed for this app. Allow it in the settings of this device.', 'इस ऐप को कैमरे की अनुमति नहीं है। डिवाइस की सेटिंग में अनुमति दें।', 'या ॲपला कॅमेऱ्याची परवानगी नाही. उपकरणाच्या सेटिंगमध्ये परवानगी द्या.')
                                : say('The camera could not be opened. Use a handheld scanner.', 'कैमरा नहीं खुला। हैंडहेल्ड स्कैनर का उपयोग करें।', 'कॅमेरा उघडला नाही. हँडहेल्ड स्कॅनर वापरा.'));
                        }}
                    />
                ) : hasCamera && (
                    <button type="button" onClick={() => { setError(null); tried.current = ''; setCamera(true); }} className="btn btn-primary">
                        {say('Open camera', 'कैमरा खोलें', 'कॅमेरा उघडा')}
                    </button>
                )}
                {error && <p role="alert" className="font-semibold text-red">{error}</p>}
                <form onSubmit={submit}>
                    <Field label={say('Code from a handheld scanner', 'हैंडहेल्ड स्कैनर से कोड', 'हँडहेल्ड स्कॅनरवरून कोड')} htmlFor="slip-code">
                        <div className="flex">
                            <input id="slip-code" value={code} onChange={e => setCode(e.target.value)} required autoComplete="off" autoCapitalize="off" spellCheck={false} className="input rounded-r-none" />
                            <button type="submit" className="btn rounded-l-none border-l-0">{say('Open', 'खोलें', 'उघडा')}</button>
                        </div>
                    </Field>
                </form>
            </div>
        </Dialog>
    );
}
