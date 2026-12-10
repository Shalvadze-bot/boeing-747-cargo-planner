import {AIRCRAFT_RIGHT_POINTS as sourcePairsCm} from '../../geometry/v36-curved-profile.mjs';
import legacy from '../../profiles/legacy-zx11.json' with { type:'json' };
import recorded from '../../profiles/tc-mcz-a330-243f-sbs.json' with { type:'json' };
import conditional from '../../profiles/tc-mcz-a330-243f-sbs-conditional.json' with { type:'json' };
import { canonicalHash } from './profile-hash.mjs';
export { canonicalHash, canonicalJson } from './profile-hash.mjs';

function immutable(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(immutable);
    Object.freeze(value);
  }
  return value;
}

const deck = {
  width: 2438.4, length: 3175, edge: 85, usableWidth: 2268.4, usableLength: 3005,
  usableAreaM2: 6.816542, edgeScope: 'ALL_HEIGHTS', standardContact: 'PERMITTED',
};
const laneCentreMm = 1220;
const offsetMm = (laneCentreMm * 10 - (deck.width * 10) / 2) / 10;
const toLocalMm = ([x,z]) => [(Math.round(x * 100) - Math.round(offsetMm * 10)) / 10, Math.round(z * 100) / 10];
const lastRoofIndex = sourcePairsCm.findIndex(([x],i) => i + 1 < sourcePairsCm.length && x > sourcePairsCm[i+1][0]);
const curved = {
  id: 'a330f-curved-v36', revision: 1, label: 'ZX-11', kind: 'curved',
  evidence: 'OWNER_ACCEPTED_SIMULATION',
  sources: [
    { file: 'contour-check.html', sha256: 'b5a0ec7848eef6dc54a1ecc7a8ba3b72cae640f72ed1bd0720182659c2cf220b' },
    { file: 'src/geometry/v36-curved-profile.mjs', sha256: 'a9a55becc6a8b06b71bbacad6aeb4d110ab89ac66bb7018dc83521ade1f75c27' },
  ],
  contour: {
    type: 'linear', monotonic: true, points: [[0,2436], ...sourcePairsCm.slice(0,lastRoofIndex+1).map(toLocalMm)],
    sourcePairsCm, laneCentreMm, offsetMm, roofSourceCount: lastRoofIndex + 1,
    wallSourceCount: sourcePairsCm.length - lastRoofIndex - 1,
    outline: [[0,0],[0,2436],...sourcePairsCm.map(toLocalMm),[0,0]],
  },
  longitudinal: { type: 'CONSTANT_SIMULATION', rangeMm: [0,deck.length], evidence: 'ASSUMED' },
  limitations: ['Drawing-to-cargo-support datum unknown', 'Lower wall vertices are outline data', 'Operational ZX-11 equivalence unknown'],
};
const conditionalSource = {
  ...conditional, positions: recorded.positions, deck: recorded.deck,
  frame: {...recorded.frame, ...conditional.frame},
  contours: {...recorded.contours, SBS: {...recorded.contours.SBS, ...conditional.contours.SBS}},
};
function researchProfile(source, family, limitations) {
  const contour = source.contours[family].roof;
  return {
    id: source.id, revision: source.revision, label: source.label, kind: source.kind,
    evidence: source.evidence, sources: source.sources, sourceData: source,
    contour, longitudinal: contour
      ? { type: 'CONSTANT_SIMULATION', rangeMm: [0,deck.length], evidence: 'ASSUMED' }
      : { type: 'UNKNOWN', rangeMm: null, evidence: 'UNKNOWN' },
    limitations,
  };
}
const entries = [
  curved,
  researchProfile(legacy, 'ZX-11', ['Historical linear simulation only', 'Physical datum and tolerance unknown']),
  researchProfile(recorded, 'SBS', ['Roof and drawing datum unresolved', 'RR upper height conflict 2150 / 2200 mm']),
  researchProfile(conditionalSource, 'SBS', [...conditional.assumptions, 'No physical datum or operational applicability established']),
];
export const PROFILES = immutable(entries.map(entry => {
  const payload = {
    schemaVersion: 1, units: 'mm',
    frame: { placement: 'CARGO_SUPPORT', axes: ['X_WIDTH','Y_LENGTH','Z_UP'], physicalSupportOffsetMm: null, physicalDrawingOffsetMm: null },
    deck, scope: 'SIMULATION', operationalApproved: false, operationalApplicability: 'UNKNOWN',
    ...entry,
  };
  return {...payload, hash: canonicalHash(payload)};
}));
export const ACTIVE_PROFILE = PROFILES[0];
export function getProfile(id, revision = 1) {
  return PROFILES.find(p => p.id === id && p.revision === revision) ?? null;
}
export function profileRef(p) {
  return p ? {id:p.id, revision:p.revision, hash:p.hash} : null;
}
export function resolveProfile(ref) {
  if (!ref || !Number.isInteger(ref.revision) || typeof ref.hash !== 'string') return null;
  const p = getProfile(ref.id, ref.revision);
  return p && p.hash === ref.hash ? p : null;
}
