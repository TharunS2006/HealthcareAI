/**
 * The vital signs that were taken, side by side, with the ones the triage
 * rules worry about marked in words as well as in red. A reading nobody took
 * is left out, not shown as zero.
 */

'use client';

import { useSay } from '@/lib/hooks/useSay';
import { consciousnessSeverity, pressureSeverity, severityOf, type Severity } from '@/lib/triage/readings';
import type { Vitals } from '@/types/patient';

export default function Readings({ vitals, className = '' }: { vitals: Vitals | undefined; className?: string }) {
    const say = useSay();
    const v = vitals ?? ({} as Vitals);
    const taken: { label: string; value: string; severity?: Severity }[] = [];
    const add = (label: string, value: string | false | undefined, severity?: Severity) => {
        if (value) taken.push({ label, value, severity });
    };

    // 0 is how a reading nobody took is stored.
    add('SpO2', v.spo2 > 0 && `${v.spo2}%`, severityOf('spo2', v.spo2));
    add(say('Pulse', 'नाड़ी', 'नाडी'), v.heartRate > 0 && String(v.heartRate), severityOf('pulse', v.heartRate));
    add(say('Blood pressure', 'रक्तचाप', 'रक्तदाब'), v.bloodPressure && `${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}`, pressureSeverity(v.bloodPressure?.systolic, v.bloodPressure?.diastolic));
    add(say('Respiratory rate', 'श्वसन दर', 'श्वसन दर'), !!v.respiratoryRate && String(v.respiratoryRate), severityOf('breathing', v.respiratoryRate));
    add(say('Temperature', 'तापमान', 'तापमान'), !!v.temperature && `${v.temperature}°F`, severityOf('temperature', v.temperature));
    add(say('Blood sugar', 'रक्त शर्करा', 'रक्तातील साखर'), !!v.bloodGlucose && `${v.bloodGlucose} mg/dL`, severityOf('glucose', v.bloodGlucose));
    add(say('Consciousness', 'चेतना', 'शुद्ध'), v.consciousness && {
        ALERT: say('Alert', 'सजग', 'सजग'),
        VOICE: say('Voice', 'आवाज़', 'आवाज'),
        PAIN: say('Pain', 'दर्द', 'वेदना'),
        UNRESPONSIVE: say('Unresponsive', 'बेहोश', 'बेशुद्ध'),
    }[v.consciousness], consciousnessSeverity(v.consciousness));
    add(say('Pregnant', 'गर्भवती', 'गरोदर'), !!v.gestationalWeeks && say(`${v.gestationalWeeks} weeks`, `${v.gestationalWeeks} सप्ताह`, `${v.gestationalWeeks} आठवडे`));

    if (taken.length === 0) return <p className={`text-ink-2 ${className}`}>{say('No vital signs recorded.', 'जीवन संकेत दर्ज नहीं।', 'जीवनचिन्हांची नोंद नाही.')}</p>;

    return (
        <div className={`readings ${className}`}>
            <dl data-count={taken.length}>
                {taken.map(({ label, value, severity }) => (
                    <div key={label} className={severity === 'critical' ? 'bg-red-tint' : severity ? 'bg-yellow-tint' : ''}>
                        <dt className="text-sm text-ink-2">{label}</dt>
                        <dd className={`tnum whitespace-nowrap text-lg font-semibold leading-snug ${severity === 'critical' ? 'text-red' : ''}`}>{value}</dd>
                        {severity && (
                            <dd className={`text-xs ${severity === 'critical' ? 'font-semibold text-red' : 'text-ink-2'}`}>
                                {severity === 'critical' ? say('Critical', 'गंभीर', 'गंभीर') : say('Abnormal', 'असामान्य', 'असामान्य')}
                            </dd>
                        )}
                    </div>
                ))}
            </dl>
        </div>
    );
}
