/**
 * One vital sign, typed exactly as read off the instrument. Empty means not
 * measured: it is never replaced by a normal value. The words under it repeat
 * what the triage rules will make of the number (lib/triage/model.ts).
 */

'use client';

import { useId, type ReactNode } from 'react';
import { useSay } from '@/lib/hooks/useSay';
import type { Severity } from '@/lib/triage/readings';

export function SeverityNote({ severity }: { severity: Severity }) {
    const say = useSay();
    return (
        <p className={`mt-0.5 min-h-[1.125rem] text-xs ${severity === 'critical' ? 'font-semibold text-red' : 'text-ink-2'}`}>
            {severity === 'critical'
                ? say('Critical', 'गंभीर', 'गंभीर')
                : severity === 'caution'
                  ? say('Abnormal', 'असामान्य', 'असामान्य')
                  : ''}
        </p>
    );
}

export default function VitalInput({ label, unit, value, onChange, min, max, step, optional, severity }: {
    label: ReactNode;
    unit: string;
    value: string;
    onChange: (value: string) => void;
    min: number;
    max: number;
    step?: string;
    optional?: string;
    severity?: Severity;
}) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className="label">
                {label}
                {optional && <span className="font-normal text-ink-2"> ({optional})</span>}
            </label>
            <div className="relative">
                <input
                    id={id}
                    type="number"
                    inputMode="decimal"
                    min={min}
                    max={max}
                    step={step}
                    value={value}
                    onChange={e => onChange(e.target.value)}
                    className="input tnum pr-16"
                />
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-2">{unit}</span>
            </div>
            <SeverityNote severity={severity} />
        </div>
    );
}
