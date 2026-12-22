import { FACILITY_NETWORK } from '@/lib/data/facilities';
import { fullName, shortName } from '@/lib/data/levels';
import { shortFacilityName } from '@/lib/utils/shortFacilityName';
import type { Language } from '@/stores/languageStore';

export { shortFacilityName };

/** "PHC Dhandarphal" for a record that carries a centre's id and name, in the reader's language where the directory has it. */
export function centreLabel(id: string | null | undefined, name: string, language: Language): string {
    const facility = FACILITY_NETWORK.find(f => f.id === id);
    return facility ? shortName(facility, language) : shortFacilityName(name);
}

/** The same centre with its level written out: "Primary Health Centre, Dhandarphal". */
export function centreFullName(id: string | null | undefined, name: string, language: Language): string {
    const facility = FACILITY_NETWORK.find(f => f.id === id);
    return facility ? fullName(facility, language) : name;
}
