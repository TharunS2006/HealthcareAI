/**
 * Deployment configuration — the single place this platform is branded.
 *
 * NalamMesh is built to be deployed by any public health authority in India. The
 * clinical logic, the four-tier facility model (SC / PHC / CHC / SDH / DH) and the
 * entitlement rules all follow national IPHS and NHM norms, so nothing below the
 * presentation layer is specific to one state or district.
 *
 * To deploy for a particular authority, edit config/district.json (see
 * docs/DEPLOYING_A_DISTRICT.md). Nothing else
 * should hard-code a department, state or district name — if you find yourself
 * typing one into a component, add it here instead.
 */

import districtConfig from '@/config/district.json';

export interface DeploymentConfig {
    /** Owning department, e.g. "Public Health Department" */
    authority: { en: string; hi: string; mr: string };
    /** Level of government, e.g. "Government of Maharashtra" */
    government: { en: string; hi: string; mr: string };
    /**
     * State or UT this instance serves, e.g. "Maharashtra". Blank for a national
     * deployment, in every language. It goes into the address of an exported
     * health record (lib/fhir.ts); `government` is the authority's full name and
     * `statisticsState` the rhs.json key.
     */
    state: { en: string; hi: string; mr: string };
    /** Programme under which the platform runs, named in the page metadata and the policies */
    programme: { en: string; hi: string; mr: string };
    /**
     * District this instance serves. Leave blank for a generic/national
     * deployment — the UI omits the district line entirely when it is empty.
     */
    district: { en: string; hi: string; mr: string };
    /** Sub-division or block, blank when not applicable */
    subDivision: { en: string; hi: string; mr: string };
    /** Nodal officer named in the footer and on the grievance page */
    nodalOfficer: { en: string; hi: string; mr: string };
    /**
     * State whose official Rural Health Statistics the Command Center opens on,
     * spelled as in lib/data/official/rhs.json (e.g. "Maharashtra"). Blank shows
     * the all-India figures; the panel lets the reader pick any state either way.
     */
    statisticsState: string;
    /**
     * Postal address of the owning department, printed in the portal footer
     * after the department's name, e.g. "Mantralaya, Mumbai 400 032". Blank in
     * every language to leave the address out.
     */
    authorityAddress: { en: string; hi: string; mr: string };
}

/** The values live in config/district.json, beside the district's facility list. */
export const DEPLOYMENT: DeploymentConfig = districtConfig.deployment;

type Lang = 'en' | 'hi' | 'mr';

/** Resolve a localized config field for the active language. */
export function dep(field: keyof Omit<DeploymentConfig, 'statisticsState'>, lang: string): string {
    const l: Lang = lang === 'hi' || lang === 'mr' ? lang : 'en';
    return DEPLOYMENT[field][l];
}

/**
 * "Public Health Department, Government of Maharashtra" — who stands behind
 * the portal, as statutory pages and page metadata attribute it.
 */
export function authorityAttribution(lang: string): string {
    return `${dep('authority', lang)}, ${dep('government', lang)}`;
}

/** True when this build is branded for a specific district. */
export function hasDistrict(): boolean {
    return DEPLOYMENT.district.en.trim().length > 0;
}
