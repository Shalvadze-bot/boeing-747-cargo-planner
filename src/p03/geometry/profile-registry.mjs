// Compatibility for the P03 API. Data resolution lives outside the validator.
export { ACTIVE_PROFILE, PROFILES, getProfile, profileRef, resolveProfile } from '../../profiles/profile-registry.mjs';
export { canonicalHash, canonicalJson } from './profile-hash.mjs';
