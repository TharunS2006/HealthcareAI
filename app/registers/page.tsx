/**
 * The centre's registers for a month, from the records on this device: to read,
 * to print and file, or to save for a spreadsheet (lib/registers.ts). What is
 * in the app need not be written into a book as well.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Tabs } from '@/components/ui/Choice';
import Icon from '@/components/ui/Icon';
import { Empty, Figures, Page, PageHead, Section } from '@/components/ui/Page';
import { can, isDistrictWide } from '@/lib/auth/permissions';
import { officeName } from '@/lib/auth/roleNames';
import { useSession } from '@/lib/auth/session';
import { inScope } from '@/lib/config/scope';
import { getQueueEntries } from '@/lib/db';
import { useSay } from '@/lib/hooks/useSay';
import { saveTextFile } from '@/lib/native/files';
import { escapeHtml, printHtmlDocument } from '@/lib/native/print';
import * as wf from '@/lib/referrals/workflow';
import { opdRegister, recentMonths, referralRegister, registerCsv, type Register, type RegisterKind } from '@/lib/registers';
import { centreFullName, centreLabel } from '@/lib/utils/facilityName';
import { monthYear } from '@/lib/utils/time';
import { useLanguageStore } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { QueueEntry } from '@/types/facility';

/** A page of the register as it is filed: ruled, with a last column left empty to write in. */
function registerHtml(register: Register, heading: string, place: string, month: string, remarks: string, language: string): string {
    const cells = (tag: 'th' | 'td', row: string[]) => `<tr>${[...row, tag === 'th' ? remarks : ''].map(c => `<${tag}>${escapeHtml(c)}</${tag}>`).join('')}</tr>`;
    return `<!doctype html><html lang="${language}"><head><meta charset="utf-8">
        <title>NalamMesh register</title>
        <style>
            @page { size: A4 landscape; margin: 10mm; }
            body { font-family: Arial, 'Noto Sans Devanagari', sans-serif; margin: 0; color: #000; font-size: 11px; }
            h1 { font-size: 17px; margin: 0; }
            p { margin: 2px 0 8px; font-size: 13px; }
            table { border-collapse: collapse; width: 100%; }
            thead { display: table-header-group; }
            tr { break-inside: avoid; }
            th, td { border: 1px solid #000; padding: 3px 5px; text-align: left; vertical-align: top; }
            th:last-child { width: 80px; }
        </style></head><body>
        <h1>${escapeHtml(heading)}</h1>
        <p>${escapeHtml(place)}, ${escapeHtml(month)}</p>
        <table><thead>${cells('th', register.columns)}</thead><tbody>${register.rows.map(r => cells('td', r.cells)).join('')}</tbody></table>
        </body></html>`;
}

export default function RegistersPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);
    const referrals = useReferralStore(s => s.referrals);
    const [visits, setVisits] = useState<QueueEntry[]>([]);
    const months = useMemo(() => recentMonths(Date.now()), []);
    const [month, setMonth] = useState(months[0]);
    const [chosen, setChosen] = useState<RegisterKind | null>(null);

    const facilityId = session?.facilityId ?? null;
    const opd = Boolean(facilityId) && inScope('/opd') && can(session?.role, 'patient:register');

    useEffect(() => {
        void loadPatients();
    }, [loadPatients]);
    useEffect(() => {
        if (opd && facilityId) void getQueueEntries(facilityId).then(setVisits, () => setVisits([]));
    }, [opd, facilityId]);

    const kinds: { value: RegisterKind; label: string }[] = !session ? [] : isDistrictWide(session.role)
        ? [{ value: 'ALL', label: say('Referral register', 'रेफरल रजिस्टर', 'संदर्भ नोंदवही') }]
        : [
            ...(can(session.role, 'referral:create') ? [{ value: 'SENT' as const, label: say('Referrals sent', 'भेजे गए रेफरल', 'पाठवलेले संदर्भ') }] : []),
            ...(can(session.role, 'referral:receive') ? [{ value: 'RECEIVED' as const, label: say('Referrals received', 'प्राप्त रेफरल', 'आलेले संदर्भ') }] : []),
            ...(opd ? [{ value: 'OPD' as const, label: say('OPD register', 'ओपीडी रजिस्टर', 'ओपीडी नोंदवही') }] : []),
        ];
    const kind = kinds.some(k => k.value === chosen) ? chosen! : kinds[0]?.value;

    const register = useMemo<Register>(() => {
        if (!kind) return { columns: [], rows: [] };
        const data = { referrals, patients, visits, facilityId, month };
        return kind === 'OPD' ? opdRegister(data, say, language) : referralRegister(kind, data, say, language);
    }, [kind, referrals, patients, visits, facilityId, month, say, language]);

    if (!session || !kind) return null;

    const inRegister = new Set(register.rows.map(r => r.id));
    const listed = kind === 'OPD' ? [] : referrals.filter(r => inRegister.has(r.id));
    const title = kinds.find(k => k.value === kind)!.label;
    const monthName = (m: string) => monthYear(`${m}-15T12:00`, language);

    const print = async () => {
        try {
            const place = facilityId ? centreFullName(facilityId, session.facilityName, language) : officeName(session.role, language);
            await printHtmlDocument(registerHtml(register, title, place, monthName(month), say('Remarks', 'टिप्पणी', 'शेरा'), language), 'NalamMesh register');
        } catch {
            toast.error(say(
                'The register could not be printed. In a browser, allow pop-ups for this site. In the app, check that a printer is set up.',
                'रजिस्टर नहीं छपा। ब्राउज़र में इस साइट के लिए पॉप-अप चालू करें। ऐप में देखें कि प्रिंटर जुड़ा है।',
                'नोंदवही छापता आली नाही. ब्राउझरमध्ये या साइटसाठी पॉप-अप सुरू करा. ॲपमध्ये प्रिंटर जोडलेला आहे का ते पहा.'
            ));
        }
    };
    const save = async () => {
        try {
            await saveTextFile(`register-${kind.toLowerCase()}-${facilityId ?? 'district'}-${month}.csv`, registerCsv(register), 'text/csv;charset=utf-8');
        } catch {
            toast.error(say('The file could not be saved.', 'फ़ाइल सहेजी नहीं जा सकी।', 'फाइल जतन झाली नाही.'));
        }
    };

    return (
        <Page>
            <PageHead title={say('Registers', 'रजिस्टर', 'नोंदवह्या')} note={facilityId ? centreLabel(facilityId, session.facilityName, language) : officeName(session.role, language)}>
                <button type="button" onClick={() => void print()} disabled={register.rows.length === 0} className="btn btn-primary"><Icon name="print" />{say('Print', 'छापें', 'छापा')}</button>
                <button type="button" onClick={() => void save()} disabled={register.rows.length === 0} className="btn"><Icon name="download" />{say('Download for a spreadsheet', 'स्प्रेडशीट के लिए डाउनलोड', 'स्प्रेडशीटसाठी डाउनलोड')}</button>
            </PageHead>

            {kinds.length > 1 && <Tabs label={say('Registers', 'रजिस्टर', 'नोंदवह्या')} options={kinds} value={kind} onChange={setChosen} className="mb-5" />}

            <div className="filters mb-5">
                <label htmlFor="register-month" className="label">{say('Month', 'महीना', 'महिना')}</label>
                <select id="register-month" value={month} onChange={e => setMonth(e.target.value)} className="input max-w-xs">
                    {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
                </select>
            </div>

            {kind !== 'OPD' && listed.length > 0 && (
                <Figures
                    className="mb-5"
                    items={[
                        { label: say('Referrals', 'रेफरल', 'संदर्भ'), value: listed.length },
                        { label: say('Emergency', 'आपातकालीन', 'आपत्कालीन'), value: listed.filter(r => r.priority === 'EMERGENCY').length },
                        { label: say('Reached the hospital', 'अस्पताल पहुँचे', 'रुग्णालयात पोहोचले'), value: listed.filter(wf.reachedFacility).length },
                        { label: say('Outcome not known', 'परिणाम पता नहीं', 'परिणाम माहीत नाही'), value: listed.filter(r => !wf.outcomeKnown(r) && !wf.needsAnotherFacility(r)).length },
                    ]}
                />
            )}

            <Section main title={title} aside={monthName(month)}>
                {register.rows.length === 0 ? <Empty>{say('No entries this month.', 'इस महीने कोई प्रविष्टि नहीं।', 'या महिन्यात नोंद नाही.')}</Empty> : (
                    <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
                        <table className="table table-stack text-sm">
                            <thead>
                                <tr>{register.columns.map(c => <th key={c} scope="col">{c}</th>)}</tr>
                            </thead>
                            <tbody>
                                {register.rows.map(row => (
                                    <tr key={row.id}>
                                        {row.cells.map((cell, i) => (
                                            <td key={register.columns[i]} className={`${i === 0 ? 'tnum' : ''} ${cell ? '' : 'max-sm:hidden'}`}>
                                                <span className="text-ink-2 sm:hidden">{register.columns[i]}: </span>{cell}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Section>
        </Page>
    );
}
