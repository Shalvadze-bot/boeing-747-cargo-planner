import { LEGACY_ZX11, resolveResearchProfile } from './profile-registry.mjs';
export { GEOMETRY_PROFILES, LEGACY_ZX11, TC_MCZ_RECORDED, TC_MCZ_CONDITIONAL } from './profile-registry.mjs';

export const EVIDENCE_STATES = Object.freeze([
  'SOURCE_RECORDED', 'FIELD_REPORTED', 'DERIVED', 'ASSUMED', 'CONFLICT', 'UNKNOWN',
]);

export const profileRef = ({ id, revision }) => ({ id, revision });

// P02 chart compatibility. Historical validation still requires a P03 hash.
export function resolveProfile(reference = undefined) {
  return reference === undefined ? LEGACY_ZX11 : resolveResearchProfile(reference);
}

export function positionGeometry(profile, positionId, mirrored = false) {
  const position = profile.positions?.find(entry => entry.id === positionId) ?? null;
  if (positionId != null && !position) return null;
  const family = position?.contourFamily ?? (profile.kind === 'legacy' ? 'ZX-11' : 'SBS');
  return { position, family, mirrored: position?.mirrored ?? mirrored, contour: profile.contours[family] };
}
