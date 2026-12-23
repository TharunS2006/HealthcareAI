/**
 * The time, corrected by the relay's clock.
 *
 * Record versions are times stamped on the device (./patientVersion.ts). A
 * tablet whose clock is a day or a year out stamps every edit with the wrong
 * time: ahead, its copies beat every honest edit; behind, its edits lose to
 * records they should replace. The relay tells a signed-in device its own time
 * with every catch-up, and from then on changes are stamped with the device's
 * clock plus the difference — remembered across restarts, so it still holds
 * while offline.
 *
 * Small differences are left alone (network delay looks like drift); beyond
 * CLOCK_TOLERANCE_MS the correction applies and `clockProblem()` says so, for
 * the screen to tell the worker their device's date is wrong.
 */

export const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
const KEY = 'nalammesh-clock-offset';

let offset: number | null = null;

function load(): number {
    if (offset !== null) return offset;
    offset = 0;
    try {
        const stored = Number(globalThis.localStorage?.getItem(KEY));
        if (Number.isFinite(stored)) offset = stored;
    } catch { /* no storage: this run only */ }
    return offset;
}

/** Called with the relay's `serverTime` whenever one arrives. */
export function noteServerTime(serverTime: unknown, deviceNow: number = Date.now()): void {
    if (typeof serverTime !== 'number' || !Number.isFinite(serverTime) || serverTime <= 0) return;
    const difference = serverTime - deviceNow;
    const next = Math.abs(difference) > CLOCK_TOLERANCE_MS ? difference : 0;
    if (next === load()) return;
    offset = next;
    try { globalThis.localStorage?.setItem(KEY, String(next)); } catch { /* private mode */ }
}

/** Now, on the relay's clock as best this device knows it. */
export function syncedNow(deviceNow: number = Date.now()): Date {
    return new Date(deviceNow + load());
}

/** The time of a change made now, as a record carries it (`updatedAt`, ISO). */
export function changeStamp(): string {
    return syncedNow().toISOString();
}

/** Milliseconds this device's clock is ahead (+) or behind (−) the relay's; 0 when within tolerance or never told. */
export function clockAheadMs(): number {
    return -load();
}

/**
 * A sentence for the screen when the device clock is wrong, or null. `say`
 * picks the language (sayNow on a device): this module also runs in the relay
 * and takes no screen code with it.
 */
export function clockProblem(say: (en: string, hi: string, mr: string) => string = en => en): string | null {
    const ahead = clockAheadMs();
    if (ahead === 0) return null;
    const minutes = Math.round(Math.abs(ahead) / 60000);
    const [n, en, hi, mr] = minutes >= 2880
        ? [Math.round(minutes / 1440), 'days', 'दिन', 'दिवस'] as const
        : minutes >= 120
            ? [Math.round(minutes / 60), 'hours', 'घंटे', 'तास'] as const
            : [minutes, 'minutes', 'मिनट', 'मिनिटे'] as const;
    return say(
        `This device’s clock is ${n} ${en} ${ahead > 0 ? 'ahead' : 'behind'}. Records are saved with the correct time. Set the date and time in the device settings.`,
        `इस डिवाइस की घड़ी ${n} ${hi} ${ahead > 0 ? 'आगे' : 'पीछे'} है। रिकॉर्ड सही समय के साथ सहेजे जा रहे हैं। डिवाइस की सेटिंग में तारीख और समय ठीक करें।`,
        `या उपकरणाचे घड्याळ ${n} ${mr} ${ahead > 0 ? 'पुढे' : 'मागे'} आहे. नोंदी योग्य वेळेसह जतन होत आहेत. उपकरणाच्या सेटिंगमध्ये तारीख व वेळ दुरुस्त करा.`,
    );
}

/** For tests. */
export function resetClockForTests(): void {
    offset = 0;
    try { globalThis.localStorage?.removeItem(KEY); } catch { /* none */ }
}
