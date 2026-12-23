/**
 * The measures of the supervised pilot (lib/pilot/metrics.ts and
 * docs/pilot/VALIDATION_PROTOCOL.md): how often the tool's triage agrees with
 * the clinician's, how long referrals take, and the export for the study team,
 * which has no name in it. Worked out from every record the district service
 * holds and this device's own; from this device alone if the service cannot be
 * reached, and the page says so.
 */

'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Notice, Section } from '@/components/ui/Page';
import { useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { saveTextFile } from '@/lib/native/files';
import { mergeRecords, pilotCsv, pilotSummary } from '@/lib/pilot/metrics';
import { fetchAllStoreRecords } from '@/lib/sync/cloudRecords';
import { usePatientStore } from '@/stores/patientStore';
import { useReferralStore } from '@/stores/referralStore';
import type { Patient, ReferralRecord } from '@/types/patient';

type Source =
    | { kind: 'loading' }
    | { kind: 'district'; patients: Patient[]; referrals: ReferralRecord[] }
    | { kind: 'device'; reason: string };

export default function PilotStudyPanel() {
    const say = useSay();
    const patients = usePatientStore(s => s.patients);
    const loadPatients = usePatientStore(s => s.loadPatients);
    const referrals = useReferralStore(s => s.referrals);
    const referralsLoaded = useReferralStore(s => s.loaded);
    const loadReferrals = useReferralStore(s => s.loadReferrals);
    const facilities = useFacilities();

    useEffect(() => {
        if (patients.length === 0) void loadPatients();
    }, [patients.length, loadPatients]);
    useEffect(() => {
        if (!referralsLoaded) void loadReferrals();
    }, [referralsLoaded, loadReferrals]);

    const [source, setSource] = useState<Source>({ kind: 'loading' });
    const loadDistrict = useCallback(async () => {
        setSource({ kind: 'loading' });
        const [p, r] = await Promise.all([
            fetchAllStoreRecords<Patient>('patient_records'),
            fetchAllStoreRecords<ReferralRecord>('care_referrals'),
        ]);
        if (!p.ok) return setSource({ kind: 'device', reason: p.reason });
        if (!r.ok) return setSource({ kind: 'device', reason: r.reason });
        setSource({ kind: 'district', patients: p.records, referrals: r.records });
    }, []);
    useEffect(() => {
        void loadDistrict();
    }, [loadDistrict]);

    const data = useMemo(
        () => (source.kind === 'district' ? mergeRecords({ patients, referrals }, source) : { patients, referrals }),
        [source, patients, referrals]
    );
    const s = useMemo(() => pilotSummary(data.patients, data.referrals), [data]);

    // A download in a browser; the share sheet in the Android and iOS apps.
    const [saveFailed, setSaveFailed] = useState(false);
    const download = async () => {
        setSaveFailed(false);
        try {
            await saveTextFile(`nalammesh-pilot-${new Date().toISOString().slice(0, 10)}.csv`, pilotCsv(data.patients, data.referrals, {}, facilities), 'text/csv;charset=utf-8');
        } catch {
            setSaveFailed(true);
        }
    };

    const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : null);
    const minutes = (m: number | null) => (m === null ? null : say(`${m} min`, `${m} मिनट`, `${m} मिनिटे`));
    const of = (part: number, whole: number) => say(`${part} of ${whole}`, `${whole} में ${part}`, `${whole} पैकी ${part}`);
    const median = (n: number) => say(`Median. Referrals: ${of(n, s.referrals)}`, `माध्यिका। रेफरल: ${of(n, s.referrals)}`, `मध्यक. संदर्भ: ${of(n, s.referrals)}`);
    /** `value` is null where there is nothing to measure. */
    const rows = [
        { label: say('Clinician reviews', 'चिकित्सक द्वारा समीक्षा', 'डॉक्टरांनी केलेली पडताळणी'), value: s.reviews, note: say('Triage results reviewed by a clinician', 'चिकित्सक द्वारा जाँचे गए ट्राइएज परिणाम', 'डॉक्टरांनी पडताळलेले ट्राइएज निकाल') },
        { label: say('Under-triage', 'अंडर-ट्राइएज', 'अंडर-ट्राइएज'), value: share(s.under, s.reviews), note: say(`Result less urgent than the clinician’s: ${of(s.under, s.reviews)}`, `परिणाम चिकित्सक के निर्णय से कम गंभीर: ${of(s.under, s.reviews)}`, `निकाल डॉक्टरांच्या निर्णयापेक्षा कमी तातडीचा: ${of(s.under, s.reviews)}`) },
        { label: say('Over-triage', 'ओवर-ट्राइएज', 'ओव्हर-ट्राइएज'), value: share(s.over, s.reviews), note: say(`Result more urgent than the clinician’s: ${of(s.over, s.reviews)}`, `परिणाम चिकित्सक के निर्णय से ज़्यादा गंभीर: ${of(s.over, s.reviews)}`, `निकाल डॉक्टरांच्या निर्णयापेक्षा जास्त तातडीचा: ${of(s.over, s.reviews)}`) },
        { label: say('Sensitivity, Red', 'संवेदनशीलता, लाल', 'संवेदनशीलता, लाल'), value: share(s.toolRedOfClinicianRed, s.clinicianRed), note: say(`Red by the clinician and by the tool: ${of(s.toolRedOfClinicianRed, s.clinicianRed)}`, `चिकित्सक और टूल, दोनों के अनुसार लाल: ${of(s.toolRedOfClinicianRed, s.clinicianRed)}`, `डॉक्टर आणि साधन, दोन्हींनुसार लाल: ${of(s.toolRedOfClinicianRed, s.clinicianRed)}`) },
        { label: say('Referral to acknowledgement', 'रेफरल से पावती तक', 'संदर्भापासून पोच मिळेपर्यंत'), value: minutes(s.medianMinutesToAcknowledge), note: median(s.acknowledged) },
        {
            label: say('Referral to arrival', 'रेफरल से पहुँचने तक', 'संदर्भापासून पोहोचेपर्यंत'), value: minutes(s.medianMinutesToArrival),
            note: `${median(s.arrived)}${s.clockErrors ? say(`. Excluded, time before the referral: ${s.clockErrors}`, `। शामिल नहीं, समय रेफरल से पहले का: ${s.clockErrors}`, `. वगळलेले, वेळ संदर्भाच्या आधीची: ${s.clockErrors}`) : ''}`,
        },
    ];
    const why: Record<string, string> = {
        offline: say('This device is offline.', 'यह डिवाइस ऑफ़लाइन है।', 'हे उपकरण ऑफलाइन आहे.'),
        unreachable: say('The district service cannot be reached.', 'जिला सेवा से संपर्क नहीं हो रहा है।', 'जिल्हा सेवेशी संपर्क होत नाही.'),
        timeout: say('The district service did not respond in time.', 'जिला सेवा से समय पर उत्तर नहीं मिला।', 'जिल्हा सेवेकडून वेळेत उत्तर मिळाले नाही.'),
        forbidden: say('Access not permitted for this role.', 'इस भूमिका को पहुँच की अनुमति नहीं।', 'या भूमिकेला प्रवेशाची परवानगी नाही.'),
        'no-session': say('Signed in without a network connection.', 'बिना नेटवर्क के साइन इन किया गया है।', 'नेटवर्कशिवाय साइन इन केले आहे.'),
        error: say('The district service returned an error.', 'जिला सेवा में त्रुटि है।', 'जिल्हा सेवेत त्रुटी आहे.'),
    };

    return (
        <Section main id="pilot" title={say('Pilot study indicators', 'पायलट अध्ययन के संकेतक', 'पथदर्शी अभ्यासाचे निर्देशक')}>
            <div role="status" className="mb-4">
                {source.kind === 'device' ? (
                    <Notice tone="attention">
                        {why[source.reason] ?? source.reason}{' '}
                        {say(
                            'Figures are from this device only. Refresh before downloading the file.',
                            'आँकड़े केवल इस डिवाइस के हैं। फ़ाइल डाउनलोड करने से पहले रीफ़्रेश करें।',
                            'आकडे फक्त या उपकरणावरील आहेत. फाइल डाउनलोड करण्यापूर्वी रीफ्रेश करा.'
                        )}
                    </Notice>
                ) : (
                    <p className="text-sm text-ink-2">
                        {source.kind === 'loading'
                            ? say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')
                            : say(
                                `Source: district service (patient records: ${source.patients.length}, referrals: ${source.referrals.length}) and this device.`,
                                `स्रोत: जिला सेवा (मरीज़ रिकॉर्ड: ${source.patients.length}, रेफरल: ${source.referrals.length}) और यह डिवाइस।`,
                                `स्रोत: जिल्हा सेवा (रुग्ण नोंदी: ${source.patients.length}, संदर्भ: ${source.referrals.length}) आणि हे उपकरण.`
                            )}
                    </p>
                )}
            </div>
            <table className="table">
                <thead>
                    <tr>
                        <th scope="col">{say('Indicator', 'संकेतक', 'निर्देशक')}</th>
                        <th scope="col" className="num w-28">{say('Figure', 'आँकड़ा', 'आकडा')}</th>
                        <th scope="col" className="w-1/2 max-sm:hidden">{say('Basis', 'आधार', 'आधार')}</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(row => (
                        <tr key={row.label}>
                            <th scope="row">
                                {row.label}
                                <span className="block font-normal text-ink-2 sm:hidden">{row.note}</span>
                            </th>
                            {row.value === null
                                ? <td className="num text-ink-2">{say('No data', 'आँकड़े नहीं', 'आकडेवारी नाही')}</td>
                                : <td className="num text-base font-bold">{row.value}</td>}
                            <td className="max-sm:hidden">{row.note}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
            <p className="mt-4 max-w-text text-sm">
                {say(
                    'The study file has no name, ID, phone, ABHA number, village or exact age. Patients of a small facility may still be identifiable. Share it only with the team named in the ethics approval.',
                    'अध्ययन फ़ाइल में नाम, आईडी, फ़ोन, ABHA नंबर, गाँव या सटीक उम्र नहीं होती। फिर भी छोटे केंद्र के मरीज़ पहचाने जा सकते हैं। इसे केवल नैतिक मंज़ूरी में नामित टीम को दें।',
                    'अभ्यास फाइलमध्ये नाव, आयडी, फोन, ABHA क्रमांक, गाव किंवा नेमके वय नसते. तरीही लहान संस्थेतील रुग्ण ओळखले जाऊ शकतात. ती फक्त नैतिक मंजुरीत नमूद केलेल्या गटालाच द्या.'
                )}
            </p>
            {saveFailed && <Notice tone="danger" role="alert" className="mt-4">{say('The file was not saved. Try again.', 'फ़ाइल सहेजी नहीं गई। फिर से प्रयास करें।', 'फाइल जतन झाली नाही. पुन्हा प्रयत्न करा.')}</Notice>}
            <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => void download()} disabled={s.reviews === 0 || source.kind === 'loading'} className="btn btn-primary">{say('Download study file (CSV)', 'अध्ययन फ़ाइल डाउनलोड करें (CSV)', 'अभ्यास फाइल डाउनलोड करा (CSV)')}</button>
                <button type="button" onClick={() => void loadDistrict()} disabled={source.kind === 'loading'} className="btn">{say('Refresh', 'रीफ़्रेश करें', 'रीफ्रेश करा')}</button>
            </div>
        </Section>
    );
}
