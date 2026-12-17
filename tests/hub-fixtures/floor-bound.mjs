// P05: analytical certificates for *one* horizontal layer, without overhang.
// Never used to accept a candidate or to change the planner's permissions.
// Each inequality below is necessary. Failure to prove a tight bound must
// leave a weaker bound or null, never an infeasibility claim for an aircraft.
import {PMC,contourHeight} from '../../src/pmc-engine.mjs';
import {ACTIVE_PROFILE} from '../../src/profiles/profile-registry.mjs';

const W=PMC.usableWidth,L=PMC.usableLength;
const pad=1e-4; // relax, rather than tighten, geometric comparisons (cm)
const min=(choices,key)=>Math.min(...choices.map(f=>f[key]));
const roof=ACTIVE_PROFILE.contour.sourcePairsCm.slice(0,ACTIVE_PROFILE.contour.roofSourceCount);
const decreasing=roof.every(([x,h],i)=>!i||roof[i-1][0]<=x&&roof[i-1][1]>=h);
const permittedHeight=width=>contourHeight(PMC.margin+width-pad)+pad;

function fiveGroups(pieces,all,length) {
  // At least three of five rectangles meet the same one of two lines.
  // Each such rectangle has length <= L - 2*minLength. Only use this
  // refinement when all those choices are wider than half the pallet.
  const triple=all.filter(f=>f.l<=L-2*length+pad);
  const narrow=all.filter(f=>2*f.w<=W+pad);
  if(!decreasing||!triple.length||!narrow.length||triple.some(f=>2*f.w<=W+pad))return null;
  // Wide rectangles cannot overlap one another in Y. Exactly three cover
  // at least 3*length, leaving at most "slack" for either remaining box.
  const slack=L-3*length;
  const longest=L-2*length,minimumOverlap=min(narrow,'l')-slack;
  if(slack < -pad||minimumOverlap<=longest+pad)return null;
  const minPair=min(triple,'w')+min(narrow,'w');
  if(minPair>W+pad)return {maxFiveGroups:0,reason:'PAIR_WIDTH'};
  // At any overlap, the outermost of the two boxes must be low enough for
  // their combined widths. A taller narrow box overlaps >=2 different wide
  // ones. If both narrow boxes are tall, their combined overlap needs three
  // wide ones (they cannot overlap each other where a wide one is present).
  const ceilingCm=permittedHeight(minPair);
  const low=pieces.filter(r=>r.h<=ceilingCm);
  const relaxed=Math.floor(low.length/2);
  const proof={minimumPairWidthCm:minPair,outerHeightAtPairCm:contourHeight(PMC.margin+minPair),
    minOverlapCm:minimumOverlap,qualifyingCount:low.length,requiredPerFive:2,maxFiveGroups:relaxed};
  if(!relaxed||2*relaxed!==low.length)return proof;
  // Equality requires exactly two low boxes in each group. Both must be
  // narrow, so all three wide boxes must come from the complementary set.
  const tall=pieces.filter(r=>r.h>ceilingCm);
  const wide=tall.map(r=>r.faces.filter(f=>f.l<=longest+pad));
  const required=low.map(r=>({h:r.h,faces:r.faces.filter(f=>2*f.w<=W+pad)}));
  if(required.some(r=>!r.faces.length)||wide.filter(f=>f.length).length<3*relaxed)
    return {...proof,maxFiveGroups:relaxed-1,refinement:'INSUFFICIENT_DISJOINT_CHOICES'};
  // A cut on width supplies a further necessary condition. Only count
  // demand for items impossible to pair with ANY wider tall choice.
  for(const cut of [...new Set(triple.map(f=>f.w))].sort((a,b)=>a-b)) {
    const eligible=wide.map(list=>list.filter(f=>f.w<=cut));
    const supply=eligible.reduce((n,list)=>n+Math.max(0,...list.map(f=>f.l)),0);
    const wider=wide.flat().filter(f=>f.w>cut);
    const forced=required.filter(r=>!r.faces.some(f=>wider.some(g=>
      f.w+g.w<=W+pad&&r.h<=permittedHeight(f.w+g.w))));
    const demand=forced.reduce((n,r)=>n+min(r.faces,'l')-slack,0);
    if(demand>supply+pad*pieces.length)return {...proof,maxFiveGroups:relaxed-1,
      refinement:'PAIR_LENGTH_CUT',cutWidthCm:cut,demandCm:demand,supplyCm:supply,forcedCount:forced.length};
  }
  return proof;
}

export function singleLayerBound(scenario) {
  const {rows,config={},scope}=scenario;
  if(scope!=='RESEARCH_SINGLE_LAYER'||config.longCargo||config.allowOverhang||!Array.isArray(rows)||
     !rows.length||rows.length>200||new Set(rows.map(r=>r.id)).size!==rows.length||
     rows.some(r=>!r.id||r.quantity!==1||r.stackable!==false||r.orientationMode!=='upright'||
      typeof r.allowRotation!=='boolean'||r.pieceOrientations!=null||
      ![r.width,r.length,r.height].every(n=>Number.isFinite(n)&&n>0)))return null;
  const pieces=rows.map(({width:w,length:l,height:h,allowRotation:yaw})=>({
    h,faces:yaw&&w!==l?[{w,l},{w:l,l:w}]:[{w,l}]
  }));
  const all=pieces.flatMap(p=>p.faces);
  const width=min(all,'w'),length=min(all,'l');
  if(width<=W/3+pad||length<=L/4+pad||width>W||length>L)return null;
  // Every interval wider than W/3 intersects at least one of x=W/3,
  // x=2W/3 in its interior. Boxes at a shared line have disjoint Y spans.
  const bySections=2*Math.floor((L+pad)/length);
  const byArea=Math.floor((W+pad)*(L+pad)/Math.min(...all.map(f=>f.w*f.l)));
  const perPmc=Math.min(byArea,bySections);
  if(!perPmc)return null;
  const refinement=perPmc===5?fiveGroups(pieces,all,length):null;
  const maximum=n=>Math.min(rows.length,perPmc*n-(refinement?Math.max(0,n-refinement.maxFiveGroups):0));
  let minimumPmcs=1;
  while(maximum(minimumPmcs)<rows.length)minimumPmcs++;
  const cap=config.maxPallets??rows.length;
  if(!Number.isInteger(cap)||cap<1)return null;
  return {profile:ACTIVE_PROFILE.id,revision:ACTIVE_PROFILE.revision,scope,eligible:rows.length,
    minWidthCm:width,minLengthCm:length,bySections,byArea,perPmc,refinement,minimumPmcs,
    maxPlacedAtCap:maximum(cap),operationalApproved:false};
}
