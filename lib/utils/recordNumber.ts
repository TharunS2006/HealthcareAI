/**
 * A patient's registration number as staff read it out: the last part of the
 * record's id, in capitals, a long one in groups of four. "p-gad-1001" is 1001
 * and "PAT-9F86D081884C7D65" is 9F86 D081 884C 7D65. The search on the OPD page
 * finds the record by it, with or without the spaces. A wristband's code holds
 * the whole id.
 */
export function recordNumber(id: string): string {
    const number = id.slice(id.lastIndexOf('-') + 1).toUpperCase();
    return number.length > 8 ? number.replace(/.{4}(?=.)/g, '$& ') : number;
}
