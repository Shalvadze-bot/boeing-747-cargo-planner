import { contourWidthAtHeight as profileLimit } from '../../pmc-right-contour.mjs';
import { PMC } from '../../pmc-engine.mjs';

export const EPS = 1e-6;

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const overlap = (start, size, otherStart, otherSize) =>
  start < otherStart + otherSize - EPS && otherStart < start + size - EPS;

/** Bounds for dragging within the base and contour on a single PMC. */
export function lateralBounds(box, mirrored = false, neighbors = []) {
  const { w, h, z = 0 } = box ?? {};
  const bad = reason => ({ valid:false, min:null, max:null, reason });
  if (![w,h,z].every(Number.isFinite) || w <= 0 || h <= 0 || z < 0)
    return bad('Geçerli genişlik, yükseklik ve taban yüksekliği gerekli.');
  if (z + h > PMC.maxHeight + EPS)
    return bad('Yükün üstü şematik kontur yüksekliğini aşıyor.');
  const limit = profileLimit(z + h);
  let min = Math.max(PMC.margin, mirrored ? PMC.width - limit : 0);
  let max = Math.min(PMC.width - PMC.margin - w, mirrored ? PMC.width - w : limit - w);
  if (max < min - EPS)
    return bad('8,5 cm taban payı ve yük yüksekliğinde kontur içinde yan hareket alanı yok.');

  for (const other of neighbors) {
    if (!overlap(box.y, box.l, other.y, other.l)) continue;
    if (other.x + other.w <= box.x + EPS) min = Math.max(min, other.x + other.w);
    else if (box.x + w <= other.x + EPS) max = Math.min(max, other.x - w);
    else return bad('Bu yük, aynı PMC’deki başka bir parçayla çakışıyor.');
  }
  if (max < min - EPS) return bad('Aynı PMC’deki parçalar arasında hareket alanı yok.');
  return { valid:true, min, max:Math.max(min,max), reason:null };
}

// A smaller dimension stays inside the net deck. An oversized one can extend
// beyond the deck, while continuing to span the net deck in that direction.
export function axisRange(size, deckSize) {
  const far = deckSize - PMC.margin - size;
  return { min:Math.min(PMC.margin, far), max:Math.max(PMC.margin, far) };
}

export function placementBounds({w,l,h}, mirrored, z = 0) {
  const top = z + h;
  if (top > PMC.maxHeight + EPS) return null;
  const x = axisRange(w, PMC.width);
  const y = axisRange(l, PMC.length);
  if (top > PMC.lowHeight) {
    // Check the contour over the physical plate. Adjacent cells are only
    // reservations, so there is no aircraft profile to apply outside it.
    const limit = profileLimit(top);
    if (mirrored) x.min = Math.max(x.min, PMC.width - limit);
    else x.max = Math.min(x.max, limit - w);
  }
  if (x.max < x.min - EPS) return null;
  x.max = Math.max(x.min, x.max);
  return {x,y};
}

export function within(value, range) {
  return value >= range.min - EPS && value <= range.max + EPS;
}
