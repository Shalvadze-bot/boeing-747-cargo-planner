import { AIRCRAFT_RIGHT_POINTS as sourcePairsCm } from './v36-contour-source.mjs';
import { PMC_DECK_MM } from './pmc-definition.mjs';
import legacy from '../legacy-zx11.json' with { type:'json' };
import recorded from '../tc-mcz-a330-243f-sbs.json' with { type:'json' };
import conditional from '../tc-mcz-a330-243f-sbs-conditional.json' with { type:'json' };
import { canonicalHash, freezeProfileData } from '../profile-snapshot.mjs';

const deck = {
  width:PMC_DECK_MM.nominal.width, length:PMC_DECK_MM.nominal.length, edge:PMC_DECK_MM.edge,
  usableWidth:PMC_DECK_MM.usable.width, usableLength:PMC_DECK_MM.usable.length,
  usableAreaM2:6.816542, edgeScope:'ALL_HEIGHTS', standardContact:'PERMITTED',
};
const maxHeightMm = Math.round(sourcePairsCm[0][1] * 100) / 10;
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
    type: 'linear', monotonic: true, points: [[0,maxHeightMm], ...sourcePairsCm.slice(0,lastRoofIndex+1).map(toLocalMm)],
    sourcePairsCm, laneCentreMm, offsetMm, roofSourceCount: lastRoofIndex + 1,
    wallSourceCount: sourcePairsCm.length - lastRoofIndex - 1,
    outline: [[0,0],[0,maxHeightMm],...sourcePairsCm.map(toLocalMm),[0,0]],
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
// P02's recorded-source view includes applicability inherited from its source.
const conditionalResearch = {
  ...conditionalSource,
  registration: recorded.registration,
  aircraft: recorded.aircraft,
  configuration: recorded.configuration,
  contours: {...recorded.contours, ...conditionalSource.contours},
};
export const localResearchProfiles = freezeProfileData([legacy, recorded, conditionalResearch]);

const entries = [
  curved,
  researchProfile(legacy, 'ZX-11', ['Historical linear simulation only', 'Physical datum and tolerance unknown']),
  researchProfile(recorded, 'SBS', ['Roof and drawing datum unresolved', 'RR upper height conflict 2150 / 2200 mm']),
  researchProfile(conditionalSource, 'SBS', [...conditional.assumptions, 'No physical datum or operational applicability established']),
];
export const localProfileSnapshots = freezeProfileData(entries.map(entry => {
  const payload = {
    schemaVersion: 1, units: 'mm',
    frame: { placement: 'CARGO_SUPPORT', axes: ['X_WIDTH','Y_LENGTH','Z_UP'], physicalSupportOffsetMm: null, physicalDrawingOffsetMm: null },
    deck, scope: 'SIMULATION', operationalApproved: false, operationalApplicability: 'UNKNOWN',
    ...entry,
  };
  return {...payload, hash: canonicalHash(payload)};
}));
