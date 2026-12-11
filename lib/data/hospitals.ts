/**
 * Legacy compatibility adapter redirecting to the district's rural healthcare facilities
 * @module lib/data/hospitals
 */

export * from './facilities';
export { FACILITY_NETWORK as HOSPITALS } from './facilities';
export { getRecommendedFacility as getRecommendedHospital } from './facilities';
