/**
 * The phones and computers of a centre, and the records each still holds back.
 *
 * A record made offline exists on one phone until it is uploaded; if that
 * phone is lost first, nothing anywhere says the record existed. So every
 * device checks in with the district service (lib/sync/heartbeat.ts): how many
 * records it holds, since when, when it last sent one, and whether its records
 * are encrypted. Shown first are the devices that went quiet while still
 * holding records: those are the ones to go and find while there is time.
 *
 * A centre's Medical Officer sees that centre's devices; the District Health
 * Officer sees them all. Counts and times only, never a record.
 */

'use client';

import { useEffect, useState } from 'react';
import { Empty, Notice, Section } from '@/components/ui/Page';
import type { StaffRole } from '@/lib/auth/permissions';
import { roleName } from '@/lib/auth/roleNames';
import { useSay, type Say } from '@/lib/hooks/useSay';
import { fetchDevices, type DeviceCheckIn, type DevicesResult } from '@/lib/sync/cloudRecords';
import { centreLabel } from '@/lib/utils/facilityName';
import { dateTime, timeAgo } from '@/lib/utils/time';
import { useDirectoryStore } from '@/stores/directoryStore';
import { useLanguageStore } from '@/stores/languageStore';

const REFRESH_MS = 5 * 60_000;

function failureText(reason: Exclude<DevicesResult, { ok: true }>['reason'], say: Say): string {
    switch (reason) {
        case 'offline': return say('Available only with a network connection.', 'केवल नेटवर्क होने पर उपलब्ध।', 'फक्त नेटवर्क असताना उपलब्ध.');
        case 'forbidden': return say('Access not permitted for this role.', 'इस भूमिका को पहुँच की अनुमति नहीं।', 'या भूमिकेला प्रवेशाची परवानगी नाही.');
        case 'no-session': return say('Available after sign-in with a network connection.', 'नेटवर्क के साथ साइन इन करने पर उपलब्ध।', 'नेटवर्कसह साइन इन केल्यावर उपलब्ध.');
        case 'timeout': return say('The district service did not respond in time.', 'जिला सेवा से समय पर उत्तर नहीं मिला।', 'जिल्हा सेवेकडून वेळेत उत्तर मिळाले नाही.');
        case 'unreachable': return say('The district service cannot be reached.', 'जिला सेवा से संपर्क नहीं हो रहा है।', 'जिल्हा सेवेशी संपर्क होत नाही.');
        case 'error': return say('The district service returned an error.', 'जिला सेवा में त्रुटि है।', 'जिल्हा सेवेत त्रुटी आहे.');
    }
}

const waiting = (d: DeviceCheckIn) => d.pending + d.blocked;

export default function DevicesPanel({ facilityId, title, className }: { facilityId?: string; title?: string; className?: string }) {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const [result, setResult] = useState<DevicesResult | null>(null);
    const users = useDirectoryStore(s => s.users);
    const heading = title ?? say('Devices and unsent records', 'डिवाइस और न भेजे गए रिकॉर्ड', 'उपकरणे आणि न पाठवलेल्या नोंदी');

    useEffect(() => {
        let cancelled = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let early = 0;
        const load = async () => {
            const answer = await fetchDevices(facilityId);
            if (cancelled) return;
            setResult(answer);
            // Just signed in: the token reaches the client a moment after the page.
            // A few quick tries; after that the five-minute refresh, or the network returning.
            if (!answer.ok && answer.reason === 'no-session' && early++ < 5) retry = setTimeout(() => void load(), 2000);
        };
        void load();
        const timer = setInterval(() => void load(), REFRESH_MS);
        const online = () => void load();
        window.addEventListener('online', online);
        return () => {
            cancelled = true;
            clearInterval(timer);
            if (retry) clearTimeout(retry);
            window.removeEventListener('online', online);
        };
    }, [facilityId]);

    if (!result || !result.ok) {
        return (
            <Section main={!facilityId} title={heading} className={className}>
                <p className="py-1 text-sm text-ink-2" role="status">
                    {result ? failureText(result.reason, say) : say('Loading.', 'लोड हो रहा है।', 'लोड होत आहे.')}
                </p>
            </Section>
        );
    }

    // Quiet and holding records first: those are the ones to go and find.
    const lost = (d: DeviceCheckIn) => d.quiet && waiting(d) > 0;
    const devices = [...result.devices].sort((a, b) => Number(lost(b)) - Number(lost(a)) || Date.parse(a.reported_at) - Date.parse(b.reported_at));
    const atRisk = devices.filter(lost);
    const atRiskRecords = atRisk.reduce((sum, d) => sum + waiting(d), 0);
    const unsent = devices.reduce((sum, d) => sum + waiting(d), 0);
    const unencrypted = devices.filter(d => d.encrypted === false).length;
    const unrecoverable = devices.filter(d => d.encrypted === true && d.recoverable === false).length;
    const none = say('Nil', 'शून्य', 'नाही');

    return (
        <Section
            main={!facilityId}
            title={heading}
            className={className}
            aside={devices.length > 0 && say(
                `Unsent records: ${unsent}`,
                `न भेजे गए रिकॉर्ड: ${unsent}`,
                `न पाठवलेल्या नोंदी: ${unsent}`
            )}
        >
            <div className="mb-4 space-y-2 empty:hidden">
                {atRisk.length > 0 && (
                    <Notice tone="danger" role="alert">
                        <strong className="font-semibold">
                            {say(
                                `Unsent records on devices out of contact: ${atRiskRecords} (devices: ${atRisk.length}).`,
                                `संपर्क से बाहर डिवाइस पर न भेजे गए रिकॉर्ड: ${atRiskRecords} (डिवाइस: ${atRisk.length})।`,
                                `संपर्कात नसलेल्या उपकरणांवरील न पाठवलेल्या नोंदी: ${atRiskRecords} (उपकरणे: ${atRisk.length}).`
                            )}
                        </strong>{' '}
                        {say('Locate the device and connect it to a network. Unsent records are lost if the device is lost.', 'डिवाइस को खोजकर नेटवर्क से जोड़ें। डिवाइस खो जाने पर न भेजे गए रिकॉर्ड भी खो जाते हैं।', 'उपकरण शोधून नेटवर्कशी जोडा. उपकरण हरवल्यास न पाठवलेल्या नोंदीही हरवतात.')}
                    </Notice>
                )}
                {unencrypted > 0 && (
                    <Notice tone="attention">{say(`Devices without encryption: ${unencrypted}. Cause: outdated browser, or page opened over plain HTTP.`, `बिना एन्क्रिप्शन वाले डिवाइस: ${unencrypted}। कारण: पुराना ब्राउज़र, या सादे HTTP पर खुला पृष्ठ।`, `एन्क्रिप्शन नसलेली उपकरणे: ${unencrypted}. कारण: जुना ब्राउझर, किंवा साध्या HTTP वर उघडलेले पान.`)}</Notice>
                )}
                {unrecoverable > 0 && (
                    <Notice tone="attention">{say(`Devices without a recovery copy at the relay: ${unrecoverable}. If every PIN on the device is forgotten, its unsent records cannot be opened. Connect it to the relay over HTTPS.`, `रिले पर रिकवरी कॉपी न होने वाले डिवाइस: ${unrecoverable}। डिवाइस के सभी पिन भूल जाने पर न भेजे गए रिकॉर्ड नहीं खुलेंगे। उसे HTTPS से रिले से जोड़ें।`, `रिलेवर रिकव्हरी प्रत नसलेली उपकरणे: ${unrecoverable}. उपकरणावरील सर्व पिन विसरल्यास न पाठवलेल्या नोंदी उघडता येणार नाहीत. ते HTTPS वरून रिलेशी जोडा.`)}</Notice>
                )}
            </div>

            {devices.length === 0 ? <Empty>{say('No devices reported.', 'किसी डिवाइस की सूचना नहीं।', 'कोणत्याही उपकरणाची नोंद नाही.')}</Empty> : (
                <div className="table-scroll" tabIndex={0} role="region" aria-label={heading}>
                    <table className="table">
                        <thead>
                            <tr>
                                <th scope="col">{say('Last used by', 'पिछला उपयोग', 'शेवटचा वापर')}</th>
                                <th scope="col">{say('Facility', 'केंद्र', 'संस्था')}</th>
                                <th scope="col" className="num">{say('Unsent records', 'न भेजे गए रिकॉर्ड', 'न पाठवलेल्या नोंदी')}</th>
                                <th scope="col">{say('Unsent since', 'कब से लंबित', 'केव्हापासून प्रलंबित')}</th>
                                <th scope="col">{say('Last upload', 'पिछला अपलोड', 'शेवटचा अपलोड')}</th>
                                <th scope="col">{say('Last contact', 'पिछला संपर्क', 'शेवटचा संपर्क')}</th>
                                <th scope="col">{say('Encrypted', 'एन्क्रिप्टेड', 'एन्क्रिप्टेड')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {devices.map(d => (
                                <tr key={d.device_id}>
                                    <td>
                                        <span className="font-medium">{d.user_id ? users.find(u => u.id === d.user_id)?.name ?? d.user_id : say('No user signed in', 'कोई साइन इन नहीं', 'कोणी साइन इन नाही')}</span>
                                        <span className="block text-sm text-ink-2" title={d.device_id}>{d.role ? roleName(d.role as StaffRole, language) : d.device_id.slice(-8)}</span>
                                    </td>
                                    <td>{d.facility_id ? centreLabel(d.facility_id, d.facility_id, language) : none}</td>
                                    <td className={`num font-semibold ${lost(d) ? 'text-red' : ''}`}>
                                        {waiting(d)}
                                        {d.blocked > 0 && <span className="block text-sm font-normal text-red">{say(`${d.blocked} rejected`, `${d.blocked} अस्वीकृत`, `${d.blocked} नाकारल्या`)}</span>}
                                    </td>
                                    <td>{d.oldest_pending_at && waiting(d) > 0 ? dateTime(d.oldest_pending_at, language) : ''}</td>
                                    <td>{d.last_upload_at ? timeAgo(d.last_upload_at, Date.now(), language) : say('Never', 'कभी नहीं', 'कधीच नाही')}</td>
                                    <td className={lost(d) ? 'font-semibold text-red' : ''}>{timeAgo(d.reported_at, Date.now(), language)}</td>
                                    <td>
                                        {d.encrypted === null ? '' : d.encrypted ? say('Yes', 'हाँ', 'होय') : say('No', 'नहीं', 'नाही')}
                                        {d.encrypted && d.recoverable === false && <span className="block text-sm text-ink-2">{say('No recovery copy', 'रिकवरी कॉपी नहीं', 'रिकव्हरी प्रत नाही')}</span>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </Section>
    );
}
