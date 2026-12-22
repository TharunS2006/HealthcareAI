/**
 * A patient's registration number as staff read it out: the last part of the
 * record's id, in capitals. "p-gad-1001" is 1001 and "PAT-1A2B3C4D" is
 * 1A2B3C4D. Typed in the search on the OPD page it finds the record, because
 * the id ends in it. A wristband's code holds the whole id.
 */
export const recordNumber = (id: string): string => id.slice(id.lastIndexOf('-') + 1).toUpperCase();
