/**
 * Pre-Arrival Preparation Board — NalamMesh
 *
 * The receiving end of the offline-first chain. A record is captured on a device
 * with no network, held there, and uploaded to the district service the moment
 * connectivity returns. This screen is what the hospital opens: who is on the
 * way, how urgent, how long until they arrive, and — from the record itself —
 * what should already be set up when the ambulance doors open.
 *
 * Two things this page must never do:
 *
 *   - Show an empty board because the cloud could not be reached. An empty list
 *     and an unreachable service look identical to a nurse glancing at a screen,
 *     so the failure is stated in place of the list, with what to do instead.
 *   - Present a referral-only case as a complete one. When the patient record
 *     has not arrived yet the preparation list is thinner, and the card says so
 *     rather than letting the thinness read as "this patient is stable".
 */

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Sidebar from '@/components/shared/Sidebar';
import MobileMenu from '@/components/shared/MobileMenu';
import { firstFacilityId, useFacilities } from '@/lib/facilities/directory';
import { fetchIncoming, type IncomingCase } from '@/lib/sync/cloudRecords';
import { prepareFor, type ReadinessItem, type ReadinessReport } from '@/lib/care/equipment';
import { colourForPatient, colourForPriority, COLOUR_RANK } from '@/lib/care/priority';
import type { TriageStatus } from '@/types/patient';
import { useSession } from '@/lib/auth/session';
import { isDistrictWide } from '@/lib/auth/permissions';
import { STATUS_LABELS } from '@/lib/referrals/workflow';
import { arrivalEstimate, dispatchedAt } from '@/lib/referrals/eta';
import { useStaffText } from '@/components/shared/useStaffText';
import type { StaffTranslator } from '@/lib/i18n.staff';

/** How often the board re-asks the district service. */
const POLL_MS = 20_000;

type LoadState =
    | { kind: 'loading' }
    | { kind: 'ok'; cases: IncomingCase[]; at: number }
    | { kind: 'error'; reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session'; at: number };

/** Why the board is not live — text in lib/i18n.staff.ts under inc.reason.*. */
const REASON_KEY = {
    offline: 'inc.reason.offline',
    forbidden: 'inc.reason.forbidden',
    'no-session': 'inc.reason.no-session',
    unreachable: 'inc.reason.unreachable',
    timeout: 'inc.reason.timeout',
    error: 'inc.reason.error',
} as const;

/** Triage colour labels stay in English on every language: clinicians act on them. */
const COLOUR_STYLE: Record<TriageStatus, { bar: string; chip: string; label: string }> = {
    RED: { bar: 'bg-gov-red', chip: 'bg-gov-red-bg text-gov-red border-gov-red', label: 'RED — Emergency' },
    YELLOW: { bar: 'bg-gov-saffron-dark', chip: 'bg-gov-amber-bg text-gov-amber border-gov-amber', label: 'YELLOW — Urgent' },
    GREEN: { bar: 'bg-gov-green', chip: 'bg-gov-green-bg text-gov-green border-gov-green-border', label: 'GREEN — Stable' },
};

export default function IncomingPage() {
    const session = useSession();
    const tx = useStaffText();
    // A facility sees what is coming to it; only district roles pick another facility.
    const pinned = session?.facilityId && !isDistrictWide(session.role) ? session.facilityId : null;
    const facilities = useFacilities();
    // District roles start on the district hospital, where most referrals arrive.
    const [facilityId, setFacilityId] = useState(() => pinned ?? firstFacilityId('DH', facilities));
    useEffect(() => {
        if (pinned) setFacilityId(pinned);
    }, [pinned]);
    const [state, setState] = useState<LoadState>({ kind: 'loading' });
    // A slow tick so "arrives in 12 min" counts down without a manual refresh.
    const [now, setNow] = useState(() => Date.now());

    const facility = useMemo(
        () => facilities.find((f) => f.id === facilityId) ?? null,
        [facilities, facilityId]
    );

    const load = useCallback(async () => {
        const result = await fetchIncoming(facilityId);
        if (result.ok) setState({ kind: 'ok', cases: result.cases, at: Date.now() });
        else setState({ kind: 'error', reason: result.reason, at: Date.now() });
    }, [facilityId]);

    useEffect(() => {
        setState({ kind: 'loading' });
        void load();
        const poll = setInterval(() => void load(), POLL_MS);
        return () => clearInterval(poll);
    }, [load]);

    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30_000);
        return () => clearInterval(t);
    }, []);

    const cases = state.kind === 'ok' ? state.cases : [];

    return (
        <div className="flex bg-bg-page min-h-screen font-sans text-txt-primary">
            <Sidebar />

            <main className="flex-1 p-4 md:p-6 overflow-y-auto min-w-0">
                <MobileMenu />

                <div className="max-w-7xl mx-auto space-y-5">

                    {/* Header */}
                    <div className="flex flex-col lg:flex-row justify-between items-start lg:items-end gap-4">
                        <div>
                            <div className="flex items-center gap-2 mb-1">
                                <span className="w-2.5 h-2.5 rounded-full bg-gov-red animate-pulse" />
                                <span className="text-xs font-bold text-gov-red uppercase tracking-wider">
                                    {tx('inc.kicker')}
                                </span>
                            </div>
                            <h1 className="text-2xl md:text-3xl font-extrabold text-emerald-deep tracking-tight">
                                {tx('inc.title')}
                            </h1>
                            <p className="text-xs text-txt-secondary mt-1 max-w-3xl">
                                {tx('inc.intro')}
                            </p>
                        </div>

                        <div className="flex items-end gap-3">
                            <label className="block">
                                <span className="block text-[10px] font-bold uppercase tracking-wider text-txt-muted mb-1">
                                    {tx('inc.receiving')}
                                </span>
                                <select
                                    id="incoming-facility"
                                    value={facilityId}
                                    onChange={(e) => setFacilityId(e.target.value)}
                                    disabled={Boolean(pinned)}
                                    title={pinned ? tx('inc.ownFacility') : undefined}
                                    className="border border-border-subtle bg-white px-3 py-2 text-sm min-w-[230px] disabled:bg-slate-50"
                                >
                                    {facilities.map((f) => (
                                        <option key={f.id} value={f.id}>
                                            {f.name} ({f.type})
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <button onClick={() => void load()} className="gov-btn gov-btn-secondary text-sm">
                                {tx('common.refresh')}
                            </button>
                        </div>
                    </div>

                    {/* Connection line — always visible, so the board is never silently stale. */}
                    <ConnectionLine state={state} count={cases.length} />

                    {state.kind === 'error' && <CloudUnavailable reason={state.reason} />}

                    {state.kind === 'loading' && (
                        <div className="surface-card p-8 text-center text-sm text-txt-secondary">
                            {tx('inc.contacting')}
                        </div>
                    )}

                    {state.kind === 'ok' && cases.length === 0 && (
                        <div className="surface-card p-8 text-center">
                            <p className="text-sm font-bold text-emerald-deep">{tx('inc.noneEnRoute')}</p>
                            <p className="text-xs text-txt-secondary mt-1 max-w-xl mx-auto">
                                {tx('inc.noneExplain', { facility: facility?.name ?? tx('inc.thisFacility') })}
                            </p>
                        </div>
                    )}

                    {state.kind === 'ok' && cases.length > 0 && (
                        <div className="space-y-4">
                            {cases.map((c) => (
                                <CaseCard key={c.referral.id} incoming={c} facility={facility} now={now} />
                            ))}
                        </div>
                    )}
                </div>
            </main>
        </div>
    );
}

// ── header strip ─────────────────────────────────────────────────────────────

function ConnectionLine({ state, count }: { state: LoadState; count: number }) {
    const stamp = state.kind === 'loading' ? null : new Date(state.at).toLocaleTimeString();
    const ok = state.kind === 'ok';
    const tx = useStaffText();

    return (
        <div
            className={`flex flex-wrap items-center gap-x-4 gap-y-1 border px-3 py-2 text-xs ${
                ok ? 'bg-gov-blue-bg border-gov-blue-border text-gov-navy' : 'bg-gov-amber-bg border-gov-amber text-gov-amber'
            }`}
        >
            <span className="font-bold">
                {state.kind === 'loading'
                    ? tx('inc.checking')
                    : ok
                      ? tx('inc.enRoute', { n: count })
                      : tx('inc.notUpdating')}
            </span>
            {stamp && <span>{tx('inc.lastChecked', { time: stamp })}</span>}
            <span className="text-txt-muted">{tx('inc.autoRefresh')}</span>
        </div>
    );
}

function CloudUnavailable({ reason }: { reason: 'offline' | 'unreachable' | 'timeout' | 'error' | 'forbidden' | 'no-session' }) {
    const tx = useStaffText();
    return (
        <div className="border border-gov-red bg-gov-red-bg p-4">
            <p className="text-sm font-extrabold text-gov-red">
                {tx('inc.notLive')}
            </p>
            <p className="text-xs text-txt-primary mt-1">
                {tx(REASON_KEY[reason])} {tx('inc.mayMiss')}
            </p>
            <p className="text-xs text-txt-primary mt-2">
                <span className="font-bold">{tx('inc.whatToDo')}</span> {tx('inc.whatToDoText')}
            </p>
        </div>
    );
}

// ── one arriving patient ─────────────────────────────────────────────────────

function CaseCard({
    incoming,
    facility,
    now,
}: {
    incoming: IncomingCase;
    facility: { equipment: string[]; services: string[]; name: string } | null;
    now: number;
}) {
    const { referral, patient } = incoming;
    const tx = useStaffText();
    const colour: TriageStatus = patient
        ? worstOf(colourForPatient(patient), colourForPriority(referral.priority))
        : colourForPriority(referral.priority);
    const style = COLOUR_STYLE[colour];

    const report = prepareFor(referral, patient, facility);
    const eta = etaLabel(incoming, now, tx);

    return (
        <article className="surface-card overflow-hidden">
            <div className={`h-1.5 w-full ${style.bar}`} />

            <div className="p-4 md:p-5 space-y-4">
                {/* Identity and urgency */}
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-lg font-extrabold text-emerald-deep">
                                {referral.patientName || patient?.name || tx('inc.nameMissing')}
                            </h2>
                            <span className={`border px-2 py-0.5 text-[10px] font-extrabold ${style.chip}`}>
                                {style.label}
                            </span>
                            <span className="border border-border-subtle px-2 py-0.5 text-[10px] font-bold text-txt-secondary">
                                {tx.label('refStatus', referral.status, STATUS_LABELS[referral.status as keyof typeof STATUS_LABELS] ?? referral.status)}
                            </span>
                        </div>
                        <p className="text-xs text-txt-secondary mt-1">
                            {tx('inc.yrs', { age: referral.patientAge ?? patient?.age ?? '—' })} · {genderLabel(referral.patientGender ?? patient?.gender, tx)}
                            {' · '}{tx('inc.from', { facility: referral.fromFacilityName || referral.fromFacilityId })}
                            {referral.transportMode ? ` · ${tx.label('transport', referral.transportMode, referral.transportMode.replace('_', ' '))}` : ''}
                            {referral.ambulanceVehicleNo ? ` · ${referral.ambulanceVehicleNo}` : ''}
                        </p>
                    </div>

                    <div className="text-right">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-txt-muted">{tx('inc.arrival')}</div>
                        <div className="text-xl font-extrabold text-emerald-deep font-mono">{eta.headline}</div>
                        <div className="text-[10px] text-txt-muted">{eta.detail}</div>
                    </div>
                </div>

                {/* Clinical context */}
                {(referral.reason || referral.clinicalSummary) && (
                    <div className="border-l-2 border-border-subtle pl-3 space-y-1">
                        {referral.reason && (
                            <p className="text-sm text-txt-primary">{referral.reason}</p>
                        )}
                        {referral.clinicalSummary && (
                            <p className="text-xs text-txt-secondary font-mono">{referral.clinicalSummary}</p>
                        )}
                    </div>
                )}

                {/* The record itself */}
                {patient ? (
                    <PatientSnapshot patient={patient} />
                ) : (
                    <div className="border border-gov-amber bg-gov-amber-bg px-3 py-2 text-xs text-gov-amber">
                        <span className="font-extrabold">{tx('inc.recordMissingTitle')}</span>{' '}
                        {tx('inc.recordMissingText')}
                    </div>
                )}

                <ReadinessList report={report} facilityName={facility?.name} />
            </div>
        </article>
    );
}

function worstOf(a: TriageStatus, b: TriageStatus): TriageStatus {
    return COLOUR_RANK[b] < COLOUR_RANK[a] ? b : a;
}

function genderLabel(g: string | undefined, tx: StaffTranslator): string {
    if (g === 'F') return tx('common.female');
    if (g === 'M') return tx('common.male');
    if (g === 'O') return tx('common.other');
    return tx('inc.sexMissing');
}

/**
 * When the patient is expected.
 *
 * The estimate is the sender's, entered at dispatch, so it counts down from the
 * dispatch time (lib/referrals/eta.ts) — not from when the referral was raised,
 * which would show "Due now" while the patient is still being loaded. With no
 * dispatch time on record the card says the ETA is not recorded rather than
 * showing a countdown it cannot know.
 */
function etaLabel(incoming: IncomingCase, now: number, tx: StaffTranslator): { headline: string; detail: string } {
    const { referral } = incoming;
    const estimate = arrivalEstimate(dispatchedAt(referral), referral.etaMinutes ?? incoming.eta_minutes, now);

    if (estimate.kind === 'NOT_DISPATCHED') {
        const raisedAt = incoming.raised_at ? new Date(incoming.raised_at).getTime() : NaN;
        const raisedMin = Number.isFinite(raisedAt) ? Math.max(0, Math.floor((now - raisedAt) / 60_000)) : null;
        const referred = raisedMin === null
            ? tx('inc.refTimeMissing')
            : raisedMin < 60
              ? tx('inc.referredMinAgo', { n: raisedMin })
              : tx('inc.referredHmAgo', { h: Math.floor(raisedMin / 60), m: raisedMin % 60 });
        return {
            headline: tx('inc.etaNotRecorded'),
            detail: estimate.estimateMin === null
                ? tx('inc.notDispatched', { elapsed: referred })
                : tx('inc.estimateNoDispatchTime', { n: estimate.estimateMin, elapsed: referred }),
        };
    }

    const since = estimate.sinceDispatchMin;
    const dispatched = since < 60
        ? tx('inc.dispatchedMinAgo', { n: since })
        : tx('inc.dispatchedHmAgo', { h: Math.floor(since / 60), m: since % 60 });
    if (estimate.kind === 'NO_ESTIMATE') {
        return { headline: tx('inc.etaNotRecorded'), detail: tx('inc.noEstimate', { elapsed: dispatched }) };
    }
    if (estimate.kind === 'PASSED') {
        return { headline: tx('inc.dueNow'), detail: tx('inc.estimatePassed', { n: estimate.overByMin, elapsed: dispatched }) };
    }
    return { headline: tx('inc.minShort', { n: estimate.remainingMin }), detail: tx('inc.ofEstimate', { n: estimate.estimateMin, elapsed: dispatched }) };
}

// ── the record, at a glance ──────────────────────────────────────────────────

function PatientSnapshot({ patient }: { patient: NonNullable<IncomingCase['patient']> }) {
    const v = patient.vitals ?? ({} as NonNullable<IncomingCase['patient']>['vitals']);
    const tx = useStaffText();
    const bp = v.bloodPressure ? `${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}` : null;

    // Vital-sign labels stay in English on every language (clinical readings).
    const fields: Array<[string, string | null]> = [
        // 0 is how a reading that was not taken is stored — show it as missing.
        ['SpO₂', typeof v.spo2 === 'number' && v.spo2 > 0 ? `${v.spo2}%` : null],
        ['Pulse', typeof v.heartRate === 'number' && v.heartRate > 0 ? `${v.heartRate}/min` : null],
        ['BP', bp ? `${bp} mmHg` : null],
        ['Temp', typeof v.temperature === 'number' ? `${v.temperature}°F` : null],
        ['Resp', typeof v.respiratoryRate === 'number' ? `${v.respiratoryRate}/min` : null],
        ['Glucose', typeof v.bloodGlucose === 'number' ? `${v.bloodGlucose} mg/dL` : null],
        ['Consciousness', v.consciousness ?? null],
        ['Gestation', typeof v.gestationalWeeks === 'number' ? `${v.gestationalWeeks} weeks` : null],
    ];
    const recorded = fields.filter(([, value]) => value !== null);

    return (
        <div className="space-y-2">
            <div className="flex items-baseline gap-2">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-txt-muted">
                    {tx('inc.recordReceived')}
                </h3>
                {patient.abhaId && (
                    <span className="font-mono text-[10px] text-txt-muted">ABHA {patient.abhaId}</span>
                )}
            </div>

            {recorded.length === 0 ? (
                <p className="text-xs text-gov-amber">{tx('inc.noVitals')}</p>
            ) : (
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2">
                    {recorded.map(([label, value]) => (
                        <div key={label} className="border border-border-subtle px-2 py-1.5">
                            <dt className="text-[10px] uppercase tracking-wider text-txt-muted">{label}</dt>
                            <dd className="text-sm font-bold text-txt-primary font-mono">{value}</dd>
                        </div>
                    ))}
                </dl>
            )}

            {(patient.highRiskFlags?.length ?? 0) > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] font-extrabold uppercase tracking-wider text-txt-muted">
                        {tx('inc.registeredRisk')}
                    </span>
                    {patient.highRiskFlags!.map((flag, i) => (
                        <span
                            key={`${flag.type}-${i}`}
                            className="border border-gov-amber bg-gov-amber-bg px-2 py-0.5 text-[10px] font-bold text-gov-amber"
                        >
                            {flag.type.replace(/_/g, ' ')} · {flag.severity}
                        </span>
                    ))}
                </div>
            )}

            {v.injuryType && (
                <p className="text-xs text-txt-secondary">
                    <span className="font-bold text-txt-primary">{tx('inc.recordedComplaint')}</span>
                    {v.injuryType}
                </p>
            )}
        </div>
    );
}

// ── readiness checklist ──────────────────────────────────────────────────────

const STATE_STYLE = {
    READY: { chip: 'bg-gov-green-bg text-gov-green border-gov-green-border', text: 'inc.state.READY' },
    GAP: { chip: 'bg-gov-red-bg text-gov-red border-gov-red', text: 'inc.state.GAP' },
    UNKNOWN: { chip: 'bg-gov-amber-bg text-gov-amber border-gov-amber', text: 'inc.state.UNKNOWN' },
} as const satisfies Record<ReadinessItem['state'], { chip: string; text: string }>;

function ReadinessList({ report, facilityName }: { report: ReadinessReport; facilityName?: string }) {
    const tx = useStaffText();
    if (report.items.length === 0) {
        return (
            <div className="border border-border-subtle bg-bg-surface-hover px-3 py-2 text-xs text-txt-secondary">
                {/* Clinical guidance — stays in English on every language. */}
                <span className="font-bold text-txt-primary">No special preparation indicated.</span>{' '}
                Nothing in this referral or record meets a readiness threshold. Receive as a routine arrival.
            </div>
        );
    }

    const immediate = report.items.filter((i) => i.need.urgency === 'IMMEDIATE');
    const onArrival = report.items.filter((i) => i.need.urgency === 'ON_ARRIVAL');

    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-txt-muted">
                    {tx('inc.prepareBefore')}
                </h3>
                <div className="flex flex-wrap gap-2 text-[10px] font-bold">
                    {report.gaps > 0 && (
                        <span className="border border-gov-red bg-gov-red-bg px-2 py-0.5 text-gov-red">
                            {tx('inc.gapsAt', { n: report.gaps, facility: facilityName ?? tx('inc.thisFacility') })}
                        </span>
                    )}
                    {report.unknowns > 0 && (
                        <span className="border border-gov-amber bg-gov-amber-bg px-2 py-0.5 text-gov-amber">
                            {tx('inc.unknowns', { n: report.unknowns })}
                        </span>
                    )}
                </div>
            </div>

            {report.fromReferralOnly && (
                <p className="text-[11px] text-gov-amber">
                    {tx('inc.fromReferralOnly')}
                </p>
            )}

            <NeedGroup title={tx('inc.immediately')} items={immediate} />
            <NeedGroup title={tx('inc.onArrival')} items={onArrival} />

            {report.gaps > 0 && (
                <p className="text-[11px] text-txt-secondary">
                    {tx('inc.gapNote')}
                </p>
            )}
        </div>
    );
}

function NeedGroup({ title, items }: { title: string; items: ReadinessItem[] }) {
    const tx = useStaffText();
    if (items.length === 0) return null;
    return (
        <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-txt-muted mb-1">{title}</p>
            <ul className="divide-y divide-border-subtle border border-border-subtle">
                {items.map(({ need, state, matchedOn }) => (
                    // need.label and need.reason come from lib/care/equipment — clinical, English on every language.
                    <li key={need.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2">
                        <div className="min-w-0">
                            <p className="text-sm font-bold text-txt-primary">{need.label}</p>
                            <p className="text-[11px] text-txt-secondary">{need.reason}</p>
                            {matchedOn && (
                                <p className="text-[10px] text-txt-muted font-mono mt-0.5">{tx('inc.onRecord', { text: matchedOn })}</p>
                            )}
                        </div>
                        <span className={`shrink-0 border px-2 py-0.5 text-[10px] font-extrabold ${STATE_STYLE[state].chip}`}>
                            {tx(STATE_STYLE[state].text)}
                        </span>
                    </li>
                ))}
            </ul>
        </div>
    );
}
