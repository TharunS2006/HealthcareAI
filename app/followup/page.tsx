/**
 * Follow-ups: the visits due to high-risk mothers, children and people with
 * long-term illness, as a list to work down. Each visit comes from the
 * patient's own record (lib/followup/recall.ts); recording one is saved there
 * and sets the next date. A reminder opens the phone's own SMS app, which is
 * the only thing that sends it.
 */

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { Segmented, Tabs } from '@/components/ui/Choice';
import Dialog from '@/components/ui/Dialog';
import { Empty, Page, PageHead, Section } from '@/components/ui/Page';
import { isDistrictWide } from '@/lib/auth/permissions';
import { useSession } from '@/lib/auth/session';
import { fullName } from '@/lib/data/levels';
import { recallTasksFrom, recordFollowUpVisit, type Cohort, type RecallTask } from '@/lib/followup/recall';
import { facilityById, useFacilities } from '@/lib/facilities/directory';
import { useSay } from '@/lib/hooks/useSay';
import { openSmsComposer } from '@/lib/sms/fallback';
import { centreLabel } from '@/lib/utils/facilityName';
import { onePress } from '@/lib/utils/onePress';
import { fullDate, shortDate } from '@/lib/utils/time';
import { useLanguageStore, type Language } from '@/stores/languageStore';
import { usePatientStore } from '@/stores/patientStore';
import type { Facility } from '@/types/facility';

const press = onePress();

function reminder(task: RecallTask, language: Language, facilities: readonly Facility[]): string {
    const facility = facilityById(task.registeredAtFacilityId, facilities);
    const centre = facility ? fullName(facility, language) : '';
    if (language === 'mr') {
        const place = centre || 'आपल्या आरोग्य केंद्रात';
        return task.cohort === 'MATERNAL'
            ? `[आरोग्य संदेश] श्रीमती ${task.patientName}, आपली पुढील ANC तपासणी ${place} येथे नियोजित आहे. कृपया आशा ताईंशी संपर्क साधा. मोफत रुग्णवाहिका: 102.`
            : task.cohort === 'CHILD'
              ? `[आरोग्य संदेश] ${task.patientName} यांचे लसीकरण व वजन तपासणी दिवस जवळ आला आहे. कृपया अंगणवाडी केंद्रात या.`
              : `[आरोग्य संदेश] ${task.patientName}, आपली नियमित तपासणी ${place} येथे देय आहे.`;
    }
    if (language === 'hi') {
        const place = centre || 'अपने स्वास्थ्य केंद्र';
        return task.cohort === 'MATERNAL'
            ? `[स्वास्थ्य संदेश] श्रीमती ${task.patientName}, आपकी अगली ANC जाँच ${place} में होनी है। कृपया आशा दीदी से संपर्क करें। मुफ़्त एम्बुलेंस: 102.`
            : task.cohort === 'CHILD'
              ? `[स्वास्थ्य संदेश] ${task.patientName} के टीकाकरण और वज़न जाँच का दिन आ रहा है। कृपया आंगनवाड़ी केंद्र आएँ।`
              : `[स्वास्थ्य संदेश] ${task.patientName}, आपकी नियमित जाँच ${place} में होनी है।`;
    }
    const place = centre || 'your health centre';
    return task.cohort === 'MATERNAL'
        ? `[Health message] ${task.patientName}, your next pregnancy check-up is due at ${place}. Please contact your ASHA worker. Free ambulance: 102.`
        : task.cohort === 'CHILD'
          ? `[Health message] Vaccination and weighing for ${task.patientName} is due soon. Please come to the anganwadi centre.`
          : `[Health message] ${task.patientName}, your regular check-up is due at ${place}.`;
}

export default function FollowUpPage() {
    const say = useSay();
    const language = useLanguageStore(s => s.language);
    const session = useSession();
    const { patients, loadPatients, addPatient } = usePatientStore();
    const facilities = useFacilities();

    const [cohort, setCohort] = useState<'ALL' | Cohort>('ALL');
    const [search, setSearch] = useState('');
    const [message, setMessage] = useState<{ task: RecallTask; language: Language; text: string } | null>(null);
    // Reminders opened since the page was. Only the phone's SMS app sends one;
    // this marks which the worker has started, nothing more.
    const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());

    useEffect(() => {
        void loadPatients();
    }, [loadPatients]);

    // Patients registered at this worker's own centre; the district sees all.
    const tasks = useMemo(() => {
        const all = isDistrictWide(session?.role ?? null);
        return recallTasksFrom(patients.filter(p => all || (session?.facilityId && p.registeredAtFacilityId === session.facilityId)), new Date(), language);
    }, [patients, session?.role, session?.facilityId, language]);

    const q = search.trim().toLowerCase();
    const shown = tasks.filter(t =>
        (cohort === 'ALL' || t.cohort === cohort) &&
        (!q || [t.patientName, t.village, t.condition, t.fieldWorker].some(text => text.toLowerCase().includes(q)))
    );
    const count = (c: Cohort) => tasks.filter(t => t.cohort === c).length;

    const due = shown.filter(t => !t.visited);
    const groups = [
        { key: 'late', title: say('Overdue', 'विलंबित', 'मुदत उलटलेल्या'), tasks: due.filter(t => t.dueInDays !== null && t.dueInDays < 0) },
        { key: 'week', title: say('Due this week', 'इस सप्ताह देय', 'या आठवड्यात देय'), tasks: due.filter(t => t.dueInDays !== null && t.dueInDays >= 0 && t.dueInDays <= 7) },
        { key: 'later', title: say('Upcoming', 'आगामी', 'आगामी'), tasks: due.filter(t => t.dueInDays === null || t.dueInDays > 7) },
        { key: 'done', title: say('Completed', 'पूर्ण', 'पूर्ण'), tasks: shown.filter(t => t.visited) },
    ].filter(group => group.tasks.length > 0);

    const when = (t: RecallTask): string => {
        if (t.dueInDays === null) return say('Next VHND', 'अगला VHND', 'पुढील VHND');
        const date = shortDate(t.dueDate, language);
        const n = Math.abs(t.dueInDays);
        if (t.dueInDays < 0) return say(`Due ${date}, overdue by ${n} ${n === 1 ? 'day' : 'days'}`, `देय ${date}, ${n} दिन का विलंब`, `देय ${date}, ${n} दिवस विलंब`);
        if (t.dueInDays === 0) return say('Today', 'आज', 'आज');
        if (t.dueInDays === 1) return say('Tomorrow', 'कल', 'उद्या');
        return date;
    };

    const recordVisit = async (task: RecallTask) => {
        const patient = patients.find(p => p.id === task.patientId);
        if (!patient) {
            toast.error(say('Patient record not found on this device', 'मरीज़ का रिकॉर्ड इस डिवाइस पर नहीं मिला', 'रुग्णाची नोंद या उपकरणावर आढळली नाही'));
            return;
        }
        const updated = recordFollowUpVisit(patient, task.flagIndex);
        try {
            await addPatient(updated);
        } catch {
            toast.error(say('The visit could not be saved. Try again.', 'मुलाक़ात सहेजी नहीं जा सकी। फिर कोशिश करें।', 'भेट जतन झाली नाही. पुन्हा प्रयत्न करा.'));
            return;
        }
        const next = shortDate(updated.highRiskFlags?.[task.flagIndex]?.nextFollowUpDate, language);
        toast.success(say(`Visit recorded: ${task.patientName}. Next visit: ${next}.`, `मुलाक़ात दर्ज: ${task.patientName}। अगली मुलाक़ात: ${next}।`, `भेट नोंदवली: ${task.patientName}. पुढील भेट: ${next}.`));
    };

    const openSms = () => {
        if (!message) return;
        const { task, text } = message;
        if (openSmsComposer(task.phone, text)) {
            setOpened(before => new Set(before).add(task.id));
            toast.success(say('Opened in the SMS app. Press send there.', 'SMS ऐप में खोला गया। वहाँ से भेजें।', 'SMS ॲपमध्ये उघडले. तेथून पाठवा.'));
        } else {
            toast(say(`Not sent. This device has no SMS app; use a phone with a SIM to message ${task.phone}.`, `भेजा नहीं गया। इस डिवाइस में SMS ऐप नहीं है; ${task.phone} के लिए सिम वाला फ़ोन उपयोग करें।`, `पाठवले नाही. या उपकरणात SMS ॲप नाही; ${task.phone} साठी सिम असलेला फोन वापरा.`), { duration: 6000 });
        }
        setMessage(null);
    };

    return (
        <Page>
            <PageHead title={say('High-risk follow-up', 'उच्च जोखिम फॉलो-अप', 'अतिजोखीम पाठपुरावा')} note={session && centreLabel(session.facilityId, session.facilityName ?? '', language)} />

            <Tabs
                label={say('Category', 'श्रेणी', 'वर्ग')}
                value={cohort}
                onChange={setCohort}
                options={[
                    { value: 'ALL', label: say('All', 'सभी', 'सर्व'), count: tasks.length },
                    { value: 'MATERNAL', label: say('Maternal', 'मातृ', 'माता'), count: count('MATERNAL') },
                    { value: 'CHILD', label: say('Child', 'शिशु', 'बालक'), count: count('CHILD') },
                    { value: 'CHRONIC', label: say('Chronic', 'दीर्घकालिक', 'दीर्घकालीन'), count: count('CHRONIC') },
                ]}
            />
            <div className="filters joined mb-5">
                <label htmlFor="followup-search" className="label">{say('Name, village or field worker', 'नाम, गाँव या कार्यकर्ता', 'नाव, गाव किंवा कार्यकर्ता')}</label>
                <input id="followup-search" type="search" value={search} onChange={e => setSearch(e.target.value)} className="input max-w-[24rem]" />
            </div>

            {groups.length === 0 && (
                <Section title={say('Visits', 'मुलाक़ातें', 'भेटी')}>
                    <Empty>
                        {tasks.length === 0
                            ? say('No high-risk patients registered.', 'कोई उच्च जोखिम मरीज़ पंजीकृत नहीं।', 'अतिजोखमीचे रुग्ण नोंदणीकृत नाहीत.')
                            : say('No matching records.', 'कोई मिलता रिकॉर्ड नहीं।', 'जुळणाऱ्या नोंदी नाहीत.')}
                    </Empty>
                </Section>
            )}

            <div className="space-y-5">
                {groups.map(group => (
                    <Section key={group.key} id={`visits-${group.key}`} urgent={group.key === 'late'} title={group.title} aside={say(`Total: ${group.tasks.length}`, `कुल: ${group.tasks.length}`, `एकूण: ${group.tasks.length}`)}>
                        <table className="table table-stack">
                            <thead>
                                <tr>
                                    <th scope="col" className="w-48">{say('Patient', 'मरीज़', 'रुग्ण')}</th>
                                    <th scope="col">{say('Condition and action required', 'स्थिति और आवश्यक कार्रवाई', 'स्थिती व आवश्यक कृती')}</th>
                                    <th scope="col" className="w-56">{say('Due date', 'देय तिथि', 'देय दिनांक')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {group.tasks.map(task => (
                                    <tr key={task.id}>
                                        <th scope="row">
                                            <Link href={`/record?id=${encodeURIComponent(task.patientId)}`} className="link text-base">{task.patientName}</Link>
                                            <span className="block font-normal text-ink-2">{[task.age, task.village].filter(Boolean).join(', ')}</span>
                                        </th>
                                        <td>
                                            <p className="font-semibold">{task.condition}</p>
                                            <p className="mt-0.5 max-w-text">{task.actionNeeded}</p>
                                        </td>
                                        <td>
                                            <p className={`font-semibold max-sm:mt-2 ${group.key === 'late' ? 'text-red' : ''}`}>{when(task)}</p>
                                            {task.lastVisitAt && <p>{say(`Last visit ${fullDate(task.lastVisitAt, language)}`, `पिछली मुलाक़ात ${fullDate(task.lastVisitAt, language)}`, `मागील भेट ${fullDate(task.lastVisitAt, language)}`)}</p>}
                                            {task.phone
                                                ? <p><a href={`tel:${task.phone.replace(/[^\d+]/g, '')}`} className="link tnum">{task.phone}</a></p>
                                                : <p className="text-ink-2">{say('No phone number', 'फ़ोन नंबर नहीं', 'फोन क्रमांक नाही')}</p>}
                                            {task.fieldWorker && <p className="text-ink-2">{task.fieldWorker}</p>}
                                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                                                {!task.visited && <button type="button" onClick={() => press(() => recordVisit(task))} className="btn btn-sm">{say('Record visit', 'मुलाक़ात दर्ज करें', 'भेट नोंदवा')}</button>}
                                                {task.phone && (
                                                    <button type="button" onClick={() => setMessage({ task, language: 'mr', text: reminder(task, 'mr', facilities) })} className="btn-text">
                                                        {opened.has(task.id) ? say('SMS opened', 'SMS खोला गया', 'SMS उघडला') : say('SMS', 'SMS', 'SMS')}
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </Section>
                ))}
            </div>

            {message && (
                <Dialog
                    title={say('SMS reminder', 'SMS अनुस्मारक', 'SMS स्मरणपत्र')}
                    note={`${message.task.patientName}, ${message.task.phone}`}
                    onClose={() => setMessage(null)}
                    footer={
                        <>
                            <button type="button" onClick={() => setMessage(null)} className="btn">{say('Cancel', 'रद्द करें', 'रद्द करा')}</button>
                            <button type="button" onClick={openSms} className="btn btn-primary">{say('Open in the SMS app', 'SMS ऐप में खोलें', 'SMS ॲपमध्ये उघडा')}</button>
                        </>
                    }
                >
                    <Segmented
                        label={say('Language of the message', 'संदेश की भाषा', 'संदेशाची भाषा')}
                        value={message.language}
                        onChange={lang => setMessage({ ...message, language: lang, text: reminder(message.task, lang, facilities) })}
                        options={[{ value: 'mr', label: 'मराठी' }, { value: 'hi', label: 'हिन्दी' }, { value: 'en', label: 'English' }]}
                        className="mb-4 max-w-sm"
                    />
                    <label htmlFor="sms-text" className="label">{say('Message', 'संदेश', 'संदेश')}</label>
                    <textarea id="sms-text" lang={message.language} rows={5} value={message.text} onChange={e => setMessage({ ...message, text: e.target.value })} className="input" />
                    <p className="mt-2 text-sm text-ink-2">
                        {say('Sent from this phone’s SIM as an ordinary SMS.', 'इस फ़ोन के सिम से साधारण SMS के रूप में भेजा जाएगा।', 'या फोनच्या सिमवरून साधा SMS म्हणून पाठवला जाईल.')}
                    </p>
                </Dialog>
            )}
        </Page>
    );
}
