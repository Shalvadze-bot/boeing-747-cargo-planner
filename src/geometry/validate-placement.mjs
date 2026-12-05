import { cmToMm, legacyBoxToMm } from './coordinates.mjs';
import { boxRelation, footprintMargins, minimumRoofHeight, NUMERICAL_EPS_MM } from './pmc-geometry.mjs';
import { VERDICT } from './validation-report.mjs';

export const ORIENTATION_MODES = Object.freeze(['upright','side-width','side-length','all']);
const { PASS, FAIL, UNKNOWN } = VERDICT;
const close = (a,b) => Math.abs(a-b)<=NUMERICAL_EPS_MM;

export function measurePlacement(placement, input, ordinal, lengthMm, legacy, singleLayer = false) {
  const {orientationFace:face} = placement;
  const {width:w,length:l,height:h} = input;
  // Derive legal sizes from the manifest. The three cached dimensions are
  // checked against that geometry and cannot override any of the three axes.
  const dimensions = {
    upright:[w,l,h], 'side-width':[h,l,w], 'side-length':[w,h,l],
  };
  if ((singleLayer && face!=='upright') || !Object.hasOwn(dimensions,face)) return { status:FAIL, code:'ORIENTATION_FACE', box:null };
  const [width,length,height] = dimensions[face].map(cmToMm);
  const cached = [placement.w,placement.l,placement.h].map(cmToMm);
  const base = [width,length,height], turned = [length,width,height];
  const direct = cached.every((value,i)=>close(value,base[i]));
  const matchesTurn = cached.every((value,i)=>close(value,turned[i]));
  const yaw = matchesTurn && (!direct || (singleLayer && placement.rotated===true));
  if (singleLayer && placement.rotated!==undefined && placement.rotated!==yaw) {
    return {status:FAIL,code:'YAW_METADATA',box:null};
  }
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

/** Per-piece incremental P03 check for single-layer candidates. Coordinates of
 * the candidate and accepted neighbours are local mm. Recompute shape from the
 * source row through the same identity/orientation/envelope primitives as P03. */
export function validateSingleLayerCandidate(candidate, source, profile, geometry, committed, trace) {
  if (!profile || !geometry || candidate.z!==0 ||
      ![candidate.x,candidate.y,candidate.w,candidate.l,candidate.h].every(Number.isFinite) ||
      [candidate.w,candidate.l,candidate.h].some(value=>value<=0)) {
    return {status:FAIL,code:'INVALID_CANDIDATE'};
  }
  const wire=Object.fromEntries(['x','y','z','w','l','h'].map(key=>[key,candidate[key]/10]));
  const measured=measurePlacement({ ...wire,id:candidate.id,palletIndex:0,orientationFace:'upright',rotated:candidate.yaw===90 },
    source.row,source.ordinal,profile.deck.nominalMm.value.length,false,true);
  if (measured.status!==PASS) return {status:measured.status,code:measured.code};
  const envelope=measureEnvelope(measured.box,profile,geometry,false);
  if (envelope.edgeViolation) return {status:FAIL,code:'FOOTPRINT'};
  if (envelope.contourStatus===FAIL) return {status:FAIL,code:'CONTOUR'};
  if (geometry.contour?.roof && envelope.contourStatus===UNKNOWN) return {status:UNKNOWN,code:'CONTOUR_UNRESOLVED'};
  const neighbours=typeof committed==='function' ? committed(measured.box) : committed;
  if (trace) {
    trace.collisionQueries++;
    trace.collisionNeighbours+=neighbours.length;
  }
  const overlaps=neighbours.some(box=>{
    if (trace) trace.exactCollisionChecks++;
    return boxRelation(measured.box,box)==='OVERLAP';
  });
  if (overlaps) return {status:FAIL,code:'POSITIVE_OVERLAP'};
  return { status:envelope.contourStatus,eligible:true,roofMarginMm:envelope.roofMargin };
}
