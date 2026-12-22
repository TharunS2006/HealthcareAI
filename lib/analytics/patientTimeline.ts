/**
 * What happened to a patient, as it was recorded: registration, visits, every
 * step of a referral, lab orders and results, in time order.
 *
 * The record screen used to draw the same five steps for every patient, at
 * fixed offsets from registration: "analysis completed" one minute later,
 * "synced via mesh" at two, "Transport assigned" by a "Command Center" at
 * three, "handover" at fifteen. None of those had happened; on a record a
 * clinician acts from, they read as facts. Every entry here is something a
 * person or the referral workflow actually wrote down, with who and when.
 * scripts/verify-metrics.mts checks it.
 */

import { actionWord, noteText } from '@/lib/referrals/words';
import { centreLabel } from '@/lib/utils/facilityName';
import type { Language } from '@/stores/languageStore';
import type { DiagnosticOrder } from '@/types/facility';
import type { Patient, ReferralRecord, TriageStatus } from '@/types/patient';
import type { ReferralEvent } from '@/types/referral';
import { testName } from '@/lib/lab/tests';
import { remarks } from '@/lib/utils/sentences';

export interface TimelineEntry {
    at: Date;
    kind: 'REGISTERED' | 'VISIT' | 'REFERRAL' | 'LAB_ORDER' | 'LAB_RESULT';
    title: string;
    detail?: string;
    actor?: string;
    /** Something went wrong: a refusal, no answer, or an abnormal result. */
    alarm?: boolean;
}

const when = (v: Date | string | undefined): Date | null => {
    if (v === undefined || v === null) return null;
    const d = new Date(v);
    return Number.isFinite(d.getTime()) ? d : null;
};

/** "Accepted by CHC Sakur": a step, and the centre of whoever took it. */
function stepAt(e: ReferralEvent, language: Language): string | null {
    if (!e.actor?.facilityId) return null;
    const at = centreLabel(e.actor.facilityId, e.actor.facilityName ?? '', language);
    const say = (en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);
    switch (e.action) {
        case 'OPEN': return say(`Referral received at ${at}`, `${at} पर रेफरल प्राप्त`, `${at} येथे संदर्भ प्राप्त`);
        case 'ACKNOWLEDGE': return say(`Referral acknowledged by ${at}`, `${at} ने रेफरल की पावती दी`, `${at}ने संदर्भाची पोच दिली`);
        case 'ACCEPT': return say(`Referral accepted by ${at}`, `${at} ने रेफरल स्वीकार किया`, `${at}ने संदर्भ स्वीकारला`);
        case 'REJECT': return say(`Referral rejected by ${at}`, `${at} ने रेफरल अस्वीकार किया`, `${at}ने संदर्भ नाकारला`);
        case 'DISPATCH': return say(`Departed from ${at}`, `${at} से रवाना`, `${at} येथून रवाना`);
        case 'MARK_ARRIVED': return say(`Arrived at ${at}`, `${at} पहुँचे`, `${at} येथे पोहोचले`);
        case 'ADMIT': return say(`Admitted at ${at}`, `${at} में भर्ती`, `${at} येथे दाखल`);
        case 'DISCHARGE': return say(`Discharged from ${at}`, `${at} से छुट्टी`, `${at} येथून डिस्चार्ज`);
        default: return null;
    }
}

export function patientTimeline(
    patient: Patient,
    referrals: readonly ReferralRecord[],
    diagnostics: readonly (Pick<DiagnosticOrder, 'patientId' | 'testName' | 'orderedAt' | 'orderedBy' | 'facilityName' | 'completedAt' | 'resultSummary' | 'isAbnormal'> & Partial<Pick<DiagnosticOrder, 'facilityId'>>)[] = [],
    language: Language = 'en',
): TimelineEntry[] {
    const say = (en: string, hi: string, mr: string) => (language === 'hi' ? hi : language === 'mr' ? mr : en);
    const out: TimelineEntry[] = [];
    // Some records keep the post with the name, "Sunita Gunjal (ANM)", and some only the name.
    const push = (at: Date | null, entry: Omit<TimelineEntry, 'at'>) => {
        if (at) out.push({ at, ...entry, actor: entry.actor?.replace(/ \([^()]*\)$/, '') });
    };
    const triaged = (level: TriageStatus | undefined) => {
        if (!level) return '';
        const word = { RED: say('emergency', 'आपातकालीन', 'आपत्कालीन'), YELLOW: say('urgent', 'तत्काल', 'तातडीचे'), GREEN: say('routine', 'सामान्य', 'सामान्य') }[level];
        return `${say('Triage', 'ट्राइएज', 'ट्राइएज')}: ${word}`;
    };

    push(when(patient.timestamp), {
        kind: 'REGISTERED',
        title: say('Registered', 'पंजीकरण हुआ', 'नोंदणी झाली'),
        detail: triaged(patient.triageStatus) || undefined,
        actor: patient.chw_name,
    });

    for (const v of patient.visits ?? []) {
        const place = centreLabel(v.facilityId, v.facilityName, language);
        push(when(v.date), {
            kind: 'VISIT',
            title: say(`Consultation at ${place}`, `${place} पर परामर्श`, `${place} येथे तपासणी`),
            detail: remarks([v.chiefComplaint, triaged(v.triageStatus), v.diagnosis && say(`Diagnosis: ${v.diagnosis}`, `निदान: ${v.diagnosis}`, `निदान: ${v.diagnosis}`)], language) || undefined,
            actor: v.attendingStaff,
        });
    }

    for (const r of referrals.filter(x => x.patientId === patient.id)) {
        const from = centreLabel(r.fromFacilityId, r.fromFacilityName, language);
        const to = centreLabel(r.toFacilityId, r.toFacilityName, language);
        const route = say(`${from} to ${to}`, `${from} से ${to}`, `${from} ते ${to}`);
        const titled = (action: Parameters<typeof actionWord>[0]) =>
            action === 'CREATE' ? actionWord(action, language) : `${say('Referral', 'रेफरल', 'संदर्भ')}: ${actionWord(action, language)}`;
        if (r.timeline?.length) {
            // Where it was first sent. A rejected referral may have gone somewhere else since.
            const first = r.routeHistory?.[0];
            const asked = first ? centreLabel(first.facilityId, first.facilityName, language) : to;
            const made = when(r.timeline.find(e => e.action === 'CREATE')?.at);
            for (const e of r.timeline) {
                // Made and sent in the same few minutes is one step to whoever reads the record.
                if (e.action === 'SEND' && made && (when(e.at)?.getTime() ?? 0) - made.getTime() < 300_000) continue;
                push(when(e.at), {
                    kind: 'REFERRAL',
                    title: e.action === 'CREATE'
                        ? say(`Referred from ${from} to ${asked}`, `${from} से ${asked} को रेफर`, `${from}कडून ${asked}कडे संदर्भित`)
                        : stepAt(e, language) ?? titled(e.action),
                    detail: noteText(e, language) || undefined,
                    actor: e.actor?.name,
                    alarm: e.action === 'REJECT' || e.action === 'EMERGENCY_ESCALATION',
                });
            }
        } else {
            // A referral from before the event log: its own timestamps are all there is.
            const step = (at: Date | string | undefined, action: Parameters<typeof actionWord>[0], more: Partial<TimelineEntry> = {}) =>
                push(when(at), { kind: 'REFERRAL', title: titled(action), detail: route, ...more });
            step(r.referredAt, 'CREATE', { detail: remarks([route, r.reason], language), actor: r.referredBy });
            step(r.acceptedAt, 'ACCEPT');
            step(r.rejectedAt, 'REJECT', { alarm: true });
            step(r.arrivedAt, 'MARK_ARRIVED');
            step(r.admittedAt, 'ADMIT');
            step(r.dischargedAt, 'DISCHARGE');
        }
    }

    for (const d of diagnostics.filter(x => x.patientId === patient.id)) {
        push(when(d.orderedAt), {
            kind: 'LAB_ORDER',
            title: say(`Lab test ordered: ${testName(d.testName, language)}`, `लैब जाँच मँगाई: ${testName(d.testName, language)}`, `प्रयोगशाळा तपासणी सांगितली: ${testName(d.testName, language)}`),
            detail: centreLabel(d.facilityId, d.facilityName, language),
            actor: d.orderedBy,
        });
        if (d.resultSummary) {
            push(when(d.completedAt), {
                kind: 'LAB_RESULT',
                title: d.isAbnormal
                    ? say(`Lab result, abnormal: ${testName(d.testName, language)}`, `लैब परिणाम, असामान्य: ${testName(d.testName, language)}`, `तपासणीचा निकाल, असामान्य: ${testName(d.testName, language)}`)
                    : say(`Lab result: ${testName(d.testName, language)}`, `लैब परिणाम: ${testName(d.testName, language)}`, `तपासणीचा निकाल: ${testName(d.testName, language)}`),
                detail: d.resultSummary,
                alarm: d.isAbnormal,
            });
        }
    }

    return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}
