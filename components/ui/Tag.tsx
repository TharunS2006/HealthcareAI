/**
 * Small labels. A triage priority is always a word on its colour, because one
 * man in twelve cannot tell the red from the green. Everything that is not a
 * priority is an outline.
 */

'use client';

import type { ReactNode } from 'react';
import { useSay, type Say } from '@/lib/hooks/useSay';
import type { TriagePriority } from '@/types/patient';

export function Tag({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <span className={`tag ${className}`}>{children}</span>;
}

const COLOUR: Record<string, string> = { RED: 'tag-red', YELLOW: 'tag-yellow', GREEN: 'tag-green' };
const AS_PRIORITY: Record<string, TriagePriority> = { RED: 'EMERGENCY', YELLOW: 'URGENT', GREEN: 'ROUTINE' };

/** The colour itself, for the triage result and the wristband. Everywhere else a patient is an emergency, urgent or routine. */
export function levelWord(level: string | null | undefined, say: Say): string {
    if (level === 'RED') return say('Red', 'लाल', 'लाल');
    if (level === 'YELLOW') return say('Yellow', 'पीला', 'पिवळा');
    if (level === 'GREEN') return say('Green', 'हरा', 'हिरवा');
    return say('Not triaged', 'ट्राइएज नहीं', 'ट्राइएज नाही');
}

export function ColourTag({ level, className = '' }: { level: string | null | undefined; className?: string }) {
    const say = useSay();
    return <span className={`tag ${COLOUR[level ?? ''] ?? ''} ${className}`}>{levelWord(level, say)}</span>;
}

export function priorityWord(priority: TriagePriority, say: Say): string {
    switch (priority) {
        case 'EMERGENCY': return say('Emergency', 'आपातकालीन', 'आपत्कालीन');
        case 'URGENT': return say('Urgent', 'तत्काल', 'तातडीचे');
        case 'SEMI_URGENT': return say('Soon', 'जल्दी', 'लवकर');
        case 'ROUTINE': return say('Routine', 'सामान्य', 'सामान्य');
    }
}

/** Colour only for the two that must not wait. */
export function PriorityTag({ priority, className = '' }: { priority: TriagePriority; className?: string }) {
    const say = useSay();
    const colour = priority === 'EMERGENCY' ? 'tag-red' : priority === 'URGENT' ? 'tag-yellow' : '';
    return <span className={`tag shrink-0 ${colour} ${className}`}>{priorityWord(priority, say)}</span>;
}

/** A patient's triage, in the words a referral and the queue use for the same patient. */
export function TriageTag({ level, className = '' }: { level: string | null | undefined; className?: string }) {
    const say = useSay();
    const priority = AS_PRIORITY[level ?? ''];
    return priority ? <PriorityTag priority={priority} className={className} /> : <span className={`tag shrink-0 ${className}`}>{levelWord(level, say)}</span>;
}
