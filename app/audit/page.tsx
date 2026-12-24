/**
 * The audit trail, for the District Health Officer and the Super Admin: every
 * action recorded on this device, with who took it, where and when, and what
 * it changed (lib/db.ts, logAudit). It is read-only. Referral steps that came
 * from other devices are here too, under whoever took them.
 *
 * The second list is the district service's own: every request it answered or
 * refused for patient records, under the person their session token names.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import { Segmented, Tabs } from '@/components/ui/Choice';
import { Empty, Notice, Page, PageHead, Section } from '@/components/ui/Page';
import { AUDIT_KINDS, auditAction, auditDetail, auditKind, type AuditKind } from '@/lib/audit/words';
import { can, isStaffRole } from '@/lib/auth/permissions';
import { roleName } from '@/lib/auth/roleNames';
import { useSession } from '@/lib/auth/session';
import { reportingBaseUrl } from '@/lib/cloudEndpoint';
import { getAuditLog } from '@/lib/db';
import { useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { fetchAccessLog, type AccessLogEntry, type AccessLogResult } from '@/lib/sync/cloudRecords';
import { centreLabel } from '@/lib/utils/facilityName';
import { dateTime } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import type { AuditLogEntry } from '@/types/facility';

const PAGE = 50;

export default function AuditPage() {
    const say = useSay();
    const session = useSession();
    const [view, setView] = useState<'DEVICE' | 'SERVICE'>('DEVICE');
    if (!session || !can(session.role, 'audit:view')) return null;

    return (
        <Page>
            <PageHead
                title={say('Audit trail', 'ऑडिट ट्रेल', 'ऑडिट ट्रेल')}
                note={say('Read-only record of actions and access.', 'कार्यों और एक्सेस का रिकॉर्ड, केवल पढ़ने के लिए।', 'कृती आणि प्रवेशाची नोंद, फक्त वाचनासाठी.')}
            />
            <Tabs
                label={say('Log', 'लॉग', 'लॉग')}
                value={view}
                onChange={setView}
                options={[
                    { value: 'DEVICE', label: say('Activity log', 'गतिविधि लॉग', 'कृती लॉग') },
                    { value: 'SERVICE', label: say('Record access log', 'रिकॉर्ड एक्सेस लॉग', 'नोंदी प्रवेश लॉग') },
                ]}
            />
            {view === 'DEVICE' ? <DeviceLog /> : <ServiceLog />}
        </Page>
    );
}

// ── what was done, from this device's log ───────────────────────────────────

function DeviceLog() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const facilities = useFacilities();
    const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
    const [kind, setKind] = useState<AuditKind | 'ALL'>('ALL');
    const [centre, setCentre] = useState('ALL');
    const [shown, setShown] = useState(PAGE);

    useEffect(() => {
        let alive = true;
        getAuditLog(500).then(rows => alive && setEntries(rows), () => alive && setEntries([]));
        return () => { alive = false; };
    }, []);

    const found = useMemo(
        () => (entries ?? []).filter(e => (kind === 'ALL' || e.entityType === kind) && (centre === 'ALL' || e.actorFacilityId === centre)),
        [entries, kind, centre]
    );
    const kinds = AUDIT_KINDS.filter(k => entries?.some(e => e.entityType === k));
    const label = say('Actions recorded on this device', 'इस डिवाइस पर दर्ज कार्य', 'या उपकरणावर नोंदवलेल्या कृती');

    if (!entries) return <Section main title={label} className="mt-5"><Empty>{say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</Empty></Section>;
    return (
        <>
            <div className="filters joined mb-5 flex flex-wrap items-end gap-4">
                <label className="w-full sm:w-56">
                    <span className="label">{say('Category', 'श्रेणी', 'प्रकार')}</span>
                    <select value={kind} onChange={e => { setKind(e.target.value as AuditKind | 'ALL'); setShown(PAGE); }} className="input">
                        <option value="ALL">{say('All', 'सभी', 'सर्व')}</option>
                        {kinds.map(k => <option key={k} value={k}>{auditKind(k, language)}</option>)}
                    </select>
                </label>
                <label className="w-full sm:w-56">
                    <span className="label">{say('Facility', 'केंद्र', 'संस्था')}</span>
                    <select value={centre} onChange={e => { setCentre(e.target.value); setShown(PAGE); }} className="input">
                        <option value="ALL">{say('All facilities', 'सभी केंद्र', 'सर्व संस्था')}</option>
                        {facilities.map(f => <option key={f.id} value={f.id}>{centreLabel(f.id, f.name, language)}</option>)}
                    </select>
                </label>
            </div>

            <Section main title={label} aside={<span role="status">{say(`Total: ${found.length}`, `कुल: ${found.length}`, `एकूण: ${found.length}`)}</span>}>
                {found.length === 0 ? (
                    <Empty>{entries.length === 0
                        ? say('No entries.', 'कोई प्रविष्टि नहीं।', 'नोंदी नाहीत.')
                        : say('No matching entries.', 'कोई मिलती प्रविष्टि नहीं।', 'जुळणाऱ्या नोंदी नाहीत.')}</Empty>
                ) : (
                    <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
                        <table className="table table-stack">
                            <thead>
                                <tr>
                                    <th scope="col">{say('Date and time', 'दिनांक व समय', 'दिनांक व वेळ')}</th>
                                    <th scope="col">{say('Action', 'कार्रवाई', 'कृती')}</th>
                                    <th scope="col" className="min-w-[11rem]">{say('User', 'उपयोगकर्ता', 'वापरकर्ता')}</th>
                                    <th scope="col">{say('Particulars', 'विवरण', 'तपशील')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {found.slice(0, shown).map(e => {
                                    const who = (
                                        <>
                                            {e.actorId === 'system' ? say('System', 'सिस्टम', 'सिस्टम') : e.actorName ?? e.actorId}
                                            {isStaffRole(e.actorRole) && (
                                                <span className="block text-sm text-ink-2">
                                                    {roleName(e.actorRole, language)}{e.actorFacilityId ? `, ${centreLabel(e.actorFacilityId, e.actorFacilityId, language)}` : ''}
                                                </span>
                                            )}
                                        </>
                                    );
                                    const details = (
                                        <>
                                            {auditDetail(e, language)}
                                            {/* A sign-in names only the person, who is already in the row. */}
                                            {e.entityId !== e.actorId && <span className="block break-all text-xs text-ink-3">{e.entityId}</span>}
                                        </>
                                    );
                                    return (
                                        <tr key={e.id}>
                                            <td className="max-sm:text-sm max-sm:text-ink-2 sm:whitespace-nowrap">{dateTime(e.timestamp, language)}</td>
                                            <td className="font-medium">{auditAction(e, language)}</td>
                                            <td className="max-sm:mt-1">{who}</td>
                                            <td className="text-ink-2 max-sm:mt-1 max-sm:text-sm">{details}</td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
                {found.length > shown && (
                    <button type="button" onClick={() => setShown(shown + PAGE)} className="btn mt-4">{say('Show earlier entries', 'पुरानी प्रविष्टियाँ दिखाएँ', 'आधीच्या नोंदी दाखवा')}</button>
                )}
            </Section>
        </>
    );
}

// ── who read patient records, from the district service's log ───────────────

type Failure = Extract<AccessLogResult, { ok: false }>['reason'];
type LogState = { kind: 'loading' } | { kind: 'ok'; entries: AccessLogEntry[] } | { kind: 'error'; reason: Failure };

function ServiceLog() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [state, setState] = useState<LogState>({ kind: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const [only, setOnly] = useState<'ALL' | 'REFUSED'>('ALL');

    useEffect(() => {
        let alive = true;
        void fetchAccessLog(200).then(result => {
            if (alive) setState(result.ok ? { kind: 'ok', entries: result.entries } : { kind: 'error', reason: result.reason });
        });
        return () => { alive = false; };
    }, [attempt]);

    const why: Record<Failure, string> = {
        offline: say('This device is offline.', 'यह डिवाइस ऑफ़लाइन है।', 'हे उपकरण ऑफलाइन आहे.'),
        unreachable: say(`No response from ${reportingBaseUrl()}.`, `${reportingBaseUrl()} से कोई उत्तर नहीं।`, `${reportingBaseUrl()} कडून उत्तर नाही.`),
        timeout: say('The district service did not respond in time.', 'जिला सेवा से समय पर उत्तर नहीं मिला।', 'जिल्हा सेवेकडून वेळेत उत्तर मिळाले नाही.'),
        forbidden: say('Access not permitted for this role.', 'इस भूमिका को पहुँच की अनुमति नहीं।', 'या भूमिकेला प्रवेशाची परवानगी नाही.'),
        'no-session': say('Available after sign-in with a network connection.', 'नेटवर्क के साथ साइन इन करने पर उपलब्ध।', 'नेटवर्कसह साइन इन केल्यावर उपलब्ध.'),
        error: say('The district service returned an error.', 'जिला सेवा में त्रुटि है।', 'जिल्हा सेवेत त्रुटी आहे.'),
    };
    const outcome = (status: number) =>
        status < 300 ? say('Permitted', 'अनुमति दी गई', 'परवानगी दिली')
            : status === 401 ? say('Not signed in', 'साइन इन नहीं', 'साइन इन नाही')
                : status === 403 ? say('Denied', 'अस्वीकृत', 'नाकारले')
                    : status === 413 ? say('Too large', 'बहुत बड़ा', 'खूप मोठे')
                        : status < 500 ? say('Rejected', 'स्वीकार नहीं हुआ', 'स्वीकारले नाही')
                            : say('Service error', 'सेवा में त्रुटि', 'सेवेत त्रुटी');

    const entries = state.kind === 'ok' ? state.entries.filter(e => only === 'ALL' || e.status >= 400) : [];
    return (
        <>
            <div className="filters joined mb-5 flex flex-wrap items-end justify-between gap-4">
                <div>
                    <p id="which-requests" className="label">{say('Result', 'परिणाम', 'निकाल')}</p>
                    <Segmented
                        labelledBy="which-requests"
                        value={only}
                        onChange={setOnly}
                        disabled={state.kind !== 'ok'}
                        className="w-64"
                        options={[{ value: 'ALL', label: say('All', 'सभी', 'सर्व') }, { value: 'REFUSED', label: say('Denied', 'अस्वीकृत', 'नाकारले') }]}
                    />
                </div>
                <button type="button" onClick={() => { setState({ kind: 'loading' }); setAttempt(a => a + 1); }} disabled={state.kind === 'loading'} className="btn">
                    {say('Refresh', 'रीफ़्रेश करें', 'रीफ्रेश करा')}
                </button>
            </div>

            <Section
                main
                title={say('Requests for patient records', 'मरीज़ रिकॉर्ड के अनुरोध', 'रुग्ण नोंदींसाठीच्या विनंत्या')}
                aside={state.kind === 'ok' && say(`Total: ${entries.length}`, `कुल: ${entries.length}`, `एकूण: ${entries.length}`)}
            >
                <p className="mb-3 text-sm text-ink-2">
                    {say(
                        'Log kept by the district service. Denied requests are included.',
                        'जिला सेवा द्वारा रखा गया लॉग। अस्वीकृत अनुरोध भी शामिल हैं।',
                        'जिल्हा सेवेने ठेवलेला लॉग. नाकारलेल्या विनंत्याही समाविष्ट.'
                    )}
                </p>
                {state.kind === 'loading' ? (
                    <Empty>{say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}</Empty>
                ) : state.kind === 'error' ? (
                    <Notice tone="attention" role="status">
                        <strong className="font-semibold">{say('Log not available.', 'लॉग उपलब्ध नहीं।', 'लॉग उपलब्ध नाही.')}</strong> {why[state.reason]}
                    </Notice>
                ) : (
                    <>
                        {entries.length === 0 ? <Empty>{say('No requests.', 'कोई अनुरोध नहीं।', 'विनंत्या नाहीत.')}</Empty> : (
                            <div className="table-scroll" tabIndex={0} role="region" aria-label={say('District record service access log', 'जिला सेवा का एक्सेस लॉग', 'जिल्हा सेवेचा प्रवेश लॉग')}>
                                <table className="table table-stack">
                                    <thead>
                                        <tr>
                                            <th scope="col">{say('Date and time', 'दिनांक व समय', 'दिनांक व वेळ')}</th>
                                            <th scope="col">{say('User', 'उपयोगकर्ता', 'वापरकर्ता')}</th>
                                            <th scope="col">{say('Records', 'रिकॉर्ड', 'नोंदी')}</th>
                                            <th scope="col">{say('Result', 'परिणाम', 'निकाल')}</th>
                                            <th scope="col">{say('Request', 'अनुरोध', 'विनंती')}</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {entries.map((e, i) => (
                                            <tr key={`${e.at}-${i}`}>
                                                <td className="max-sm:text-sm max-sm:text-ink-2 sm:whitespace-nowrap">{dateTime(e.at, language)}</td>
                                                <td>
                                                    {e.user_id ?? say('Not signed in', 'साइन इन नहीं', 'साइन इन नाही')}
                                                    {isStaffRole(e.role) && <span className="block text-sm text-ink-2">{roleName(e.role, language)}{e.facility_id ? `, ${centreLabel(e.facility_id, e.facility_id, language)}` : ''}</span>}
                                                </td>
                                                <td>{e.detail}</td>
                                                <td className={`whitespace-nowrap ${e.status >= 400 ? 'font-semibold text-red' : ''}`}>{outcome(e.status)}</td>
                                                <td className="break-all text-sm text-ink-2">
                                                    {e.method} {e.path}{e.query ? `?${e.query}` : ''}
                                                    {e.client && <span className="block text-xs text-ink-3">{say(`from ${e.client}`, `${e.client} से`, `${e.client} वरून`)}</span>}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </>
                )}
            </Section>
        </>
    );
}
