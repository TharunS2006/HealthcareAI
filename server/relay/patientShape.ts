/**
 * What the relay accepts as a patient record.
 *
 * The relay is a courier: it does not own the record's shape, and an older or
 * newer build of the app may send fields this one has never heard of — those
 * pass. What is checked is what the relay and every device receiving the record
 * rely on, and what keeps one bad sender from filling the store: a usable id,
 * times that parse, a triage colour that exists, the parts a screen reads being
 * the kind of thing it expects, and a bounded size.
 *
 * @module server/relay/patientShape
 */

/** A record with its history; a voice note or image does not belong in one. */
export const MAX_PATIENT_BYTES = 256 * 1024;

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,79}$/;
const TRIAGE = new Set(['RED', 'YELLOW', 'GREEN']);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && Number.isFinite(Date.parse(String(v)));
const isText = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

/** Why this is not a patient record the relay will carry — null when it is. */
export function patientProblem(value: unknown): string | null {
    if (!isObject(value)) return 'body must be a patient record with an id';
    const p = value;
    if (typeof p.id !== 'string') return 'body must be a patient record with an id';
    if (!ID.test(p.id)) return 'patient id must be 3–80 letters, digits or - _ . :';
    if (p.timestamp !== undefined && !isTime(p.timestamp)) return 'timestamp (when the patient was registered) is not a time';
    if (p.updatedAt !== undefined && !isTime(p.updatedAt)) return 'updatedAt is not a time';
    if (p.timestamp === undefined && p.updatedAt === undefined) return 'the record carries no time: send timestamp or updatedAt';
    if (p.triageStatus !== undefined && !TRIAGE.has(p.triageStatus as string)) return 'triageStatus must be RED, YELLOW or GREEN';
    if (p.vitals !== undefined && !isObject(p.vitals)) return 'vitals must be an object';
    if (p.name !== undefined && !isText(p.name, 200)) return 'name must be text of at most 200 characters';
    if (p.registeredAtFacilityId !== undefined && !isText(p.registeredAtFacilityId, 80)) return 'registeredAtFacilityId must be a facility id';
    for (const list of ['visits', 'triageReviews', 'highRiskFlags'] as const) {
        if (p[list] !== undefined && !Array.isArray(p[list])) return `${list} must be a list`;
    }
    let size: number;
    try {
        size = Buffer.byteLength(JSON.stringify(p), 'utf8');
    } catch {
        return 'the record cannot be serialised';
    }
    if (size > MAX_PATIENT_BYTES) return `the record is ${Math.ceil(size / 1024)} KB — the relay carries at most ${MAX_PATIENT_BYTES / 1024} KB per patient`;
    return null;
}

/** A change stamped later than this far ahead of the relay's clock is a wrong device clock. */
export const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
