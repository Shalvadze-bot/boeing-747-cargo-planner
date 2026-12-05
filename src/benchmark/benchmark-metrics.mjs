import { planContact } from '../packing/vcs.mjs';
import { createHash } from 'node:crypto';
import { legacyBoxToMm } from '../geometry/coordinates.mjs';
import { validateGeometryPlan } from '../geometry/validate-plan.mjs';
import { boxRect, rectangleUnionArea, rectArea, subtractRectangle, usableFootprint } from '../packing/maximal-space.mjs';
import { stableId } from '../packing/single-layer-input.mjs';

export const hashText=text=>createHash('sha256').update(text).digest('hex');

export function lowerBounds(pieces, footprint) {
  if (!pieces.length) return { area:0, packageCount:0, areaMm2:0, maxBySmallestArea:0 };
  const areas=pieces.map(piece=>piece.area);
  const total=areas.reduce((sum,area)=>sum+area,0);
  const capacity=rectArea(footprint);
  const areaTolerance=Number.EPSILON*capacity*pieces.length;
  const maxBySmallestArea=Math.floor((capacity+areaTolerance)/Math.min(...areas));
  return {area:Math.ceil((total-areaTolerance)/capacity),
    packageCount:maxBySmallestArea===0?null:Math.ceil(pieces.length/maxBySmallestArea),
    areaMm2:total,maxBySmallestArea};
}

export function summarizeTimes(times) {
  const sorted=[...times].sort((a,b)=>a-b);
  const middle=sorted.length/2;
  return {minMs:sorted[0],maxMs:sorted.at(-1),
    medianMs:Number.isInteger(middle)?(sorted[middle-1]+sorted[middle])/2:sorted[Math.floor(middle)],
    p95Ms:sorted.length>=20?sorted[Math.ceil(sorted.length*.95)-1]:null,
    rangeMs:sorted.at(-1)-sorted[0],samples:times.length};
}

function round(value) {
  return Number(value.toFixed(6));
}

export function collectBenchmarkMetrics(rows, result, profile, input) {
  const review=validateGeometryPlan({rows,config:result.config,result,fresh:true});
  const {counts}=review;
  const footprint=usableFootprint(profile.deck);
  const physicalArea=rectArea(footprint)*counts.physicalPmcs;
  const lengthCm=profile.deck.nominalMm.value.length/10;
  const byId=new Map(rows.map(row=>[row.id,row]));
  const checked=new Map(review.placements.map(box=>[box.id,box]));
  const placed=result.placements.filter(box=>checked.has(box.id));
  const canonical=placed.map(placement=>legacyBoxToMm(placement,placement.palletIndex,lengthCm));
  const coords=canonical.map(box=>{
    return {id:box.id,pmc:box.palletIndex+1,x:round(box.x),y:round(box.y),z:round(box.z),
      w:round(box.w),l:round(box.l),h:round(box.h),yaw:box.rotated?90:0,
      roofMarginMm:checked.get(box.id).roofMarginMm};
  }).sort((a,b)=>stableId(a.id,b.id));
  const groups=new Map(result.pallets.map(pallet=>[pallet.index+1,[]]));
  for(const box of canonical) groups.get(box.palletIndex+1).push(box);
  const contact=planContact(groups.values(),footprint);
  const free=[...groups.values()].map(boxes=>boxes.reduce((regions,box)=>subtractRectangle(regions,boxRect(box)),[footprint]));
  const actualFreeAreaMm2=free.reduce((sum,rectangles)=>sum+rectangleUnionArea(rectangles),0);
  const largestResidualMm2=Math.max(0,...free.flat().map(rectArea));
  const margins=coords.flatMap(c=>Number.isFinite(c.roofMarginMm)?[c.roofMarginMm]:[]);
  const dispositions=result.unplaced.map(item=>[item.id,item.disposition??'UNPLACED']).sort((a,b)=>stableId(a[0],b[0]));
  const hash=hashText(JSON.stringify([review.profile,coords,dispositions]));
  const optimization=result.optimization??result.benchmarkSearch;
  const knownViolations=Object.entries(review.checks).flatMap(([key,check])=>
    key==='completeness'?[]:check.issues.filter(issue=>issue.status==='FAIL').map(issue=>({check:key,...issue})));
  return { requested:counts.requested,eligible:input.pieces.length,placed:counts.placed,unplaced:counts.unplaced,held:counts.held,
    physicalPmcs:counts.physicalPmcs, volumeM3:coords.reduce((sum,box)=>sum+box.w*box.l*box.h/1e9,0),
    placedKnownKg:result.placements.filter(box=>checked.has(box.id)).reduce((sum,box)=>sum+(byId.get(box.rowId)?.weight??0),0),
    footprintUtilization:physicalArea>0?(physicalArea-actualFreeAreaMm2)/physicalArea:null,
    actualFreeAreaMm2,largestResidualMm2,contact,
    residualRectangles:free.reduce((sum,rectangles)=>sum+rectangles.length,0),
    minimumContourMm:margins.length?Math.min(...margins):null,
    knownViolations,unknownChecks:Object.keys(review.checks).filter(key=>review.checks[key].status==='UNKNOWN'),
    candidatesGenerated:optimization?.candidatesGenerated??null,candidatesRejected:optimization?.candidatesRejected??null,
    feasibilityProbes:optimization?.feasibilityProbes??null,searchWork:optimization?.searchWork??null,
    collisionQueries:optimization?.collisionQueries??null,collisionNeighbours:optimization?.collisionNeighbours??null,
    exactCollisionChecks:optimization?.exactCollisionChecks??null,
    gridCellMm:optimization?.gridCellMm??null,lns:optimization?.lns??null,seed:optimization?.seed??null,
    iterations:optimization?.iterationsCompleted??null,sortingStrategy:optimization?.sortingStrategy??null,
    termination:optimization?.termination??'STANDARD_COMPLETED',
    operationalApproved:review.operationalApproved,hash,coords,dispositions,lowerBounds:lowerBounds(input.pieces,footprint),
  };
}
