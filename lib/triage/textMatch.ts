/**
 * Finding phrases in a complaint as it was typed or dictated, in English,
 * Hindi, Marathi, or either of them in Roman letters. Used for the danger signs
 * (./dangerSigns.ts) and for the everyday complaints (./complaint.ts), so that
 * both read a complaint the same way.
 */

/** Clause boundaries: punctuation (including the danda) and "but"-type joins. */
export const CLAUSE_BREAK = /[,;.!?।॥\n|()[\]{}]+|\s+(?:but|however|though|although|pan|lekin|पण|परंतु|लेकिन|मगर|किंतु|परन्तु)\s+/iu;
/** Word separators inside a clause. */
export const WORD_BREAK = /[\s\-–—/\\:"'“”‘’`+*&]+/u;
// Terms keep their `*` markers, so they are split on whitespace and hyphens only.
const WORD_BREAK_FOR_TERMS = /[\s\-–—]+/u;

export function normalise(text: string): string {
    return text.normalize('NFC').toLowerCase()
        // ़ (nukta) and ँ (chandrabindu) are written inconsistently; ignore both.
        .replace(/[़]/g, '')
        .replace(/ँ/g, 'ं')
        // can't, can’t and cant are one word.
        .replace(/(\p{L})['’‘](?=\p{L})/gu, '$1')
        // One word for bleeding, spelt four ways.
        .replace(/रक्त[\s-]?(?:स्त्राव|स्राव|श्राव)/gu, 'रक्तस्त्राव');
}

/** A clause as words, ready to match. */
export const wordsOf = (clause: string): string[] => normalise(clause).split(WORD_BREAK).filter(Boolean);

/** A phrase: words in order; one ending in `*` matches any word that starts with it. */
export type Pattern = { tokens: string[]; prefix: boolean[] };

export function compile(phrase: string): Pattern {
    const raw = normalise(phrase).split(WORD_BREAK_FOR_TERMS).filter(Boolean);
    return {
        tokens: raw.map(t => (t.endsWith('*') ? t.slice(0, -1) : t)),
        prefix: raw.map(t => t.endsWith('*')),
    };
}

export function matchAt(words: readonly string[], i: number, p: Pattern): boolean {
    if (i + p.tokens.length > words.length) return false;
    for (let k = 0; k < p.tokens.length; k++) {
        const w = words[i + k];
        const t = p.tokens[k];
        if (p.prefix[k] ? !w.startsWith(t) : w !== t) return false;
    }
    return true;
}
