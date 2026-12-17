import {EPS} from './spatial.mjs';
import {floorQuality} from './floor-quality.mjs';

// Geometrical preferences, not a certification of packaging strength or
// dynamic load stability. Use actual oriented footprints and support paths.
export function foundationQuality(result) {
  const ordered=[...result.placements].sort((a,b)=>a.z-b.z);
  const layers=new Map();
  let raisedFootprintM2=0,footprintElevationM2Cm=0,maxLayer=0,raisedCount=0;
  for(const b of ordered){
    const layer=1+Math.max(0,...b.supportIds.map(id=>layers.get(id)??0));
    layers.set(b.id,layer);
    maxLayer=Math.max(maxLayer,layer);
    if(b.z>EPS){
      raisedCount++;
      raisedFootprintM2+=b.w*b.l/10000;
      footprintElevationM2Cm+=b.w*b.l*b.z/10000;
    }
  }
  return {raisedFootprintM2,footprintElevationM2Cm,maxLayer,raisedCount};
}

// Do not trade pieces, pallets, geometric shape, or weight balance for a
// nicer visual stack. The caller independently checks all hard constraints.
export function foundationBetter(a,b) {
  const x=a.metrics,y=b.metrics;
  if(x.placed!==y.placed)return x.placed>y.placed;
  if(x.pmcs!==y.pmcs)return x.pmcs<y.pmcs;
  if(x.inversions>y.inversions||x.peak>y.peak+EPS||x.top>y.top+EPS)return false;
  for(const k of ['meanOffset','worstOffset','meanHeight']){
    if(y[k]!=null&&(x[k]==null||x[k]>y[k]+EPS))return false;
  }
  const xf=x.floor??floorQuality(a.result),yf=y.floor??floorQuality(b.result);
  const xs=x.foundation??foundationQuality(a.result),ys=y.foundation??foundationQuality(b.result);
  if(!xf||!yf||xf.floorCoveragePct+EPS<yf.floorCoveragePct||
    xs.maxLayer>ys.maxLayer||xs.footprintElevationM2Cm>ys.footprintElevationM2Cm+EPS)return false;
  // A larger connected free patch is useful, but it must not veto a better
  // foundation merely because more of the previously empty floor is used.
  return xs.footprintElevationM2Cm+EPS<ys.footprintElevationM2Cm||
    xs.maxLayer<ys.maxLayer||xf.floorCoveragePct>yf.floorCoveragePct+EPS;
}
