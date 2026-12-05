import { cmToMm, legacyBoxToMm } from './coordinates.mjs';
import { footprintMargins, minimumRoofHeight, NUMERICAL_EPS_MM } from './pmc-geometry.mjs';
import { VERDICT } from './validation-report.mjs';

export const ORIENTATION_MODES = Object.freeze(['upright','side-width','side-length','all']);
const { PASS, FAIL, UNKNOWN } = VERDICT;
const close = (a,b) => Math.abs(a-b)<=NUMERICAL_EPS_MM;

export function measurePlacement(placement, input, ordinal, lengthMm, legacy) {
  const {orientationFace:face} = placement;
  const {width:w,length:l,height:h} = input;
  // Derive legal sizes from the manifest. The three cached dimensions are
  // checked against that geometry and cannot override any of the three axes.
  const dimensions = {
    upright:[w,l,h], 'side-width':[h,l,w], 'side-length':[w,h,l],
  };
  if (!Object.hasOwn(dimensions,face)) return { status:FAIL, code:'ORIENTATION_FACE', box:null };
  const [width,length,height] = dimensions[face].map(cmToMm);
  const cached = [placement.w,placement.l,placement.h].map(cmToMm);
  const base = [width,length,height], turned = [length,width,height];
  const direct = cached.every((value,i)=>close(value,base[i]));
  const yaw = !direct && cached.every((value,i)=>close(value,turned[i]));
  if (!direct && !yaw) return { status:FAIL,code:'DIMENSION_MISMATCH',box:null };
  const mode = input.pieceOrientations?.[ordinal] ?? input.orientationMode ?? (legacy?'upright':null);
  const rotation = input.allowRotation ?? (legacy?true:null);
  const forbiddenFace = mode!==null && face!=='upright' && mode!=='all' && mode!==face;
  const status = forbiddenFace || (yaw && rotation===false) ? FAIL :
    mode===null || (yaw && rotation===null) ? UNKNOWN : PASS;
  const [boxWidth,boxLength,boxHeight] = yaw ? turned : base;
  const box = legacyBoxToMm(placement,placement.palletIndex,lengthMm/10);
  return { status, code: status===UNKNOWN?'ORIENTATION_UNKNOWN':'ORIENTATION_PERMISSION', box:{
    id:placement.id, x:box.x, y:box.y, z:box.z,w:boxWidth,l:boxLength,h:boxHeight,
    palletIndex:placement.palletIndex, weight:input.weight ?? null,
    canSupport:input.stackable ?? (legacy?true:null),
  }};
}

export function measureEnvelope(box, profile, geometry, longCargo) {
  const {width,length} = profile.deck.nominalMm.value;
  const margins = footprintMargins(box,profile.deck);
  const edgeViolation = Object.values(margins).some(value=>value < -NUMERICAL_EPS_MM);
  const outsidePhysical = box.x < -NUMERICAL_EPS_MM || box.x+box.w > width+NUMERICAL_EPS_MM ||
    box.y < -NUMERICAL_EPS_MM || box.y+box.l > length+NUMERICAL_EPS_MM;
  const clipped = {...box};
  if (longCargo) {
    clipped.x=Math.max(0,box.x); clipped.y=Math.max(0,box.y);
    clipped.w=Math.min(width,box.x+box.w)-clipped.x;
    clipped.l=Math.min(length,box.y+box.l)-clipped.y;
  }
  const roof = minimumRoofHeight(geometry?.contour?.roof,clipped,width,geometry?.mirrored);
  const roofMargin = roof===null ? null : roof-box.z-box.h;
  const contourStatus = roofMargin===null ? UNKNOWN : roofMargin < -NUMERICAL_EPS_MM ? FAIL :
    longCargo && outsidePhysical ? UNKNOWN : PASS;
  return { margins, edgeViolation, outsidePhysical, roofMargin, contourStatus };
}
