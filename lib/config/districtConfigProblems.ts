/**
 * What makes a district's facility list, or its config/district.json, unsafe
 * to build or to serve — one set of rules for two callers:
 *
 *   scripts/verify-district-config.mts   the file, before every build (prebuild)
 *   server/relay/app.ts                  each facility publish, over the whole
 *                                        list it would leave on the network
 *
 * A wrong parent id or a swapped latitude/longitude would otherwise surface as
 * a referral that goes nowhere. Pure: no node:fs, so it runs in the browser and
 * on the relay alike.
 *
 * @module lib/config/districtConfigProblems
 */

import { APP_SCOPES } from '@/lib/config/scope';
import { RHS_BY_STATE } from '@/lib/data/official/rhs';

/** State names the Command Center's official statistics know (lib/data/official/rhs.json). */
const STATISTICS_STATES = new Set(RHS_BY_STATE.map(r => r.state));

/** The tiers, lowest first: a facility refers up to a higher one. */
export const FACILITY_TIERS = ['SC', 'PHC', 'CHC', 'SDH', 'DH'] as const;

/** A record key: lower-case letters, digits and hyphens. It is on every record that names the facility. */
export const FACILITY_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,39}$/;

const STAFF_FIELDS = ['doctors', 'nurses', 'ashaWorkers', 'anmWorkers', 'pharmacists', 'labTechnicians'] as const;

const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
// A JSON number, not null / "" / true / "19.09" (Number() turns those into 0, 1 or 19.09).
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const rank = (t: unknown) => (FACILITY_TIERS as readonly string[]).indexOf(String(t));

/**
 * Problems with a facility list: each entry's fields, unique ids, and a
 * referral chain from every facility in use up to a district hospital in use.
 * A retired facility keeps its record (old referrals still name it) but is no
 * one's referral destination, so an active facility may not refer up to one.
 */
export function facilityListProblems(list: unknown): string[] {
    if (!Array.isArray(list) || list.length === 0) return ['facilities: must be a non-empty list'];
    const problems: string[] = [];
    const facilities = list as Record<string, unknown>[];
    const byId = new Map<string, Record<string, unknown>>();
    for (const [i, f] of facilities.entries()) {
        const at = `facilities[${i}]${text(f?.id) ? ` (${f.id})` : ''}`;
        if (!text(f?.id)) { problems.push(`${at}: id missing`); continue; }
        if (!FACILITY_ID_PATTERN.test(String(f.id))) problems.push(`${at}: id must be lower-case letters, digits and hyphens`);
        if (byId.has(String(f.id))) problems.push(`${at}: id used twice`);
        byId.set(String(f.id), f);
        if (!text(f.name)) problems.push(`${at}: name missing`);
        if (rank(f.type) < 0) problems.push(`${at}: type must be one of ${FACILITY_TIERS.join(', ')}`);
        for (const field of ['district', 'tehsil', 'contact', 'operatingHours']) if (!text(f[field])) problems.push(`${at}: ${field} missing`);
        if (f.medicalOfficerInCharge !== undefined && typeof f.medicalOfficerInCharge !== 'string') problems.push(`${at}: medicalOfficerInCharge must be text`);
        const loc = f.location as Record<string, unknown> | undefined;
        if (!text(loc?.address)) problems.push(`${at}: location.address missing`);
        const lat = loc?.lat, lng = loc?.lng;
        // India lies within roughly 6–38°N and 68–98°E; a swapped pair falls outside.
        if (!(num(lat) && lat >= 6 && lat <= 38)) problems.push(`${at}: location.lat ${JSON.stringify(lat)} is not a latitude in India`);
        if (!(num(lng) && lng >= 68 && lng <= 98)) problems.push(`${at}: location.lng ${JSON.stringify(lng)} is not a longitude in India`);
        const beds = f.beds as Record<string, unknown> | undefined;
        if (!num(beds?.total) || !num(beds?.occupied) || beds.total < 0 || beds.occupied < 0 || beds.occupied > beds.total)
            problems.push(`${at}: beds.total and beds.occupied must be numbers with occupied ≤ total`);
        if (!Array.isArray(f.services) || !Array.isArray(f.equipment)) problems.push(`${at}: services and equipment must be lists`);
        else if ([...f.services, ...f.equipment].some(s => !text(s))) problems.push(`${at}: services and equipment must be lists of names`);
        const staff = f.staff as Record<string, unknown> | undefined;
        if (!staff || typeof staff !== 'object') problems.push(`${at}: staff missing`);
        else if (STAFF_FIELDS.some(k => !(num(staff[k]) && staff[k] >= 0))) problems.push(`${at}: staff counts (${STAFF_FIELDS.join(', ')}) must be numbers of 0 or more`);
        if (!(num(f.ambulanceAvailable) && f.ambulanceAvailable >= 0)) problems.push(`${at}: ambulanceAvailable must be a number`);
        if (typeof f.isOnline !== 'boolean') problems.push(`${at}: isOnline must be true or false`);
        if (f.retired !== undefined && typeof f.retired !== 'boolean') problems.push(`${at}: retired must be true or false`);
    }
    const inUse = (f: Record<string, unknown> | undefined) => Boolean(f) && f!.retired !== true;
    for (const f of facilities) {
        // A retired facility's old parent may itself be retired since: it refers no one.
        if (!text(f?.id) || !inUse(f)) continue;
        const parentId = f.parentFacilityId;
        if (parentId === undefined || parentId === null) {
            if (f.type !== 'DH') problems.push(`${f.id}: only a district hospital may have no parentFacilityId`);
            continue;
        }
        const parent = byId.get(String(parentId));
        if (!parent) { problems.push(`${f.id}: parentFacilityId ${parentId} is not a facility in this file`); continue; }
        if (!inUse(parent)) problems.push(`${f.id}: refers up to ${parentId}, which is retired — give it another parent first`);
        if (rank(parent.type) <= rank(f.type)) problems.push(`${f.id}: refers up to ${parentId}, which is not a higher tier`);
    }
    // Every facility in use must reach a district hospital in use by following parents.
    for (const f of facilities) {
        if (!text(f?.id) || !inUse(f)) continue;
        const seen = new Set<string>();
        let cur: Record<string, unknown> | undefined = f;
        while (cur && inUse(cur) && cur.type !== 'DH' && !seen.has(String(cur.id))) {
            seen.add(String(cur.id));
            cur = byId.get(String(cur.parentFacilityId));
        }
        if (!(inUse(cur) && cur?.type === 'DH')) problems.push(`${f.id}: the referral chain does not end at a district hospital`);
    }
    if (!facilities.some(f => f?.type === 'DH')) problems.push('facilities: no district hospital (type DH)');
    else if (!facilities.some(f => f?.type === 'DH' && inUse(f))) problems.push('facilities: no district hospital (type DH) that is not retired');
    return problems;
}

/** A misspelt scope would quietly build the smaller app. */
export function scopeProblems(scope: unknown, where: string): string[] {
    return (APP_SCOPES as readonly unknown[]).includes(scope) ? [] : [`${where}: must be one of ${APP_SCOPES.join(', ')}`];
}

/** Problems with config/district.json: how much of the app it uses, the deployment's names, then its facility list. */
export function districtConfigProblems(config: unknown): string[] {
    const c = config as { scope?: unknown; deployment?: Record<string, unknown>; facilities?: unknown };
    // Left out, it is the smaller app (lib/config/scope.ts).
    const problems = c?.scope === undefined ? [] : scopeProblems(c.scope, 'scope');

    const d = c?.deployment;
    if (!d || typeof d !== 'object') problems.push('deployment: missing');
    else {
        for (const field of ['authority', 'government', 'programme']) {
            const v = d[field] as Record<string, unknown> | undefined;
            for (const lang of ['en', 'hi', 'mr']) if (!text(v?.[lang])) problems.push(`deployment.${field}.${lang}: missing`);
        }
        // State, district, sub-division, nodal officer and the department's
        // address may be blank (a national deployment), but must then be blank
        // in every language, not in one.
        for (const field of ['state', 'district', 'subDivision', 'nodalOfficer', 'authorityAddress']) {
            const v = d[field] as Record<string, unknown> | undefined;
            const langs = ['en', 'hi', 'mr'];
            if (!v || langs.some(l => typeof v[l] !== 'string')) problems.push(`deployment.${field}: needs en, hi and mr (empty strings if not applicable)`);
            else if (new Set(langs.map(l => text(v[l]))).size > 1) problems.push(`deployment.${field}: filled in some languages and blank in others`);
            // The UI tests these with a plain truthiness check, so "  " would print as a
            // filled-in value (a dangling " — " after headings); blank means "".
            else if (langs.some(l => !text(v[l]) && v[l] !== '')) problems.push(`deployment.${field}: blank must be "" (only spaces found)`);
        }
        if (typeof d.statisticsState !== 'string') problems.push('deployment.statisticsState: must be text (blank for all-India)');
        // A misspelt state would quietly show the all-India figures instead.
        else if (d.statisticsState.trim() && !STATISTICS_STATES.has(d.statisticsState))
            problems.push(`deployment.statisticsState: "${d.statisticsState}" is not a state in lib/data/official/rhs.json (blank for all-India)`);
    }
    return [...problems, ...facilityListProblems(c?.facilities)];
}

/** A facility change as the Super Admin sends it to the relay. */
export interface FacilityChange {
    facility: unknown;
    /** A new facility. Without it the change must name a facility that exists. */
    create?: boolean;
}

/**
 * What a publish to the network's facility directory may not do, given the
 * list it would change (the relay's: stored plus this build's). Beyond the
 * list rules: a record key never changes — it is on every referral, posting
 * and patient record that names the facility — so an edit names a facility
 * that exists, and a new one a key nobody uses; a tier never changes, because
 * postings and referral routes were checked against it; nothing is deleted
 * (no change can remove an entry; a facility is retired instead).
 *
 * Only problems the change itself introduces are reported, so a list that is
 * already wrong somewhere else can still be mended one facility at a time.
 */
export function facilityChangeProblems(list: readonly unknown[], change: FacilityChange): string[] {
    const f = change.facility as Record<string, unknown> | null | undefined;
    if (!f || typeof f !== 'object' || Array.isArray(f) || !text(f.id)) return ['Send the facility with its record key (id)'];
    const id = String(f.id);
    const current = (list as Record<string, unknown>[]).find(x => x?.id === id);
    if (change.create && current) return [`${id}: this record key is already used by ${String(current.name ?? 'another facility')} — choose another`];
    if (!change.create && !current) {
        return [`${id}: no facility on the network has this record key. A record key never changes; to rename a facility edit its name, or add a new facility and retire the old one`];
    }
    if (current && current.type !== f.type) {
        return [`${id}: a facility's tier never changes (${String(current.type)} → ${String(f.type)}) — postings and referral routes depend on it. Add a new facility and retire this one`];
    }
    const merged = current ? list.map(x => ((x as Record<string, unknown>)?.id === id ? f : x)) : [...list, f];
    const before = new Set(facilityListProblems(list));
    return facilityListProblems(merged).filter(p => !before.has(p));
}
