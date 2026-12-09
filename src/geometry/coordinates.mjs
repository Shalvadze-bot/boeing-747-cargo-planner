export const FRAMES = Object.freeze({
  PMC_BOTTOM: 'pmc-bottom',
  CARGO_SUPPORT: 'cargo-support',
  USABLE_FOOTPRINT: 'usable-footprint',
  CONTOUR_DRAWING: 'contour-drawing',
  AIRCRAFT_POSITION: 'aircraft-position',
  VISUALIZATION: 'visualization',
});

export const cmToMm = value => value * 10;
export const mmToCm = value => value / 10;
export const legacyPalletLocalY = (y, index, lengthCm) => y - index * lengthCm;
export const legacyPalletGlobalY = (y, index, lengthCm) => y + index * lengthCm;

export function legacyBoxToMm(box, index = 0, lengthCm = 0) {
  return {
    ...box, x: cmToMm(box.x), y: cmToMm(legacyPalletLocalY(box.y, index, lengthCm)),
    z: cmToMm(box.z), w: cmToMm(box.w), l: cmToMm(box.l), h: cmToMm(box.h),
  };
}

// A frame origin expressed in physical PMC-bottom coordinates. Visualization
// and schematic pitch are deliberately absent from this physical transform.
export function transformPoint(point, from, to, { edgeMm, cargoSupportOffsetMm, drawingOriginMm, stationOriginMm } = {}) {
  if (![point?.x, point?.y, point?.z].every(Number.isFinite)) return null;
  const relativeFrames = [FRAMES.CARGO_SUPPORT,FRAMES.USABLE_FOOTPRINT];
  const supportZ = relativeFrames.includes(from)&&relativeFrames.includes(to)?0:cargoSupportOffsetMm;
  const origins = {
    [FRAMES.PMC_BOTTOM]: [0, 0, 0],
    [FRAMES.CARGO_SUPPORT]: [0, 0, supportZ],
    [FRAMES.USABLE_FOOTPRINT]: [edgeMm, edgeMm, supportZ],
    [FRAMES.CONTOUR_DRAWING]: drawingOriginMm,
    [FRAMES.AIRCRAFT_POSITION]: stationOriginMm,
  };
  if (!Object.values(FRAMES).includes(from) || !Object.values(FRAMES).includes(to)) return null;
  if (from === to) return { ...point };
  const source = origins[from], target = origins[to];
  if (![source, target].every(origin => Array.isArray(origin) && origin.length === 3 && origin.every(Number.isFinite))) return null;
  return Object.fromEntries(['x','y','z'].map((axis, i) => [axis, point[axis] + source[i] - target[i]]));
}

// The geometry stays in pallet-local coordinates. Mirror only the query into
// the reference roof, once. Left/right metadata takes precedence over UI mirroring.
export function roofInterval(x0, x1, width, mirrored = false) {
  return mirrored ? [width - x1, width - x0] : [x0, x1];
}
