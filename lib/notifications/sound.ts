/**
 * Emergency alert tone — optional, and only ever for Emergency cases.
 *
 * Generated with the Web Audio API rather than shipped as an audio file, so it
 * works offline and in the APK with nothing to download. Browsers allow sound
 * only once the page has been touched (a tap, a click or a key). An alert that
 * arrives before that — on a page just reloaded and still locked, say — sounds
 * at the first touch instead; until then the lock screen, the toast and the
 * bell show it, and nothing can make it heard sooner short of a system
 * notification, which the app does not send.
 */

import type { NotificationRecord } from '@/types/referral';

const PREF_KEY = 'nalammesh-alert-sound';

let context: AudioContext | null = null;

export function alertSoundEnabled(): boolean {
    try {
        return localStorage.getItem(PREF_KEY) !== 'off';
    } catch {
        return true;
    }
}

export function setAlertSoundEnabled(on: boolean): void {
    try {
        localStorage.setItem(PREF_KEY, on ? 'on' : 'off');
    } catch {
        /* private mode: the preference lasts for this page only */
    }
}

/** The notifications that warrant a sound: an Emergency arriving or going unanswered. */
export function isAudibleAlert(n: Pick<NotificationRecord, 'priority' | 'type'>): boolean {
    return n.priority === 'EMERGENCY' && ['REFERRAL_RECEIVED', 'EMERGENCY_REMINDER', 'EMERGENCY_ESCALATION'].includes(n.type);
}

/** Has the page been touched yet? Browsers without the UserActivation API: assume so, and try. */
function pageTouched(): boolean {
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    return activation ? activation.hasBeenActive : true;
}

// The events that count as touching the page. A finger's pointerdown does not
// (its pointerup does), so each is checked against pageTouched() before the
// waiting alert sounds.
const TOUCH_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'keydown'] as const;
let waitingForTouch = false;

function onFirstTouch(): void {
    if (!pageTouched()) return;
    for (const type of TOUCH_EVENTS) window.removeEventListener(type, onFirstTouch, true);
    if (!waitingForTouch) return;
    waitingForTouch = false;
    playEmergencyAlert();
}

/** Sound once, at the first touch: however many alerts asked before it. */
function soundAtFirstTouch(): void {
    if (waitingForTouch) return;
    waitingForTouch = true;
    for (const type of TOUCH_EVENTS) window.addEventListener(type, onFirstTouch, { capture: true, passive: true });
}

/** Three short two-tone pulses, on a running context. */
function pulses(ctx: AudioContext): void {
    const start = ctx.currentTime + 0.02;
    for (let i = 0; i < 3; i++) {
        for (const [offset, freq] of [[0, 880], [0.14, 660]] as const) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'square';
            osc.frequency.value = freq;
            const t = start + i * 0.42 + offset;
            gain.gain.setValueAtTime(0.0001, t);
            gain.gain.exponentialRampToValueAtTime(0.18, t + 0.01);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
            osc.connect(gain).connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 0.14);
        }
    }
}

/**
 * Three short two-tone pulses — now, or at the first touch if the page has not
 * been touched yet or the browser will not start sound without one.
 */
export function playEmergencyAlert(): void {
    if (typeof window === 'undefined' || !alertSoundEnabled()) return;
    if (!pageTouched()) return soundAtFirstTouch();
    try {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        const ctx = (context = context ?? new Ctor());
        if (ctx.state === 'running') return pulses(ctx);
        // Suspended (or interrupted, on iOS): a resume the browser will not
        // allow yet stays pending, so give it a moment and then wait for a
        // touch — sounding once either way, never both.
        let settled = false;
        void ctx.resume().then(() => {
            if (settled || ctx.state !== 'running') return;
            settled = true;
            pulses(ctx);
        }, () => undefined);
        setTimeout(() => {
            if (settled) return;
            settled = true;
            soundAtFirstTouch();
        }, 1000);
    } catch {
        /* no audio device, or blocked — the visual alert stands */
    }
}
