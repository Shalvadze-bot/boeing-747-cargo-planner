import { TC_MCZ_RECORDED, TC_MCZ_CONDITIONAL, positionGeometry } from '../profiles/aircraft-profiles.mjs';
import { containsFootprint, minimumRoofHeight, NUMERICAL_EPS_MM } from './pmc-geometry.mjs';

// A sandboxed single-package check. Never creates a plan or approves a flight.
export function inspectResearchBox(box, positionId, conditional = false) {
  if (!box || !['x','y','z','w','l','h'].every(key => Number.isFinite(box[key])) ||
      box.z < 0 || Math.min(box.w, box.l, box.h) <= 0) return null;
  const profile = conditional ? TC_MCZ_CONDITIONAL : TC_MCZ_RECORDED;
  const geometry = positionGeometry(profile, positionId);
  if (!geometry) return null;
  const { width } = profile.deck.nominalMm.value;
  const fitsFootprint = containsFootprint(box,profile.deck);
  const roofMm = fitsFootprint && conditional && geometry.family === 'SBS'
    ? minimumRoofHeight(geometry.contour.roof,box,width,geometry.mirrored) : null;
  return {
    footprint:fitsFootprint ? 'PASS' : 'FAIL',
    simulatedRoof:roofMm == null ? 'UNKNOWN' : box.z+box.h<=roofMm+NUMERICAL_EPS_MM ? 'PASS' : 'FAIL',
    roofMm, actualContour:'UNKNOWN', operationalApproved:false,
  };
}
