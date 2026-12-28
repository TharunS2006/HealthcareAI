/**
 * The referral that travels with the patient.
 *
 * A referral raised without signal stays on the sender's phone until the phone
 * finds some, while the patient is already on the road. The slip carries the
 * referral itself in a QR code: the receiving facility reads it and has the
 * reason, the readings and the urgency with no network at either end.
 *
 * What is in the code: what the receiving clinician needs, and the ids that
 * let this copy and the sender's become one record when the network returns
 * (mergeReferral in workflow.ts). No telephone number, ABHA number or
 * location. It is packed, not encrypted: a slip is as private as any paper
 * that travels with a patient.
 *
 * How it is written: JSON, one byte a letter for English and Devanagari, a
 * checksum, then one of two forms. Where the site has an address to print
 * (replyLink.ts), that address and the bytes as digits: the camera of any
 * phone opens it, so a hospital without the app reads the referral and answers
 * it. Otherwise Base45 (RFC 9285), the alphabet of a QR code's own compact
 * mode, which only the app opens. A handheld scanner types either into a box
 * like a keyboard, which it cannot do with Marathi letters.
 *
 * A copy read from a slip is marked `fromSlip`. Long text may have been cut,
 * so it never overrules the sender's copy, and never starts a referral on the
 * network (server/relay/app.ts).
 */

import { can, type StaffRole } from '../auth/permissions';
import { assessDangerSigns, cohortOf, dangerSign } from '../triage/dangerSigns';
import { shortFacilityName } from '../utils/shortFacilityName';
import type { ReferralRecord, TriagePriority, Vitals } from '../../types/patient';
import type { ReferralActor, ReferralEvent } from '../../types/referral';
import { slipAddress } from './replyLink';
import { requirementInputOf, type FacilityRef } from './workflow';

const PREFIX = 'NMR1:';
/** A code ends with this, so one cut short is noticed and a last space is never lost. */
const END = ':';

/** Content that still fits a QR code of 97 modules a side at error correction M: readable from paper with a phone. */
const MAX_BYTES = 636;
/** The bits such a code (version 20) holds. */
const MAX_BITS = 5352;

/** The same limit behind an address: what is left after its letters and the two segments' headers, as digits. */
function maxBytesAfter(address: string): number {
    const digits = Math.floor((MAX_BITS - 20 - 14 - 8 * address.length) / 10) * 3 - 1;
    return Math.floor(digits / 17) * 7 - 4;
}

// ── bytes ────────────────────────────────────────────────────────────────────

const ESCAPE = 0x7f;

/** One byte a letter for ASCII and Devanagari, four for anything else. */
function toBytes(text: string): number[] {
    const out: number[] = [];
    for (const ch of text) {
        const c = ch.codePointAt(0)!;
        if (c < ESCAPE) out.push(c);
        else if (c >= 0x900 && c <= 0x97f) out.push(0x80 + c - 0x900);
        else out.push(ESCAPE, c >> 16, (c >> 8) & 0xff, c & 0xff);
    }
    return out;
}

function fromBytes(bytes: number[]): string {
    let text = '';
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b === ESCAPE) {
            text += String.fromCodePoint((bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]);
            i += 3;
        } else text += String.fromCharCode(b < 0x80 ? b : 0x900 + b - 0x80);
    }
    return text;
}

/** CRC-32, so a code with one character misread is refused rather than half believed. */
function checksum(bytes: number[]): number[] {
    let crc = ~0;
    for (const b of bytes) {
        crc ^= b;
        for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    crc = ~crc >>> 0;
    return [crc >>> 24, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff];
}

const BASE45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function toBase45(bytes: number[]): string {
    let out = '';
    for (let i = 0; i < bytes.length; i += 2) {
        const pair = i + 1 < bytes.length;
        let n = pair ? bytes[i] * 256 + bytes[i + 1] : bytes[i];
        for (let k = 0; k < (pair ? 3 : 2); k++) {
            out += BASE45[n % 45];
            n = Math.floor(n / 45);
        }
    }
    return out;
}

function fromBase45(text: string): number[] | null {
    const digits = [...text].map(ch => BASE45.indexOf(ch));
    if (digits.includes(-1) || digits.length % 3 === 1) return null;
    const out: number[] = [];
    for (let i = 0; i < digits.length; i += 3) {
        const pair = i + 2 < digits.length;
        const n = digits[i] + digits[i + 1] * 45 + (pair ? digits[i + 2] * 2025 : 0);
        if (n > (pair ? 0xffff : 0xff)) return null;
        if (pair) out.push(n >> 8, n & 0xff);
        else out.push(n);
    }
    return out;
}

/** Seven bytes as seventeen digits; fewer at the end, by this many. */
const DIGITS_FOR = [0, 3, 5, 8, 10, 13, 15, 17];

function toDigits(bytes: number[]): string {
    let out = '1';
    for (let i = 0; i < bytes.length; i += 7) {
        const chunk = bytes.slice(i, i + 7);
        const n = chunk.reduce((sum, b) => sum * BigInt(256) + BigInt(b), BigInt(0));
        out += n.toString().padStart(DIGITS_FOR[chunk.length], '0');
    }
    return out;
}

/** The first digit is the version. */
function fromDigits(text: string): number[] | null {
    const out: number[] = [];
    for (let i = 1; i < text.length; i += 17) {
        const digits = text.slice(i, i + 17);
        const size = DIGITS_FOR.indexOf(digits.length);
        if (size < 1) return null;
        let n = BigInt(digits);
        const chunk: number[] = [];
        for (let k = 0; k < size; k++) {
            chunk.unshift(Number(n % BigInt(256)));
            n /= BigInt(256);
        }
        if (n > BigInt(0)) return null;
        out.push(...chunk);
    }
    return out;
}

// ── fields ───────────────────────────────────────────────────────────────────

const PRIORITY: Record<string, TriagePriority> = { E: 'EMERGENCY', U: 'URGENT', S: 'SEMI_URGENT', R: 'ROUTINE' };
const TRANSPORT: Record<string, ReferralRecord['transportMode']> = { 8: 'AMBULANCE_108', 2: 'AMBULANCE_102', S: 'SELF', P: 'PUBLIC_TRANSPORT' };
const AVPU: Record<string, NonNullable<Vitals['consciousness']>> = { A: 'ALERT', V: 'VOICE', P: 'PAIN', U: 'UNRESPONSIVE' };
const NOT_MEASURED: Record<string, NonNullable<Vitals['notMeasured']>[number]> = { s: 'spo2', b: 'bloodPressure', r: 'respiratoryRate' };

const keyOf = <T extends string>(map: Record<string, T>, value: T | undefined) => Object.keys(map).find(k => map[k] === value);

/** A step as the slip writes it: event id, time, and who: user id, name, role. */
type Step = [id: string, at: number, userId: string, name: string, role: string];

export interface SlipFields {
    i: string;
    p: string;
    n: string;
    a: number;
    g: string;
    f: string;
    t: string;
    u?: string;
    w?: string;
    /** The CREATE. */
    c: Step;
    /** The re-routing that made `t` the receiving facility, if there was one. */
    k?: Step;
    r: string;
    s?: string;
    v?: Record<string, unknown>;
    o?: string;
    /** The key to answer with. */
    y?: string;
}

const stepOf = (e: ReferralEvent): Step => [e.id, Date.parse(e.at), e.actor.userId, e.actor.name, e.actor.role];

function packVitals(v: Vitals): Record<string, unknown> {
    return {
        s: v.spo2,
        h: v.heartRate,
        b: v.bloodPressure && [v.bloodPressure.systolic, v.bloodPressure.diastolic],
        t: v.temperature,
        r: v.respiratoryRate,
        g: v.bloodGlucose,
        w: v.weight,
        c: keyOf(AVPU, v.consciousness),
        p: v.isPregnant ? 1 : undefined,
        q: v.gestationalWeeks,
        d: v.recentDelivery ? 1 : undefined,
        m: v.childAgeMonths,
        y: v.ageYears,
        x: v.notMeasured?.map(n => keyOf(NOT_MEASURED, n)).join('') || undefined,
        z: v.dangerSigns?.length ? v.dangerSigns : undefined,
    };
}

/** Everything the slip says, before any of it is cut to fit. */
export function slipFields(ref: ReferralRecord): SlipFields {
    const create = ref.timeline.find(e => e.action === 'CREATE') ?? ref.timeline[0];
    const rerouted = [...ref.timeline].reverse().find(e => e.action === 'REROUTE');
    return {
        i: ref.id,
        p: ref.patientId,
        n: ref.patientName,
        a: ref.patientAge,
        g: ref.patientGender,
        f: ref.fromFacilityId,
        t: ref.toFacilityId,
        u: keyOf(PRIORITY, ref.priority),
        w: keyOf(TRANSPORT, ref.transportMode),
        c: stepOf(create),
        ...(rerouted ? { k: stepOf(rerouted) } : {}),
        r: ref.reason,
        s: ref.clinicalSummary || undefined,
        v: ref.vitalsAtReferral && packVitals(ref.vitalsAtReferral),
        o: ref.parentReferralId,
        y: ref.replyKey,
    };
}

const sizeOf = (fields: SlipFields) => toBytes(JSON.stringify(fields)).length;

/** `text` with its end cut off until the whole fits. */
function cut(text: string, fits: (shorter: string) => boolean): string {
    if (fits(text)) return text;
    const letters = [...text];
    let low = 0, high = letters.length;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (fits(`${letters.slice(0, mid).join('')}…`)) low = mid;
        else high = mid - 1;
    }
    return `${letters.slice(0, low).join('')}…`;
}

export function packSlip(fields: SlipFields | Record<string, unknown>, address: string | null = null): string {
    const bytes = toBytes(JSON.stringify(fields));
    const whole = [...bytes, ...checksum(bytes)];
    return address ? `${address}${toDigits(whole)}` : `${PREFIX}${toBase45(whole)}${END}`;
}

/** The text of the slip's QR code. The summary is cut before the reason. */
export function slipCode(ref: ReferralRecord, address = slipAddress(ref)): string {
    const max = address ? maxBytesAfter(address) : MAX_BYTES;
    const fields = slipFields(ref);
    fields.n = cut(fields.n, n => n.length <= 60);
    if (sizeOf(fields) > max && fields.s) {
        const summary = cut(fields.s, s => sizeOf({ ...fields, s }) <= max);
        fields.s = summary === '…' ? undefined : summary;
    }
    fields.r = cut(fields.r, r => sizeOf({ ...fields, r }) <= max);
    return packSlip(fields, address);
}

// ── reading ──────────────────────────────────────────────────────────────────

export type SlipProblem = 'NOT_A_SLIP' | 'DAMAGED' | 'NEWER_VERSION';
export type SlipReading = { ok: true; referral: ReferralRecord } | { ok: false; problem: SlipProblem };

/** Whether text typed or scanned into some other box is a referral slip. */
export const looksLikeSlip = (text: string) => /^\s*NMR\d+:/.test(text) || ADDRESSED.test(text.trim());
/** A slip's address, from whichever site printed it: what counts is the digits. */
const ADDRESSED = /^https:\/\/[^\s#]+\/reply#(\d{40,})$/;

const isId = (v: unknown): v is string => typeof v === 'string' && /^[\w:.-]{1,120}$/.test(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 10_000;
const optionalNumber = (v: unknown) => v === undefined || isNumber(v);

function readStep(raw: unknown): { id: string; at: string; userId: string; name: string; role: StaffRole } | null {
    if (!Array.isArray(raw)) return null;
    const [id, at, userId, name, role] = raw as unknown[];
    if (!isId(id) || !isId(userId) || !isText(name, 120) || typeof at !== 'number' || !(at > 0 && at < 8.64e15)) return null;
    // Only staff who may refer raise or re-route one.
    if (typeof role !== 'string' || !can(role as StaffRole, 'referral:create')) return null;
    return { id, at: new Date(at).toISOString(), userId, name, role: role as StaffRole };
}

function readVitals(raw: unknown): Vitals | null {
    if (!raw || typeof raw !== 'object') return null;
    const v = raw as Record<string, unknown>;
    if (!isNumber(v.s) || !isNumber(v.h) || ![v.t, v.r, v.g, v.w, v.q, v.m, v.y].every(optionalNumber)) return null;
    const bp = v.b as unknown[] | undefined;
    if (bp !== undefined && !(Array.isArray(bp) && bp.length === 2 && bp.every(isNumber))) return null;
    const signs = Array.isArray(v.z) ? v.z.map(id => dangerSign(id as never)?.id).filter(id => id !== undefined) : [];
    const missing = typeof v.x === 'string' ? [...v.x].map(k => NOT_MEASURED[k]).filter(Boolean) : [];
    const vitals: Vitals = { spo2: v.s, heartRate: v.h, injuryType: '' };
    if (bp) vitals.bloodPressure = { systolic: bp[0] as number, diastolic: bp[1] as number };
    if (isNumber(v.t)) vitals.temperature = v.t;
    if (isNumber(v.r)) vitals.respiratoryRate = v.r;
    if (isNumber(v.g)) vitals.bloodGlucose = v.g;
    if (isNumber(v.w)) vitals.weight = v.w;
    if (typeof v.c === 'string' && AVPU[v.c]) vitals.consciousness = AVPU[v.c];
    if (v.p) vitals.isPregnant = true;
    if (isNumber(v.q)) vitals.gestationalWeeks = v.q;
    if (v.d) vitals.recentDelivery = true;
    if (isNumber(v.m)) vitals.childAgeMonths = v.m;
    if (isNumber(v.y)) vitals.ageYears = v.y;
    if (missing.length) vitals.notMeasured = missing;
    if (signs.length) vitals.dangerSigns = signs;
    return vitals;
}

/**
 * The referral a slip's code carries, as this device would hold it: CREATED,
 * with the sender's own first step (and the last re-routing), so the copy that
 * arrives over the network later is the same referral. `facilityOf` names the
 * facilities from this device's list; one it does not know keeps its id.
 */
export function readSlipCode(text: string, facilityOf: (id: string) => FacilityRef | undefined): SlipReading {
    const failed = (problem: SlipProblem): SlipReading => ({ ok: false, problem });
    const code = text.trim();
    if (!looksLikeSlip(code)) return failed('NOT_A_SLIP');
    const digits = ADDRESSED.exec(code)?.[1];
    if (digits ? !digits.startsWith('1') : !code.startsWith(PREFIX)) return failed('NEWER_VERSION');
    if (!digits && (code.length <= PREFIX.length || !code.endsWith(END))) return failed('DAMAGED');
    const bytes = digits ? fromDigits(digits) : fromBase45(code.slice(PREFIX.length, -END.length));
    if (!bytes || bytes.length < 5) return failed('DAMAGED');
    const content = bytes.slice(0, -4);
    if (checksum(content).join() !== bytes.slice(-4).join()) return failed('DAMAGED');

    let f: Record<string, unknown>;
    try {
        f = JSON.parse(fromBytes(content)) as Record<string, unknown>;
    } catch {
        return failed('DAMAGED');
    }
    const created = readStep(f?.c);
    const rerouted = f?.k === undefined ? undefined : readStep(f.k);
    const vitals = f?.v === undefined ? undefined : readVitals(f.v);
    const priority = PRIORITY[String(f?.u)];
    const transportMode = TRANSPORT[String(f?.w)];
    if (!created || rerouted === null || vitals === null || !priority || !transportMode
        || !isId(f.i) || !isId(f.p) || !isId(f.f) || !isId(f.t) || f.f === f.t || (f.o !== undefined && !isId(f.o))
        || (f.y !== undefined && !(typeof f.y === 'string' && /^[0-9A-Z]{8,24}$/.test(f.y)))
        || !isText(f.n, 200) || !f.n || !isNumber(f.a) || !['M', 'F', 'O'].includes(String(f.g))
        || !isText(f.r, 4000) || !f.r || (f.s !== undefined && !isText(f.s, 4000))) return failed('DAMAGED');

    const from = facilityOf(f.f) ?? { id: f.f, name: f.f, type: 'SC' as const };
    const to = facilityOf(f.t) ?? { id: f.t, name: f.t, type: 'PHC' as const };
    const actorOf = (s: { userId: string; name: string; role: StaffRole }): ReferralActor =>
        ({ userId: s.userId, name: s.name, role: s.role, facilityId: from.id, facilityName: from.name });
    const timeline: ReferralEvent[] = [
        { id: created.id, action: 'CREATE', fromStatus: null, toStatus: 'CREATED', at: created.at, actor: actorOf(created) },
    ];
    if (rerouted) timeline.push({ id: rerouted.id, action: 'REROUTE', fromStatus: 'REJECTED', toStatus: 'CREATED', at: rerouted.at, actor: actorOf(rerouted) });
    const last = timeline[timeline.length - 1].at;

    return {
        ok: true,
        referral: {
            id: f.i,
            patientId: f.p,
            patientName: f.n,
            patientAge: f.a,
            patientGender: f.g as ReferralRecord['patientGender'],
            fromFacilityId: from.id,
            fromFacilityName: from.name,
            fromFacilityType: from.type,
            toFacilityId: to.id,
            toFacilityName: to.name,
            toFacilityType: to.type,
            reason: f.r,
            priority,
            status: 'CREATED',
            referredBy: created.name,
            referredByUserId: created.userId,
            referredAt: created.at,
            updatedAt: last,
            lastUpdatedAt: last,
            transportMode,
            clinicalSummary: f.s as string | undefined,
            vitalsAtReferral: vitals,
            parentReferralId: f.o as string | undefined,
            ...(f.y ? { replyKey: f.y as string } : {}),
            timeline,
            comments: [],
            fromSlip: true,
        },
    };
}

// ── SMS ──────────────────────────────────────────────────────────────────────

const SMS_LENGTH = 160;
const SMS_PRIORITY: Record<TriagePriority, string> = { EMERGENCY: 'EMERGENCY', URGENT: 'URGENT', SEMI_URGENT: 'Semi-urgent', ROUTINE: 'Routine' };
const SMS_TRANSPORT: Record<ReferralRecord['transportMode'], string> = { AMBULANCE_108: 'by 108', AMBULANCE_102: 'by 102', SELF: 'own transport', PUBLIC_TRANSPORT: 'public transport' };

/**
 * What to text the receiving facility when the app has no network: one message
 * in plain English letters, so it goes as a single SMS on any phone. It never
 * names the patient and leaves out the typed reason, which might: an SMS is
 * not private. The number on the slip says who it is about.
 *
 * `link` (smsReplyLink) goes after it, for the facility to read more and
 * answer: a second SMS, which phones join to the first.
 */
export function slipSms(ref: ReferralRecord, link: string | null = null): string {
    const v = ref.vitalsAtReferral;
    const { reason, clinicalSummary } = requirementInputOf(ref);
    const complaint = [reason, clinicalSummary].filter(Boolean).join('. ');
    const child = typeof v?.childAgeMonths === 'number' || ref.patientAge < 5;
    const cohort = cohortOf({ isPregnant: v?.isPregnant, recentDelivery: v?.recentDelivery, injuryType: complaint }, child);
    // "Convulsion / fit (now or since the illness began)" is "Convulsion" here.
    const signs = assessDangerSigns({ ...cohort, ticked: v?.dangerSigns, text: complaint }).map(s => s.label.split(/ \/ | \(/)[0]);
    const readings = [
        v?.bloodPressure && `BP ${v.bloodPressure.systolic}/${v.bloodPressure.diastolic}`,
        v?.spo2 && `SpO2 ${v.spo2}`,
        v?.heartRate && `pulse ${v.heartRate}`,
    ].filter(Boolean).join(' ');
    const plain = (s: string) => s.replace(/[^\x20-\x7e]+/g, ' ').trim();

    const lead = `${SMS_PRIORITY[ref.priority]} referral ${ref.id}. ${ref.patientGender === 'O' ? '' : `${ref.patientGender} `}${ref.patientAge}${v?.isPregnant ? ', pregnant' : ''}.`;
    const tail = `From ${plain(shortFacilityName(ref.fromFacilityName))}, ${SMS_TRANSPORT[ref.transportMode]}.`;
    let text = lead;
    // As much as one message holds, in the order a doctor asks for it.
    for (const part of [readings, ...signs].filter(Boolean)) {
        if (`${text} ${part}. ${tail}`.length <= SMS_LENGTH) text += ` ${part}.`;
    }
    const first = `${text} ${tail}`.slice(0, SMS_LENGTH);
    return link ? `${first} Details and reply: ${link}` : first;
}
