/**
 * The waiting-room screen: the token now with the doctor, and the next five.
 *
 * Everyone in the room reads it, so it shows a first name and initials beside
 * the token (maskedName) and never a priority: "Emergency" next to a name
 * would tell the room about someone's health. The order already reflects it.
 *
 * Marathi or Hindi is written large, with English beneath, whatever the
 * officer's own language: the room has both readers.
 */

'use client';

import { useEffect, useState } from 'react';
import StateEmblem from '@/components/brand/StateEmblem';
import { pauseIdleLock } from '@/lib/auth/idleLock';
import { shortName } from '@/lib/data/levels';
import { useSay } from '@/lib/hooks/useSay';
import { maskedName } from '@/lib/queue/stats';
import { clockTime, weekday } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import type { Facility, QueueEntry } from '@/types/facility';

const WORDS = {
    mr: { now: 'आता तपासणी सुरू', next: 'यानंतर', none: 'सध्या कोणी नाही', watch: 'आपला टोकन क्रमांक दिसल्यावर आत या.' },
    hi: { now: 'अभी जाँच में', next: 'इसके बाद', none: 'अभी कोई नहीं', watch: 'अपना टोकन नंबर दिखने पर अंदर आएँ।' },
};

export default function WaitingRoomScreen({ facility, serving, waiting, onClose }: {
    facility: Facility;
    serving: QueueEntry | null;
    waiting: QueueEntry[];
    onClose: () => void;
}) {
    const say = useSay();
    const language = useLanguageStore(s => s.language) === 'hi' ? 'hi' : 'mr';
    const words = WORDS[language];
    const [now, setNow] = useState(() => new Date());

    // The display is watched, not used, so it must not lock after the idle
    // limit. Leaving it (the button, or Esc) locks at once if the limit passed
    // meanwhile; see lib/auth/idleLock.ts.
    useEffect(() => {
        const resume = pauseIdleLock();
        const timer = setInterval(() => setNow(new Date()), 1000);
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        // In browser full screen, Esc is taken by the browser to leave full
        // screen and never reaches the page, so leaving full screen leaves
        // the display too, and one Esc does it.
        const onFullscreen = () => {
            if (!document.fullscreenElement) onClose();
        };
        window.addEventListener('keydown', onKey);
        document.addEventListener('fullscreenchange', onFullscreen);
        return () => {
            clearInterval(timer);
            window.removeEventListener('keydown', onKey);
            document.removeEventListener('fullscreenchange', onFullscreen);
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
            resume();
        };
        // onClose is made anew on every render of the page; the listeners need not be.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
        // Over the whole window, above the header and the assistant.
        <main className="on-bar fixed inset-0 z-[75] flex select-none flex-col overflow-y-auto bg-bar pb-[var(--sab)] pl-[var(--sal)] pr-[var(--sar)] pt-[var(--sat)] text-on-bar">
            <div className="grid h-2 shrink-0 grid-cols-3" aria-hidden="true">
                <span className="bg-saffron" />
                <span className="bg-[#fff]" />
                <span className="bg-flag-green" />
            </div>
            <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-2 bg-bar-dark px-5 py-4 lg:px-10">
                <h1 className="flex items-center gap-4 text-2xl text-on-bar lg:text-4xl">
                    <StateEmblem size={64} light />
                    {shortName(facility, language)}
                </h1>
                <p className="tnum text-3xl font-bold lg:text-4xl">
                    {clockTime(now, language)}
                    <span className="ml-4 text-xl font-normal">{weekday(now, language)}</span>
                </p>
            </header>

            <div className="grid flex-1 grid-cols-1 gap-5 p-5 lg:grid-cols-[3fr_2fr] lg:gap-8 lg:p-10">
                <section aria-live="polite" className="flex flex-col bg-page text-ink">
                    <h2 className="flex flex-wrap items-baseline justify-between gap-x-6 bg-saffron px-6 py-3 text-3xl text-bar-dark">
                        {words.now} <span lang="en" className="text-xl font-medium">Now with the doctor</span>
                    </h2>
                    <div className="flex flex-1 flex-col items-center justify-center px-6 py-8 text-center">
                        {serving ? (
                            <>
                                <p className="tnum text-[clamp(6rem,19vw,18rem)] font-bold leading-none text-brand">{serving.tokenNumber}</p>
                                <p className="mt-6 text-4xl font-semibold">{maskedName(serving.patientName)}</p>
                                {serving.roomNo && <p className="mt-2 text-2xl text-ink-2">{serving.roomNo}</p>}
                            </>
                        ) : (
                            <p className="text-4xl font-semibold text-ink-2">{words.none}</p>
                        )}
                    </div>
                </section>

                <section className="flex flex-col bg-page text-ink">
                    <h2 className="flex flex-wrap items-baseline justify-between gap-x-6 bg-brand-tint px-6 py-3 text-3xl text-brand">
                        {words.next} <span lang="en" className="text-xl font-medium">Next</span>
                    </h2>
                    <ol>
                        {waiting.slice(0, 5).map(entry => (
                            <li key={entry.id} className="flex items-baseline justify-between gap-6 border-t border-brand-line px-6 py-4">
                                <span className="tnum text-[3rem] font-bold leading-none text-brand">{entry.tokenNumber}</span>
                                <span className="truncate text-2xl">{maskedName(entry.patientName)}</span>
                            </li>
                        ))}
                    </ol>
                </section>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-4 bg-bar-dark px-5 py-3 text-xl lg:px-10">
                <p>{words.watch}</p>
                <button type="button" onClick={onClose} className="rounded border border-on-bar/60 px-4 py-1.5 text-base hover:bg-bar">{say('Close this screen (Esc)', 'यह स्क्रीन बंद करें (Esc)', 'हा पडदा बंद करा (Esc)')}</button>
            </footer>
        </main>
    );
}
