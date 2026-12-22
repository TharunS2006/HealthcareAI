/**
 * The assistant: a panel beside the page, open to staff and public.
 *
 * It answers in two layers, in this order:
 *   1. lib/chat/retrieve.ts looks the question up in the app's own facility,
 *      threshold and entitlement data. It cannot invent a fact, and it works
 *      with the network down.
 *   2. lib/chat/cloudClient.ts asks the online assistant (a model the department
 *      hosts, or a third-party one), only when the first finds nothing and the
 *      device is online. Phone, Aadhaar and ABHA numbers are taken out of the
 *      question before it is sent (lib/chat/redact.ts).
 *
 * A signed-in worker is pointed to the screens their role can open; a visitor
 * gets the same facts and only the public pages. The assistant never states a
 * dose and never lowers a triage priority: the first layer only reads the
 * thresholds, and the second is told so in its brief.
 *
 * It opens from the header ("Help"), from the menu on a phone and from
 * Home, and carries the 108 and 102 numbers at its top: nobody should have to
 * scroll a conversation to find the ambulance.
 */

'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { askCloud, MAX_QUESTION_CHARS, type CloudResult } from '@/lib/chat/cloudClient';
import { renderAnswer } from '@/lib/chat/renderAnswer';
import { retrieveOffline } from '@/lib/chat/retrieve';
import { isInScope, outOfScopeReply } from '@/lib/chat/scopeGuard';
import { useSay } from '@/lib/hooks/useSay';
import { useAuthStore } from '@/stores/authStore';
import { useLanguageStore } from '@/stores/languageStore';
import { useShellStore } from '@/stores/shellStore';
import Icon from '@/components/ui/Icon';
import { useOverlay } from '@/components/ui/useOverlay';

interface Turn {
    question: string;
    answer: string;
    /** The line under the answer: where it came from. None when nothing was answered. */
    from?: string;
    link?: { href: string; label: string };
}

export default function ChatAssistant() {
    const role = useAuthStore(s => s.session?.role ?? null);
    const language = useLanguageStore(s => s.language);
    const say = useSay();
    const isOpen = useShellStore(state => state.assistantOpen);
    const setIsOpen = useShellStore(state => state.setAssistantOpen);
    const [draft, setDraft] = useState('');
    const [turns, setTurns] = useState<Turn[]>([]);
    const [isThinking, setIsThinking] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLElement>(null);
    useOverlay(isOpen, panelRef, () => setIsOpen(false));

    // A visitor is not told to ask the Medical Officer they do not have.
    const isStaff = Boolean(role);

    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }, [turns, isThinking]);

    /** Nothing answered: why, and who to ask instead. */
    const noAnswer = (reason: CloudResult['reason']): string => {
        if (reason === 'busy') {
            return say(
                'The online assistant is busy. Try again in a minute.',
                'ऑनलाइन सहायक अभी व्यस्त है। एक मिनट बाद फिर कोशिश करें।',
                'ऑनलाइन सहाय्यक सध्या व्यस्त आहे. एका मिनिटाने पुन्हा प्रयत्न करा.'
            );
        }
        if (!isStaff) {
            return say(
                'No information available on this. Contact the nearest health facility, or the health helpline 104.',
                'इस विषय में जानकारी उपलब्ध नहीं है। नज़दीकी स्वास्थ्य केंद्र या स्वास्थ्य हेल्पलाइन 104 से संपर्क करें।',
                'याविषयी माहिती उपलब्ध नाही. जवळची आरोग्य संस्था किंवा आरोग्य हेल्पलाइन 104 यांच्याशी संपर्क साधा.'
            );
        }
        const askMo = say('Contact the Medical Officer.', 'चिकित्सा अधिकारी से संपर्क करें।', 'वैद्यकीय अधिकाऱ्यांशी संपर्क साधा.');
        if (reason === 'offline') {
            return `${say('No information available on this. The online assistant requires a network connection.', 'इस विषय में जानकारी उपलब्ध नहीं है। ऑनलाइन सहायक के लिए नेटवर्क आवश्यक है।', 'याविषयी माहिती उपलब्ध नाही. ऑनलाइन सहाय्यकासाठी नेटवर्क आवश्यक आहे.')} ${askMo}`;
        }
        if (reason === 'restricted') {
            return `${say('No information available on this. For the online assistant, sign out and sign in again with a network connection.', 'इस विषय में जानकारी उपलब्ध नहीं है। ऑनलाइन सहायक के लिए साइन आउट करें और नेटवर्क रहते फिर साइन इन करें।', 'याविषयी माहिती उपलब्ध नाही. ऑनलाइन सहाय्यकासाठी साइन आउट करा आणि नेटवर्क असताना पुन्हा साइन इन करा.')} ${askMo}`;
        }
        return `${say('No information available on this. The online assistant is not available at present.', 'इस विषय में जानकारी उपलब्ध नहीं है। ऑनलाइन सहायक अभी उपलब्ध नहीं है।', 'याविषयी माहिती उपलब्ध नाही. ऑनलाइन सहाय्यक सध्या उपलब्ध नाही.')} ${askMo}`;
    };

    const answer = async (question: string): Promise<Omit<Turn, 'question'>> => {
        const local = retrieveOffline(question, { role, language });
        if (local) {
            return { answer: local.text, link: local.link, from: local.pointer ? undefined : `${say('Source', 'स्रोत', 'स्रोत')}: ${local.source}.` };
        }

        // Declined before anything is sent, so that a question outside the
        // subject never becomes a request and never reads as "no network".
        if (!isInScope(question)) return { answer: outOfScopeReply(language, isStaff) };

        const cloud = await askCloud(question, { role, language });
        const removed = cloud.redacted
            ? say(
                `${cloud.redacted} ${cloud.redacted === 1 ? 'number was' : 'numbers were'} removed before the question was sent.`,
                `सवाल भेजने से पहले ${cloud.redacted} नंबर हटाया गया।`,
                `प्रश्न पाठवण्यापूर्वी ${cloud.redacted} क्रमांक काढला.`
            )
            : '';
        if (!cloud.answer) return { answer: noAnswer(cloud.reason), from: removed || undefined };
        const assistant = say('Online assistant', 'ऑनलाइन सहायक', 'ऑनलाइन सहाय्यक');
        return { answer: cloud.answer, from: `${assistant}${cloud.model ? ` (${cloud.model})` : ''}. ${removed}`.trim() };
    };

    const handleAsk = async (event: React.FormEvent) => {
        event.preventDefault();
        const question = draft.trim();
        if (!question || isThinking) return;
        setDraft('');
        setIsThinking(true);
        const reply = await answer(question);
        setTurns(before => [...before, { question, ...reply }]);
        setIsThinking(false);
    };

    if (!isOpen) return null;

    const title = say('Help', 'सहायता', 'मदत');
    return (
        <div className="fixed inset-0 z-[65]">
            <div className="absolute inset-0 bg-[rgb(0_0_0/0.45)] sm:bg-[rgb(0_0_0/0.2)]" onClick={() => setIsOpen(false)} aria-hidden="true" />
            <section
                ref={panelRef}
                data-overlay
                role="dialog"
                aria-modal="true"
                aria-label={title}
                tabIndex={-1}
                className="absolute inset-y-0 right-0 flex w-full flex-col bg-page pb-[var(--sab)] pl-[var(--sal)] pr-[var(--sar)] pt-[var(--sat)] shadow-pop outline-none sm:w-[27rem] sm:pl-0"
            >
                <header className="pop-head">
                    <h2>{title}</h2>
                    <button type="button" onClick={() => setIsOpen(false)} aria-label={say('Close', 'बंद करें', 'बंद करा')} className="pop-close touch-target">
                        <Icon name="close" className="h-6 w-6" />
                    </button>
                </header>

                <p className="border-b border-red bg-red-tint px-4 py-2 text-sm text-red">
                    <strong className="font-semibold">
                        {say('In an emergency, call 108. For delivery, call 102.', 'आपातकाल में 108 पर कॉल करें। प्रसव के लिए 102 पर कॉल करें।', 'आपत्कालीन स्थितीत 108 वर कॉल करा. प्रसूतीसाठी 102 वर कॉल करा.')}
                    </strong>{' '}
                    <Link href="/emergency" onClick={() => setIsOpen(false)} className="underline underline-offset-2">
                        {say('All emergency numbers', 'सभी आपातकालीन नंबर', 'सर्व आपत्कालीन क्रमांक')}
                    </Link>
                </p>

                <div ref={scrollRef} className="flex-1 space-y-5 overflow-y-auto px-4 py-4 text-base" aria-live="polite">
                    <p className="text-ink-2">
                        {isStaff
                            ? say(
                                'Information on danger signs, referral, facilities, free services and clinic days.',
                                'खतरे के संकेत, रेफरल, केंद्र, नि:शुल्क सेवाओं और क्लिनिक के दिनों की जानकारी।',
                                'धोक्याची लक्षणे, संदर्भ, संस्था, मोफत सेवा आणि क्लिनिकचे दिवस यांची माहिती.'
                            )
                            : say(
                                'Information on health facilities, clinic days, free services and treatment.',
                                'स्वास्थ्य केंद्र, क्लिनिक के दिन, नि:शुल्क सेवाओं और इलाज की जानकारी।',
                                'आरोग्य संस्था, क्लिनिकचे दिवस, मोफत सेवा आणि उपचार यांची माहिती.'
                            )}
                    </p>

                    {turns.map((turn, i) => (
                        <div key={i}>
                            <p className="bg-brand-tint px-3 py-1.5 font-semibold text-brand">{turn.question}</p>
                            <div className="mt-2 space-y-1">{renderAnswer(turn.answer)}</div>
                            {turn.link && (
                                <p className="mt-2">
                                    <Link href={turn.link.href} onClick={() => setIsOpen(false)} className="link">{turn.link.label}</Link>
                                </p>
                            )}
                            {turn.from && <p className="mt-1.5 text-sm text-ink-2">{turn.from}</p>}
                        </div>
                    ))}

                    {isThinking && <p className="text-ink-2">{say('Searching', 'खोज जारी है', 'शोध सुरू आहे')}</p>}
                </div>

                <form onSubmit={handleAsk} className="shrink-0 border-t border-brand-line bg-wash px-4 py-3">
                    <div className="flex gap-2">
                        <input
                            id="nalammesh-assistant-input"
                            data-autofocus
                            value={draft}
                            onChange={e => setDraft(e.target.value)}
                            maxLength={MAX_QUESTION_CHARS}
                            placeholder={isStaff
                                ? say('Where do I refer a red case?', 'RED केस कहाँ रेफर करें?', 'RED रुग्ण कुठे पाठवावा?')
                                : say('Where can I get an X-ray?', 'एक्स-रे कहाँ होता है?', 'एक्स-रे कुठे होतो?')}
                            aria-label={title}
                            className="input min-w-0 flex-1"
                        />
                        <button type="submit" disabled={isThinking || !draft.trim()} className="btn btn-primary">{say('Ask', 'पूछें', 'विचारा')}</button>
                    </div>
                    <p className="mt-2 text-xs text-ink-2">
                        {isStaff
                            ? say(
                                'For information only. Not a diagnosis, and medicine doses are not given. Confirm with the Medical Officer.',
                                'केवल जानकारी के लिए। यह निदान नहीं है, और दवा की मात्रा नहीं बताई जाती। चिकित्सा अधिकारी से पुष्टि करें।',
                                'फक्त माहितीसाठी. हे निदान नाही, आणि औषधाची मात्रा सांगितली जात नाही. वैद्यकीय अधिकाऱ्यांकडून खात्री करा.'
                            )
                            : say(
                                'For information only. Not a diagnosis, and medicine doses are not given. Consult a doctor before acting on it.',
                                'केवल जानकारी के लिए। यह निदान नहीं है, और दवा की मात्रा नहीं बताई जाती। कोई भी कदम उठाने से पहले डॉक्टर से परामर्श करें।',
                                'फक्त माहितीसाठी. हे निदान नाही, आणि औषधाची मात्रा सांगितली जात नाही. कृती करण्यापूर्वी डॉक्टरांचा सल्ला घ्या.'
                            )}{' '}
                        {/* The numbers are taken out by the app; a name cannot be. */}
                        {say(
                            'Do not enter names. Phone, Aadhaar and ABHA numbers are removed before a question is sent.',
                            'नाम दर्ज न करें। फ़ोन, आधार और ABHA नंबर सवाल भेजने से पहले हटा दिए जाते हैं।',
                            'नावे लिहू नका. फोन, आधार आणि ABHA क्रमांक प्रश्न पाठवण्यापूर्वी काढले जातात.'
                        )}
                    </p>
                </form>
            </section>
        </div>
    );
}
