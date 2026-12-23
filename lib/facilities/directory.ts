/**
 * The facility list every screen reads — one list per device.
 *
 * It is the device's stored list (IndexedDB 'facilities': the network's
 * directory as the relay last sent it, topped up from each new build on open
 * by lib/db.ts) once that has loaded, and the list this build shipped with
 * until then, so no screen starts empty while the store loads. OPD's automatic RED referral, /emergency and the
 * referral form all choose a destination through referralChoices over this
 * list, so two referral paths on one device cannot disagree.
 *
 * FACILITY_NETWORK is read only here, in lib/db.ts and in lib/data/* —
 * scripts/verify-facility-directory.mts fails if app/ or components/ import it.
 */

import { useFacilityStore } from '@/stores/facilityStore';
import { FACILITY_NETWORK, firstFacilityId } from '@/lib/data/facilities';
import { defaultReferralTarget, referralTargets, type AlternativeFacility, type FacilityAvailability } from '@/lib/capacity/availability';
import type { ResourceRequirements } from '@/lib/capacity/requirements';
import type { Facility } from '@/types/facility';

export { firstFacilityId };

const pick = (stored: Facility[]): Facility[] => (stored.length > 0 ? stored : FACILITY_NETWORK);

/** The device's facility list, for React: re-renders when the stored list loads or changes. */
export function useFacilities(): Facility[] {
    return useFacilityStore(s => pick(s.facilities));
}

/** The device's facility list now, outside React. A component uses useFacilities() so it follows the store. */
export function getFacilities(): Facility[] {
    return pick(useFacilityStore.getState().facilities);
}

/**
 * One facility by id: the device's entry, else this build's — a record can
 * name a facility the device's list has not caught up with yet. A retired
 * facility is found too, so old records still show its name.
 */
export function facilityById(id: string | null | undefined, facilities: readonly Facility[] = getFacilities()): Facility | undefined {
    if (!id) return undefined;
    return facilities.find(f => f.id === id) ?? FACILITY_NETWORK.find(f => f.id === id);
}

/** A facility's name for display, or the id itself when no list has it. */
export function facilityName(id: string, facilities: readonly Facility[] = getFacilities()): string {
    return facilityById(id, facilities)?.name ?? id;
}

export interface ReferralChoices {
    /** Every facility this referral can go to, for this patient, best first. */
    options: AlternativeFacility[];
    /** Where it goes unless someone picks another. */
    suggested: AlternativeFacility | undefined;
}

/**
 * Where a referral from `origin` can go, and where it goes by default: the
 * one rule (lib/capacity/availability.ts) over the one list. Pass the list
 * from useFacilities() in a component.
 */
export function referralChoices(
    requirements: ResourceRequirements,
    origin: Facility | undefined,
    availabilityOf: (facilityId: string) => FacilityAvailability,
    facilities: readonly Facility[] = getFacilities(),
): ReferralChoices {
    if (!origin) return { options: [], suggested: undefined };
    const options = referralTargets(requirements, origin, facilities, availabilityOf);
    return { options, suggested: defaultReferralTarget(options, origin) };
}

/** The facilities still in use: what a new posting or a public listing may offer. Retired ones stay in the list for old records. */
export function facilitiesInUse(facilities: readonly Facility[]): Facility[] {
    return facilities.filter(f => !f.retired);
}

export interface FacilityListSource {
    /** 'network': the Super Admin has changed the list on the network and this device has that change. 'build': as this build shipped it. */
    from: 'network' | 'build';
    /** The latest network change this device holds; for a build's list, the build date when known. */
    asOf: string | null;
}

/**
 * Where this device's list comes from, for the "as of" line on /facilities and
 * the referral form: a device that has not reached the relay since a facility
 * was added cannot refer there, and the screen says how current its list is
 * rather than implying it is the network's.
 */
export function facilityListSource(facilities: readonly Facility[]): FacilityListSource {
    let latest: string | null = null;
    for (const f of facilities) if (f.updatedAt && (!latest || f.updatedAt > latest)) latest = f.updatedAt;
    return latest ? { from: 'network', asOf: latest } : { from: 'build', asOf: process.env.NEXT_PUBLIC_BUILD_DATE || null };
}
