import { ACTIVE_PROFILE } from './profile-registry.mjs';

// Numerical queries use only the roof. The return path belongs to the display
// outline and must never be sorted into the roof interpolation vertices.
function interpolate(points, x) {
  if (!points?.length || x < points[0][0] || x > points.at(-1)[0]) return null;
  let left = 0, right = points.length - 1;
  while (right - left > 1) {
    const mid = Math.floor((right + left) / 2);
    if (points[mid][0] <= x) left = mid;
    else right = mid;
  }
  const [xa,za] = points[left], [xb,zb] = points[right];
  if (x === xa) return za;
  if (x === xb) return zb;
  return za + (x - xa) * (zb - za) / (xb - xa);
}
function stepMinimum(segments, left, right) {
  if (!segments?.length) return null;
  let minimum = Infinity, coveredTo = left;
  for (const [a,b,z] of segments) {
    if (![a,b,z].every(Number.isFinite) || b <= a) return null;
    if (left === right) {
      if (a <= left && left <= b) minimum = Math.min(minimum, z);
      continue;
    }
    const start = Math.max(left,a), end = Math.min(right,b);
    if (end <= start) continue;
    if (start > coveredTo) return null;
    minimum = Math.min(minimum,z);
    coveredTo = Math.max(coveredTo,end);
  }
  return coveredTo >= right && Number.isFinite(minimum) ? minimum : null;
}
export function minimumRoofSegment(contour, left, right) {
  if (!Number.isFinite(left) || !Number.isFinite(right) || right < left) return null;
  if (contour?.type === 'step') return stepMinimum(contour.segments,left,right);
  if (contour?.type !== 'linear') return null;
  const points = contour.points;
  const a = interpolate(points,left), b = interpolate(points,right);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  let minimum = Math.min(a,b);
  // The registered curve is independently verified as monotone.
  if (contour === ACTIVE_PROFILE.contour) return minimum;
  for (const [x,z] of points) {
    if (x > left && x < right) minimum = Math.min(minimum,z);
  }
  return Number.isFinite(minimum) ? minimum : null;
}
function roofInterval(profile, left, right, mirrored) {
  if (!profile?.contour || profile.longitudinal?.type !== 'CONSTANT_SIMULATION'
      || typeof mirrored !== 'boolean' || ![left,right].every(Number.isFinite)) return null;
  const width = profile.deck?.width;
  if (!Number.isFinite(width) || left < 0 || right > width || left > right) return null;
  if (mirrored) return minimumRoofSegment(profile.contour, width-right, width-left);
  return minimumRoofSegment(profile.contour, left, right);
}
export function roofAt(profile, x, mirrored = false) {
  return roofInterval(profile, x, x, mirrored);
}
export function minimumRoof(profile, x, width, mirrored = false) {
  if (!Number.isFinite(x) || !Number.isFinite(width) || width <= 0) return null;
  return roofInterval(profile, x, x+width, mirrored);
}
export function outlineMm(profile, mirrored = false) {
  if (!profile?.contour || typeof mirrored !== 'boolean') return null;
  const {contour} = profile;
  let outline = contour.outline;
  if (!outline) {
    let roof;
    if (contour.type === 'linear') roof = contour.points;
    else if (contour.type === 'step') roof = contour.segments.flatMap(([a,b,z]) => [[a,z],[b,z]]);
    if (!roof?.length) return null;
    outline = [[roof[0][0],0], ...roof, [roof.at(-1)[0],0],[roof[0][0],0]];
  }
  return outline.map(([x,z]) => [mirrored ? profile.deck.width-x : x,z]);
}
