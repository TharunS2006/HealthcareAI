/**
 * Text with a "Translate" control, for referral reasons, clinical summaries
 * and the messages between centres, which one centre writes in its language
 * and another reads in its own.
 *
 * Shown only when the relay has Bhashini configured and the user is signed in
 * to the network. The translation is labelled as machine translation: it helps
 * a reader understand a note, it does not replace asking the sender.
 */

'use client';

import { useEffect, useState } from 'react';
import { useSay } from '@/lib/hooks/useSay';
import { useLanguageStore } from '@/stores/languageStore';
import { useAuthStore } from '@/stores/authStore';
import { bhashiniAvailable, guessLanguage, translate, type AppLanguage } from '@/lib/bhashini/client';

const NAMES: Record<AppLanguage, string> = { mr: 'मराठी', hi: 'हिन्दी', en: 'English' };
const LANGUAGES = Object.keys(NAMES) as AppLanguage[];

export default function TranslatableText({ text, className }: { text: string; className?: string }) {
    const say = useSay();
    const { language } = useLanguageStore();
    const ui = (['en', 'hi', 'mr'].includes(language) ? language : 'en') as AppLanguage;
    const hasToken = useAuthStore(s => Boolean(s.session?.token));
    const [available, setAvailable] = useState(false);
    const [open, setOpen] = useState(false);
    const [source, setSource] = useState<AppLanguage>(() => guessLanguage(text, ui));
    const [target, setTarget] = useState<AppLanguage>(ui);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ text: string; target: AppLanguage } | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        void (hasToken ? bhashiniAvailable() : Promise.resolve(false)).then(ok => { if (!cancelled) setAvailable(ok); });
        return () => { cancelled = true; };
    }, [hasToken]);

    // A reader's own language is the obvious target, unless the note is already in it.
    useEffect(() => {
        const guessed = guessLanguage(text, ui);
        setSource(guessed);
        setTarget(guessed === ui ? (ui === 'en' ? 'hi' : 'en') : ui);
        setResult(null);
    }, [text, ui]);

    const run = async () => {
        setBusy(true);
        setError(null);
        try {
            setResult({ text: await translate(text, source, target), target });
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Translation failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={className}>
            <span>{text}</span>
            {available && !open && (
                <button type="button" onClick={() => setOpen(true)} className="btn-text ml-2 text-sm">{say('Translate', 'अनुवाद करें', 'भाषांतर करा')}</button>
            )}
            {available && open && (
                <div className="mt-2 border-t pt-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-1.5">
                            {say('From', 'से', 'पासून')}
                            <select value={source} onChange={e => setSource(e.target.value as AppLanguage)} className="input input-sm w-auto">
                                {LANGUAGES.map(l => <option key={l} value={l}>{NAMES[l]}</option>)}
                            </select>
                        </label>
                        <label className="flex items-center gap-1.5">
                            {say('to', 'में', 'मध्ये')}
                            <select value={target} onChange={e => setTarget(e.target.value as AppLanguage)} className="input input-sm w-auto">
                                {LANGUAGES.filter(l => l !== source).map(l => <option key={l} value={l}>{NAMES[l]}</option>)}
                            </select>
                        </label>
                        <button type="button" disabled={busy || source === target} onClick={() => void run()} className="btn btn-sm">
                            {busy ? say('Translating', 'अनुवाद हो रहा है', 'भाषांतर सुरू आहे') : say('Translate', 'अनुवाद करें', 'भाषांतर करा')}
                        </button>
                        <button type="button" onClick={() => { setOpen(false); setResult(null); setError(null); }} className="btn-text">{say('Close', 'बंद करें', 'बंद करा')}</button>
                    </div>
                    {result && (
                        <p className="mt-2">
                            <span lang={result.target}>{result.text}</span>
                            <span className="block text-ink-2">{say('Machine translation by Bhashini. Confirm with the sender before acting on it.', 'भाषिणी द्वारा मशीनी अनुवाद। कार्रवाई से पहले भेजने वाले से पुष्टि करें।', 'भाषिणीचे यांत्रिक भाषांतर. कृती करण्यापूर्वी पाठवणाऱ्याकडून खात्री करा.')}</span>
                        </p>
                    )}
                    {error && <p role="alert" className="mt-2 text-red">{error}</p>}
                </div>
            )}
        </div>
    );
}
