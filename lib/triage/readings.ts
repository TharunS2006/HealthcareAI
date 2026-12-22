/**
 * When a reading on its own deserves a mark beside it. The limits are the
 * triage rules' (lib/triage/model.ts), in one place so that the registration
 * form, a patient's record and the pre-arrival board mark the same numbers.
 */

import type { Vitals } from '@/types/patient';

export type Severity = 'critical' | 'caution' | undefined;

type Limit = { critical: (n: number) => boolean; caution: (n: number) => boolean };

const LIMITS = {
    spo2: { critical: n => n < 90, caution: n => n < 95 },
    pulse: { critical: n => n > 130 || n < 48, caution: n => n > 105 },
    systolic: { critical: n => n <= 85 || n >= 160, caution: n => n >= 140 },
    diastolic: { critical: n => n >= 100, caution: n => n >= 90 },
    breathing: { critical: n => n >= 36 || n <= 8, caution: n => n >= 27 },
    temperature: { critical: () => false, caution: n => n >= 102.5 },
    glucose: { critical: n => n <= 55 || n >= 280, caution: n => n >= 180 },
} satisfies Record<string, Limit>;

export function severityOf(reading: keyof typeof LIMITS, value: number | undefined): Severity {
    if (value === undefined || !Number.isFinite(value)) return undefined;
    const limit: Limit = LIMITS[reading];
    return limit.critical(value) ? 'critical' : limit.caution(value) ? 'caution' : undefined;
}

/** Of the two numbers of a blood pressure, the worse one decides. */
export function pressureSeverity(systolic: number | undefined, diastolic: number | undefined): Severity {
    const both = [severityOf('systolic', systolic), severityOf('diastolic', diastolic)];
    return both.includes('critical') ? 'critical' : both.includes('caution') ? 'caution' : undefined;
}

export function consciousnessSeverity(level: Vitals['consciousness'] | ''): Severity {
    return level === 'PAIN' || level === 'UNRESPONSIVE' ? 'critical' : level === 'VOICE' ? 'caution' : undefined;
}
