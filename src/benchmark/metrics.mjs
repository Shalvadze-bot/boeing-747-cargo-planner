import {canonicalHash} from '../profiles/profile-hash.mjs';
import {evaluateCandidate} from '../p03/candidate-gateway.mjs';
import {normalizePmcInput} from '../pmc-search-strategies.mjs';
import {validatePmcCandidate} from '../pmc-candidate-validation.mjs';
import {measureLayout,balanceBasis} from '../packing/p04/stability.mjs';
import {mechanics} from '../packing/next/mechanics.mjs';
import {stackLimits} from '../packing/next/stack-limits.mjs';
import {floorQuality} from '../packing/next/floor-quality.mjs';

export const options={priority:'balance',goal:'recommended'};
const round=n=>n==null?null:Math.round(n*1e6)/1e6;
export function median(times){
  if(!times.length||times.some(n=>!Number.isFinite(n)||n<0))throw Error('Geçersiz süre.');
  const sorted=[...times].sort((a,b)=>a-b),i=Math.floor(times.length/2);
  return (sorted[i]+sorted[Math.floor((times.length-1)/2)])/2;
}
export const fingerprint=({rows,config})=>canonicalHash({rows,config,options});
export function measure(scenario,solve){
  const {rows,config}=structuredClone(scenario);
  const input=fingerprint(scenario);
  const start=performance.now();
  const {result:r,error}=solve(rows,config,{...options});
  const ms=performance.now()-start;
  if(error||!r||input!==fingerprint({rows,config}))throw Error('Motor sonucu veya girdi tutarsız.');
  const gate=evaluateCandidate({originalRows:rows,result:r,currentConfiguration:config,action:'accept-standard'});
  const normalized=normalizePmcInput(rows,config);
  const support=mechanics(r,{rows:normalized.rows,...stackLimits(config)});
  if(!gate.permitted||gate.simulationGeometryStatus!=='PASS'||gate.validationReport?.operationalApproved!==false||
    !validatePmcCandidate(normalized.rows,r.config,r).valid||support.violations.length||
    support.pieces.some(p=>p.supportFraction<1-1e-6))throw Error('Geometri, destek veya istif denetimi geçmedi.');
  const expected=rows.flatMap(row=>Array.from({length:row.quantity},(_,i)=>row.id+':'+(i+1))).sort();
  const ids=r.placements.map(p=>p.id).sort(),received=ids.concat(r.unplaced.map(p=>p.id)).sort();
  if(new Set(received).size!==expected.length||JSON.stringify(received)!==JSON.stringify(expected))
    throw Error('Parça kimlikleri uyuşmuyor.');
  const layout=measureLayout(r,balanceBasis(config));
  const heights=r.pallets.map(p=>Math.max(0,...p.items.map(b=>b.z+b.h)));
  const plan=r.placements.map(p=>[p.id,p.palletIndex,p.x,p.y,p.z,p.w,p.l,p.h,p.orientationFace,[...p.supportIds].sort()])
    .sort(([a],[b])=>a<b?-1:a>b?1:0);
  const metrics={input,plan:canonicalHash(plan),placedIds:canonicalHash(ids),profile:r.geometryProfile.hash,
    requested:expected.length,placed:ids.length,pmcs:r.pallets.length,raised:support.pieces.filter(p=>p.layer>1).length,
    top:round(Math.max(0,...heights)),height:heights.length?round(heights.reduce((a,b)=>a+b,0)/heights.length):null,
    layers:Math.max(0,...support.pieces.map(p=>p.layer)),floor:round(floorQuality(r)?.floorCoveragePct),
    meanOffset:round(layout.meanOffset),worstOffset:round(layout.worstOffset),meanHeight:round(layout.meanHeight),
    inversions:r.summary.unknownWeightCount?null:layout.inversions,unknown:r.summary.unknownWeightCount};
  canonicalHash(metrics);
  return {ms,metrics};
}
export function summarize(trials){
  if(!trials.length||trials.some(x=>canonicalHash(x.metrics)!==canonicalHash(trials[0].metrics)))
    throw Error('Tekrarlı ölçümlerde yerleşim değişti.');
  const ms=trials.map(t=>t.ms);
  return {...trials[0].metrics,ms:round(median(ms)),min:round(Math.min(...ms)),max:round(Math.max(...ms)),runs:ms.length};
}
