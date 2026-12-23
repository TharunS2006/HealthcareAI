/**
 * Whether a person has checked the app's Hindi and Marathi.
 *
 * Both were written during development, and nobody has reviewed them. The
 * department's rule is that a translation is used only once the language cell
 * has approved it, so until `status` is changed here, with the reviewer and
 * the date, staff who read the app in Hindi or Marathi are told that it is a
 * draft (components/shared/DraftTranslationNotice.tsx).
 *
 * The danger signs have a record of their own. They need a clinician as well,
 * and an approval of the interface text must not clear them.
 */

export interface TextReview {
    status: 'DRAFT' | 'REVIEWED';
    reviewedBy: string | null;
    reviewedOn: string | null;
}

/** Everything on the screens, in Hindi and Marathi. */
export const INTERFACE_TEXT_REVIEW: TextReview = { status: 'DRAFT', reviewedBy: null, reviewedOn: null };

/** The names of the danger signs in Hindi and Marathi (lib/triage/dangerSigns.ts). */
export const CLINICAL_TEXT_REVIEW: TextReview = { status: 'DRAFT', reviewedBy: null, reviewedOn: null };
