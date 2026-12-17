import {PMC,preparePacking} from '../../pmc-engine.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {preparePieces,rank} from '../p04/search.mjs';
import {EPS} from './spatial.mjs';
import {roofRange} from './mep.mjs';
import {floorQuality} from './floor-quality.mjs';
import {foundationQuality} from './foundation-quality.mjs';

// Maximum physically feasible footprint among the explicitly permitted faces.
// Classify by this footprint, not original length, colour or current pose.
export function floorPotential(piece){
  return Math.max(0,...piece.faces.filter(f=>{
    const r=roofRange(f.h);
    return r&&f.w<=r.right-r.left+EPS&&f.l<=PMC.usableLength+EPS;
  }).map(f=>f.w*f.l));
}

export function potentialFor(pieces){
  return new Map(pieces.map(p=>[p.item.instanceId,floorPotential(p)]));
}

function potentialsFromResult(result){
  const origin=result.validationOrigin;
  if(!origin?.rows)return new Map(result.placements.map(b=>[b.id,b.w*b.l]));
  const {rows,config}=normalizePmcInput(origin.rows,origin.configuration??result.config);
  const {items}=preparePacking(rows,config);
  return potentialFor(preparePieces(items));
}

export function redistributionQuality(result,potentials=potentialsFromResult(result)){
  const maxArea=Math.max(1,...potentials.values());
  const boxes=new Map(result.placements.map(b=>[b.id,b]));
  let wideRaised=0,wideOverSmaller=0,broadLift=0,smallLift=0,smallTopSquares=0;
  let wideFloor=0,wideTotal=0;
  for(const b of result.placements){
    const area=potentials.get(b.id)??b.w*b.l;
    const weight=area/maxArea;
    // 65% is a search grouping heuristic, not an operational limit.
    const wide=weight>=0.65-EPS;
    if(wide)wideTotal++;
    if(wide&&b.z<=EPS)wideFloor++;
    if(b.z>EPS){
      if(wide)wideRaised++;
      if(wide&&b.supportIds.some(id=>{
        const lower=boxes.get(id);
        return lower&&lower.w*lower.l+EPS<b.w*b.l;
      }))wideOverSmaller++;
      broadLift+=weight**2*b.z;
    }
    if(!wide){
      smallLift+=b.z;
      smallTopSquares+=(b.z+b.h)**2;
    }
  }
  return {wideRaised,wideOverSmaller,wideFloor,wideTotal,broadLift,smallLift,smallTopSquares,
    ...foundationQuality(result)};
}

export function redistributionScore(m,q){
  return [q.wideRaised,q.wideOverSmaller,q.maxLayer,m.top,q.broadLift,q.smallTopSquares,q.smallLift];
}

// The input limits and independent validator are authoritative. A comparison
// tolerance is a search preference, not a new CG limit or safety threshold.
// For a simultaneous wide-floor and lower-top gain, allow a larger soft
// estimate trade-off; for minor rearrangements keep the tight 1% allowance.
// Compare every candidate against the original winner to avoid accumulating it.
export function redistributionEligible(a,base,quality,layerFirst=false){
  const x=a.metrics,y=base.metrics;
  if(x.placed<y.placed||x.pmcs>y.pmcs)return false;
  if(x.placed===y.placed){
    const ids=new Set(a.result.placements.map(b=>b.id));
    if(base.result.placements.some(b=>!ids.has(b.id)))return false;
  }
  if(x.placed>y.placed||x.pmcs<y.pmcs)return true;
  if(x.inversions>y.inversions||x.top>y.top+EPS)return false;
  const ax=quality(a),by=quality(base);
  if(ax.maxLayer>by.maxLayer)return false;
  const af=x.floor??floorQuality(a.result),bf=y.floor??floorQuality(base.result);
  if(!af||!bf||af.floorCoveragePct+EPS<bf.floorCoveragePct)return false;
  const majorGain=ax.wideRaised<by.wideRaised&&x.top+EPS<y.top&&af.floorCoveragePct>bf.floorCoveragePct+EPS;
  // Individual aspect ratio is a soft preference. Trade it only for a
  // substantial layer reduction with broad loads on deck, improved coverage,
  // lower top and mass height, and no heavy-over-light inversion or extra drift.
  const tallerFace=x.peak>y.peak+EPS;
  if(tallerFace&&!(layerFirst&&ax.maxLayer+2<=by.maxLayer&&ax.wideRaised===0&&
    af.floorCoveragePct>bf.floorCoveragePct+EPS&&x.top<y.top-EPS&&x.inversions===0&&
    x.meanHeight!=null&&y.meanHeight!=null&&x.meanHeight<y.meanHeight-EPS&&
    x.worstOffset<=y.worstOffset+EPS&&x.meanOffset<=y.meanOffset+EPS))return false;
  const tolerance=PMC.width*(majorGain&&!tallerFace?0.05:0.01);
  for(const k of ['meanOffset','worstOffset','meanHeight'])
    if(y[k]!=null&&(x[k]==null||x[k]>y[k]+tolerance+EPS))return false;
  return true;
}

export function chooseRedistribution(pool,base,potentials){
  const cache=new Map(),referencePotentials=potentials??potentialsFromResult(base.result);
  const quality=c=>{if(!cache.has(c))cache.set(c,redistributionQuality(c.result,referencePotentials));return cache.get(c);};
  let best=base;
  for(const c of pool){
    if(c===best||!redistributionEligible(c,base,quality))continue;
    const x=c.metrics,y=best.metrics;
    if(x.placed>y.placed||x.placed===y.placed&&x.pmcs<y.pmcs){best=c;continue;}
    if(x.placed!==y.placed||x.pmcs!==y.pmcs)continue;
    if(rank(redistributionScore(x,quality(c)),redistributionScore(y,quality(best)))<0)best=c;
  }
  return {best,quality:quality(best),baseline:quality(base)};
}

export const layerCandidate=c=>c.id?.startsWith('foundation-v68-');

// Compare only complete, independently verified layouts to the previous
// recommendation, never against an intermediate step in a chain of trades.
export function chooseLayerFirst(pool,base,potentials){
  const layers=pool.filter(layerCandidate);
  if(!layers.length)return base;
  const reference=potentials??potentialsFromResult(base.result);
  const cache=new Map();
  const quality=c=>{
    if(!cache.has(c))cache.set(c,redistributionQuality(c.result,reference));
    return cache.get(c);
  };
  const key=c=>{
    const q=quality(c),m=c.metrics;
    return [q.maxLayer,q.wideRaised,q.wideOverSmaller,m.inversions,m.top,q.raisedCount,
      q.footprintElevationM2Cm,m.peak,m.worstOffset??Infinity,m.meanOffset??Infinity];
  };
  let best=base;
  for(const c of layers){
    if(c.metrics.placed!==base.metrics.placed||c.metrics.pmcs!==base.metrics.pmcs||
      c.result.unplaced.length||!redistributionEligible(c,base,quality,true))continue;
    const q=quality(c),old=quality(base);
    if(q.wideRaised>old.wideRaised||q.wideOverSmaller>old.wideOverSmaller)continue;
    if(rank(key(c),key(best))<0)best=c;
  }
  return best;
}
