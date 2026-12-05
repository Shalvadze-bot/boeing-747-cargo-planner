import legacy from './legacy-zx11.json' with { type: 'json' };
import recorded from './tc-mcz-a330-243f-sbs.json' with { type: 'json' };
import conditional from './tc-mcz-a330-243f-sbs-conditional.json' with { type: 'json' };

export const EVIDENCE_STATES = Object.freeze([
  'SOURCE_RECORDED', 'FIELD_REPORTED', 'DERIVED', 'ASSUMED', 'CONFLICT', 'UNKNOWN',
]);

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

export const LEGACY_ZX11 = freeze(legacy);
export const TC_MCZ_RECORDED = freeze(recorded);
export const TC_MCZ_CONDITIONAL = freeze({
  ...conditional,
  registration: recorded.registration,
  aircraft: recorded.aircraft,
  configuration: recorded.configuration,
  frame: { ...recorded.frame, ...conditional.frame },
  deck: recorded.deck,
  positions: recorded.positions,
  contours: { ...recorded.contours, SBS:{...recorded.contours.SBS,...conditional.contours.SBS} },
});

export const GEOMETRY_PROFILES = Object.freeze([LEGACY_ZX11, TC_MCZ_RECORDED, TC_MCZ_CONDITIONAL]);
export const profileRef = ({ id, revision }) => ({ id, revision });

// Only an absent reference denotes the v1 saved-plan compatibility contract.
export function resolveProfile(reference = undefined) {
  if (reference === undefined) return LEGACY_ZX11;
  return GEOMETRY_PROFILES.find(profile =>
    profile.id === reference?.id && profile.revision === reference?.revision) ?? null;
}

export function positionGeometry(profile, positionId, mirrored = false) {
  const position = profile.positions?.find(entry => entry.id === positionId) ?? null;
  if (positionId != null && !position) return null;
  const family = position?.contourFamily ?? (profile.kind === 'legacy' ? 'ZX-11' : 'SBS');
  return { position, family, mirrored: position?.mirrored ?? mirrored, contour: profile.contours[family] };
}
