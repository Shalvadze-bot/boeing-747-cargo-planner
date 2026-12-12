import { PMC_DECK_MM } from '../profiles/pmc-deck.mjs';
import { mmToCm } from './coordinates.mjs';

import { ACTIVE_PROFILE } from '../profiles/profile-registry.mjs';

const { sourcePairsCm, laneCentreMm, offsetMm, roofSourceCount } = ACTIVE_PROFILE.contour;
export const AIRCRAFT_RIGHT_POINTS = sourcePairsCm;
export const PMC_WIDTH = mmToCm(PMC_DECK_MM.nominal.width);
export const RIGHT_LANE_CENTER = mmToCm(laneCentreMm);
export const RIGHT_PALLET_OFFSET = mmToCm(offsetMm);
export const MAX_HEIGHT = AIRCRAFT_RIGHT_POINTS[0][1];
export const FLAT_END = AIRCRAFT_RIGHT_POINTS.findLast(([,z]) => z === MAX_HEIGHT)[0] - RIGHT_PALLET_OFFSET;
const roof = AIRCRAFT_RIGHT_POINTS.slice(0,roofSourceCount);
const toLocal = ([x,z]) => [Number((x-RIGHT_PALLET_OFFSET).toFixed(2)),z];
const rightOutline = [[0,0],[0,MAX_HEIGHT],...AIRCRAFT_RIGHT_POINTS.map(toLocal),[0,0]];
export const contourOutline = (mirrored=false) => rightOutline.map(([x,z]) => [mirrored ? PMC_WIDTH-x : x,z]);

export function contourHeight(x, mirrored=false) {
  const at = (mirrored ? PMC_WIDTH-x : x) + RIGHT_PALLET_OFFSET;
  if (at >= roof.at(-1)[0]) return at <= roof.at(-1)[0] + 1e-9 ? roof.at(-1)[1] : 0;
  if (at <= roof[0][0]) return MAX_HEIGHT;
  let lo=0, hi=roof.length-1;
  while (hi-lo>1) { const mid=(lo+hi)>>1; if (roof[mid][0] <= at) lo=mid; else hi=mid; }
  const [a,za]=roof[lo], [b,zb]=roof[hi];
  return za+(at-a)*(zb-za)/(b-a);
}
export function contourWidthAtHeight(height) {
  if (height <= contourHeight(PMC_WIDTH)) return PMC_WIDTH;
  if (height >= MAX_HEIGHT) return FLAT_END;
  let lo=FLAT_END,hi=PMC_WIDTH;
  for (let i=0;i<44;i++) {const mid=(lo+hi)/2;if (contourHeight(mid)>=height) lo=mid; else hi=mid;}
  return lo;
}
export function contourArea(left,right,mirrored=false) {
  if (mirrored) return contourArea(PMC_WIDTH-right,PMC_WIDTH-left);
  const xs=[left,...roof.map(([x])=>x-RIGHT_PALLET_OFFSET).filter(x=>x>left&&x<right),right];
  return xs.slice(1).reduce((area,b,i)=>{const a=xs[i];return area+(b-a)*(contourHeight(a)+contourHeight(b))/2;},0);
}
export const PMC_CONTOUR_NAME = 'PMC yeni kontür denemesi';

// Preserve the live contour implementation and centimetre wire format exactly.
export const ACTIVE_PMC_PROFILE = Object.freeze({
  id:ACTIVE_PROFILE.id, revision:ACTIVE_PROFILE.revision,
  operationalApproved:ACTIVE_PROFILE.operationalApproved, deckMm:PMC_DECK_MM,
  source:'contour-check.html · A330F sağ kesit · 500 nokta',
  heightCm:contourHeight, outlineCm:contourOutline, widthAtHeightCm:contourWidthAtHeight,
});
export const ACTIVE_PMC_CM = Object.freeze({
  width:PMC_WIDTH, length:mmToCm(PMC_DECK_MM.nominal.length),
  margin:mmToCm(PMC_DECK_MM.edge), usableWidth:mmToCm(PMC_DECK_MM.usable.width),
  usableLength:mmToCm(PMC_DECK_MM.usable.length), maxHeight:MAX_HEIGHT,
  shoulderX:FLAT_END, lowHeight:contourHeight(PMC_WIDTH),
});
