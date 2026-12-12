import { canonicalHash } from './profile-hash.mjs';
export { canonicalHash };

/** Freeze JSON-shaped data before sharing it across calculators. */
export function freezeProfileData(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeProfileData);
    Object.freeze(value);
  }
  return value;
}

export function profileRef(snapshot) {
  return snapshot ? {id:snapshot.id, revision:snapshot.revision, hash:snapshot.hash} : null;
}

export function isProfileReference(ref) {
  return !!ref && typeof ref.id === 'string' && ref.id.length > 0
    && Number.isInteger(ref.revision) && ref.revision >= 1 && typeof ref.hash === 'string' && /^[a-f0-9]{64}$/.test(ref.hash);
}

function validCoordinates(values, arity) {
  return Array.isArray(values) && values.length > 0
    && values.every(tuple => Array.isArray(tuple) && tuple.length === arity && tuple.every(Number.isFinite));
}

function validContour(contour) {
  if (contour?.type === 'linear') {
    const points = contour.points;
    return validCoordinates(points,2) && points.length >= 2
      && points.every(([x],index) => index === 0 || points[index-1][0] < x);
  }
  if (contour?.type === 'step') {
    return validCoordinates(contour.segments,3) && contour.segments.every(([start,end,height],index,segments) =>
      start < end && height >= 0 && (index === 0 || segments[index-1][1] <= start));
  }
  return contour === null;
}

/** Schema 1 is the existing, hash-addressed P03 simulation payload. */
export function validateProfileSnapshot(snapshot, reference = profileRef(snapshot)) {
  if (!snapshot || !isProfileReference(reference)) return false;
  const {hash,...payload} = snapshot;
  const {id,revision,kind,schemaVersion,units,scope,frame,deck,contour,longitudinal} = payload;
  if (id !== reference.id || revision !== reference.revision || hash !== reference.hash
      || schemaVersion !== 1 || units !== 'mm' || scope !== 'SIMULATION'
      || payload.operationalApproved !== false || payload.operationalApplicability !== 'UNKNOWN'
      || frame?.placement !== 'CARGO_SUPPORT' || !Array.isArray(frame.axes) || frame.axes.join(',') !== 'X_WIDTH,Y_LENGTH,Z_UP'
      || frame.physicalSupportOffsetMm !== null || frame.physicalDrawingOffsetMm !== null
      || !deck || ![deck.width,deck.length,deck.edge,deck.usableWidth,deck.usableLength].every(Number.isFinite)
      || deck.edge < 0 || deck.usableWidth <= 0 || deck.usableLength <= 0
      || Math.abs(deck.usableWidth - (deck.width - 2*deck.edge)) > 1e-8
      || Math.abs(deck.usableLength - (deck.length - 2*deck.edge)) > 1e-8
      || !Array.isArray(payload.sources) || !Array.isArray(payload.limitations)
      || !validContour(contour)
      || !['curved','legacy','recorded','conditional'].includes(kind)
      || (kind === 'recorded' ? contour !== null : !contour)
      || (kind === 'conditional' && contour.type !== 'step')
      || (['curved','legacy'].includes(kind) && contour.type !== 'linear')) return false;

  if (payload.kind === 'curved' &&
      (!validCoordinates(contour?.sourcePairsCm,2) || !validCoordinates(contour.outline,2)
       || !Number.isFinite(contour.laneCentreMm) || !Number.isFinite(contour.offsetMm)
       || !Number.isInteger(contour.roofSourceCount) || contour.roofSourceCount !== contour.points.length - 1
       || !Number.isInteger(contour.wallSourceCount) || contour.wallSourceCount < 0
       || contour.roofSourceCount + contour.wallSourceCount !== contour.sourcePairsCm.length)) return false;
  if (contour === null) {
    if (longitudinal?.type !== 'UNKNOWN' || longitudinal.rangeMm !== null) return false;
  } else if (longitudinal?.type !== 'CONSTANT_SIMULATION' || !Array.isArray(longitudinal.rangeMm) || longitudinal.rangeMm.length !== 2
      || !longitudinal.rangeMm.every(Number.isFinite) || longitudinal.rangeMm[0] >= longitudinal.rangeMm[1]) {
    return false;
  }
  try {
    return canonicalHash(payload) === hash;
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return false;
    throw error;
  }
}
