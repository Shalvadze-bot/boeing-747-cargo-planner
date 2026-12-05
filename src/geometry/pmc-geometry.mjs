import { mmToCm, roofInterval } from './coordinates.mjs';
import { LEGACY_ZX11 } from '../profiles/aircraft-profiles.mjs';

// Floating-point comparison only. Physical measurement tolerance is unknown.
export const NUMERICAL_EPS_MM = 1e-5;
const AXES = [['x','w'], ['y','l'], ['z','h']];

export function footprintMargins(box, deck) {
  const { width, length } = deck.nominalMm.value;
  const edge = deck.edgeMm.value;
  return { left:box.x-edge, right:width-edge-box.x-box.w, front:box.y-edge, rear:length-edge-box.y-box.l };
}

export function containsFootprint(box, deck) {
  return Object.values(footprintMargins(box, deck)).every(margin => margin >= -NUMERICAL_EPS_MM);
}

export function axisOverlap(a0, a1, b0, b1) {
  return Math.min(a1, b1) - Math.max(a0, b0);
}

export function boxRelation(a, b, epsilon = NUMERICAL_EPS_MM) {
  const spans = AXES.map(([axis, size]) => axisOverlap(a[axis], a[axis]+a[size], b[axis], b[axis]+b[size]));
  if (spans.some(span => span < -epsilon)) return 'SEPARATE';
  return spans.every(span => span > epsilon) ? 'OVERLAP' : 'CONTACT';
}

// Linear points are ordered by X. Exact joints share the same height.
export function linearRoofHeight(points, x) {
  if (!Number.isFinite(x) || x < points[0][0] || x > points.at(-1)[0]) return null;
  for (let i = 1; i < points.length; i++) {
    const [a, za] = points[i-1], [b, zb] = points[i];
    if (x <= b) return za + (x-a) * (zb-za) / (b-a);
  }
  return null;
}

// A zero-width contact at a step wall does not occupy the lower interval.
export function minimumRoofHeight(roof, box, width, mirrored = false) {
  if (!roof || ![box.x,box.y,box.w,box.l,width].every(Number.isFinite) || box.w <= 0 || box.l <= 0) return null;
  const [left, right] = roofInterval(box.x, box.x+box.w, width, mirrored);
  if (roof.longitudinalMm &&
      (box.y < roof.longitudinalMm[0]-NUMERICAL_EPS_MM || box.y+box.l > roof.longitudinalMm[1]+NUMERICAL_EPS_MM)) return null;
  if (roof.type === 'linear') {
    const x0 = Math.max(roof.points[0][0], left), x1 = Math.min(roof.points.at(-1)[0], right);
    if (x0 > x1 || x0-left > NUMERICAL_EPS_MM || right-x1 > NUMERICAL_EPS_MM) return null;
    const joints = roof.points.filter(([x]) => x > x0 && x < x1).map(([,z]) => z);
    return Math.min(linearRoofHeight(roof.points,x0), linearRoofHeight(roof.points,x1), ...joints);
  }
  if (roof.type !== 'step') return null;
  let covered = left, height = Infinity;
  for (const [a,b,z] of roof.segments) {
    if (axisOverlap(left,right,a,b) <= NUMERICAL_EPS_MM) continue;
    if (a > covered+NUMERICAL_EPS_MM) return null;
    covered = Math.max(covered,b);
    height = Math.min(height,z);
  }
  return covered >= right-NUMERICAL_EPS_MM && Number.isFinite(height) ? height : null;
}

export function supportIntersection(box, underneath, epsilon = NUMERICAL_EPS_MM) {
  if (Math.abs(underneath.z+underneath.h-box.z) > epsilon) return null;
  const rect = { id:underneath.id, x0:Math.max(box.x,underneath.x), x1:Math.min(box.x+box.w,underneath.x+underneath.w),
    y0:Math.max(box.y,underneath.y), y1:Math.min(box.y+box.l,underneath.y+underneath.l) };
  return rect.x1-rect.x0 > epsilon && rect.y1-rect.y0 > epsilon ? rect : null;
}

export function geometricSupport(box, underneath, epsilon = NUMERICAL_EPS_MM) {
  const contacts = underneath.map(candidate => supportIntersection(box,candidate,epsilon)).filter(Boolean);
  const supportIds = contacts.map(rect => rect.id);
  const xs = [...new Set([box.x, box.x+box.w, ...contacts.flatMap(rect => [rect.x0,rect.x1])])].sort((a,b)=>a-b);
  let coveredArea = 0;
  let fullySupported = contacts.length > 0;
  for (let i = 1; i < xs.length; i++) {
    const width = xs[i]-xs[i-1];
    if (width <= epsilon) continue;
    const intervals = contacts.filter(rect => rect.x0<=xs[i-1]+epsilon && rect.x1>=xs[i]-epsilon)
      .sort((a,b)=>a.y0-b.y0);
    let end = box.y, covered = 0, hasGap = false;
    for (const rect of intervals) {
      hasGap ||= rect.y0 > end+epsilon;
      covered += Math.max(0, rect.y1-Math.max(end,rect.y0));
      end = Math.max(end,rect.y1);
    }
    coveredArea += width*covered;
    if (hasGap || end < box.y+box.l-epsilon) fullySupported = false;
  }
  return { fullySupported, supportIds, coveredArea };
}

// Compatibility view for the v1 optimizer, visualizations and persisted cm.
// The v1 wire values were stored to two decimal places in cm.
const legacyCm = value => Number(mmToCm(value).toFixed(2));
const legacyRoof = LEGACY_ZX11.contours['ZX-11'].roof.points;
const { width, length } = LEGACY_ZX11.deck.nominalMm.value;
const { width:usableWidth, length:usableLength } = LEGACY_ZX11.deck.usableMm.value;
export const LEGACY_PMC_CM = Object.freeze({
  width:legacyCm(width), length:legacyCm(length), margin:legacyCm(LEGACY_ZX11.deck.edgeMm.value),
  usableWidth:legacyCm(usableWidth), usableLength:legacyCm(usableLength), maxHeight:legacyCm(legacyRoof[0][1]),
  shoulderX:legacyCm(legacyRoof[1][0]), lowHeight:legacyCm(legacyRoof[2][1]),
});

export function legacyContourHeightCm(x, mirrored = false) {
  const {width,shoulderX,maxHeight,lowHeight} = LEGACY_PMC_CM;
  const t = mirrored ? width-x : x;
  return t<=shoulderX ? maxHeight : maxHeight-(t-shoulderX)*(maxHeight-lowHeight)/(width-shoulderX);
}

export function legacyWidthAtHeightCm(height) {
  const {width,shoulderX,maxHeight,lowHeight} = LEGACY_PMC_CM;
  return height<=lowHeight ? width : shoulderX+(maxHeight-height)*(width-shoulderX)/(maxHeight-lowHeight);
}

// Bounds for the legacy long-cargo heuristic. The conditional SBS roof is
// monotone in the reference direction. Missing roofs impose no simulated roof.
export function longRoofBoundsCm(profile, height) {
  if (profile.kind === 'legacy') {
    if (height > LEGACY_PMC_CM.maxHeight + NUMERICAL_EPS_MM / 10) return null;
    return { width:legacyWidthAtHeightCm(height), belowLowest:height<=LEGACY_PMC_CM.lowHeight };
  }
  const roof = profile.contours.SBS?.roof;
  if (!roof) return { width:mmToCm(profile.deck.nominalMm.value.width), belowLowest:true };
  const sections = roof.segments.filter(([, , z]) => height*10 <= z + NUMERICAL_EPS_MM);
  if (!sections.length) return null;
  return { width:mmToCm(sections.at(-1)[1]), belowLowest:sections.length===roof.segments.length };
}

export function contourOutlineCm(profile, mirrored = false) {
  const family = profile?.kind==='legacy' ? 'ZX-11' : 'SBS';
  const roof = profile?.contours[family]?.roof;
  if (!roof) return [];
  const {width} = profile.deck.nominalMm.value;
  const points = roof.type==='linear' ? roof.points : roof.segments.flatMap(([a,b,z])=>[[a,z],[b,z]]);
  return [[0,0],...points,[width,0]].map(([x,z])=>[mmToCm(mirrored?width-x:x),mmToCm(z)]);
}

/** Relevant roof X boundaries for a fixed carton height. Include both the exact
 * linear crossings and the original breakpoints of the source geometry. */
export function roofTransitions(roof, height, width, mirrored) {
  if (!roof) return [];
  const edges=[];
  if (roof.type==='step') {
    for (const [x0,x1] of roof.segments) edges.push(x0,x1);
  } else if (roof.type==='linear') {
    for (let i=1;i<roof.points.length;i++) {
      const [x0,z0]=roof.points[i-1], [x1,z1]=roof.points[i];
      edges.push(x0,x1);
      if (height>Math.min(z0,z1) && height<Math.max(z0,z1)) {
        edges.push(x0+(height-z0)*(x1-x0)/(z1-z0));
      }
    }
  }
  return [...new Set(edges.map(x=>mirrored?width-x:x))].sort((a,b)=>a-b);
}
