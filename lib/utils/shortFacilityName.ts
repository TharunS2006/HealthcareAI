/**
 * "Primary Health Centre, Dhandarphal" becomes "PHC Dhandarphal". Lists and
 * notifications have room for the short form; the detail view shows the full
 * name. No imports here: the relay reads this file too, for the alerts of an
 * unanswered emergency, so a name that is not text must not stop it.
 */
export function shortFacilityName(name: string): string {
    return String(name ?? '')
        .replace(/Sub-Centre \/ Ayushman Arogya Mandir/i, 'SC')
        .replace(/Primary Health Centre/i, 'PHC')
        .replace(/Community Health Centre/i, 'CHC')
        .replace(/Sub-District Hospital/i, 'SDH')
        .replace(/District Hospital/i, 'DH')
        .replace(/Sub-Centre/i, 'SC')
        .replace(/\s*(?:,|\s—)\s+/, ' ')
        .trim();
}
