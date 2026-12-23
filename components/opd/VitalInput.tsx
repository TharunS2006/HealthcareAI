/**
 * One vital sign, typed exactly as read off the instrument. Empty means not
 * measured: it is never replaced by a normal value. The words under it repeat
 * what the triage rules will make of the number (lib/triage/model.ts). Under an
 * empty one that needs equipment is a box for "could not be measured".
 */

'use client';

import { useId } from 'react';
import { useSay } from '@/lib/hooks/useSay';
import type { Severity } from '@/lib/triage/readings';

/** The line under a reading. As tall with a word in it as without, so that the boxes of a row stay level. */
const UNDER = 'mt-0.5 flex min-h-[1.5rem] items-center text-xs [@media(pointer:coarse)]:min-h-[2.25rem]';

export function SeverityNote({ severity }: { severity: Severity }) {
    const say = useSay();
    return (
        <p className={`${UNDER} ${severity === 'critical' ? 'font-semibold text-red' : 'text-ink-2'}`}>
            {severity === 'critical'
                ? say('Critical', 'गंभीर', 'गंभीर')
                : severity === 'caution'
                  ? say('Abnormal', 'असामान्य', 'असामान्य')
                  : ''}
        </p>
    );
}

export function NotMeasured({ of, checked, onChange }: { of: string; checked: boolean; onChange: (checked: boolean) => void }) {
    const say = useSay();
    return (
        <label className={`${UNDER} cursor-pointer gap-1.5`}>
            <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} className="h-4 w-4 shrink-0" />
            <span>{say('Could not be measured', 'मापा नहीं जा सका', 'मोजता आले नाही')}<span className="sr-only">: {of}</span></span>
        </label>
    );
}

export default function VitalInput({ label, unit, value, onChange, min, max, step, optional, severity, notMeasured, onNotMeasured }: {
    label: string;
    unit: string;
    value: string;
    onChange: (value: string) => void;
    min: number;
    max: number;
    step?: string;
    optional?: string;
    severity?: Severity;
    /** For a reading that needs equipment: the worker says that it could not be taken. */
    notMeasured?: boolean;
    onNotMeasured?: (checked: boolean) => void;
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
                    disabled={notMeasured}
                    onChange={e => onChange(e.target.value)}
                    className="input tnum pr-16"
                />
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-2">{unit}</span>
            </div>
            {onNotMeasured && value.trim() === ''
                ? <NotMeasured of={label} checked={Boolean(notMeasured)} onChange={onNotMeasured} />
                : <SeverityNote severity={severity} />}
        </div>
    );
}
