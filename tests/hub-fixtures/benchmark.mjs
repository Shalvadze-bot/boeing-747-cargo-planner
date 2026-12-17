// P05. All measurements are from a single immutable scenario. No private
// inputs are imported at build time. Only aggregate metrics leave this runner.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {PMC,contourHeight} from '../../src/pmc-engine.mjs';
import {evaluateCandidate} from '../../src/p03/candidate-gateway.mjs';
import {validatePmcCandidate} from '../../src/pmc-candidate-validation.mjs';
import {normalizePmcInput} from '../../src/pmc-search-strategies.mjs';
import {measureLayout,balanceBasis} from '../../src/packing/p04/stability.mjs';
import {subtract} from '../../src/packing/p04/search.mjs';
import {planContact} from '../../src/packing/next/contact.mjs';
import {stable,cover,round,EPS} from '../../src/packing/next/spatial.mjs';
import {mechanics} from '../../src/packing/next/mechanics.mjs';
import {singleLayerBound} from './floor-bound.mjs';
export const sha=value=>createHash('sha256').update(typeof value==='string'?value:JSON.stringify(value)).digest('hex');

export function timing(samples) {
  const ordered=[...samples].sort((a,b)=>a-b),n=ordered.length;
  if(!n||ordered.some(t=>!Number.isFinite(t)||t<0))throw Error('Invalid times');
  const median=values=>(values[Math.floor(n/2)]+values[Math.floor((n-1)/2)])/2;
  const med=median(ordered);
  const mad=median(ordered.map(n=>Math.abs(n-med)).sort((a,b)=>a-b));
  return {runs:n,minMs:round(ordered[0]),medianMs:round(med),madMs:round(mad),maxMs:round(ordered.at(-1)),
    p95Ms:n>=20?round(ordered[Math.ceil(.95*n)-1]):null};
}

export function witnessFor({rows,config,held=[],scope,assumptions},result) {
  const sort=(a,b)=>stable(a.id,b.id);
  const placements=result.placements.map(({id,palletIndex,x,y,z,w,l,h,orientationFace,weight,supportIds})=>
    ({id,palletIndex,x,y,z,w,l,h,orientationFace,weight,supportIds:[...supportIds].sort()})).sort(sort);
  const unplaced=result.unplaced.map(p=>p.id).sort();
  const eligible=rows.flatMap(r=>Array.from({length:r.quantity},(_,i)=>r.id+':'+(i+1))).sort();
  const received=placements.map(b=>b.id).concat(unplaced).sort();
  assert.deepEqual(received,eligible,'Missing or substituted piece');
  assert.equal(new Set([...received,...held.map(r=>r.id)]).size,received.length+held.length,'Double counting');
  assert.equal(result.summary.requestedCount,eligible.length);
  if(scope==='RESEARCH_SINGLE_LAYER')assert(placements.every(b=>b.z===0 && b.orientationFace==='upright'));
  const inputHash=sha({rows,config,held,scope,assumptions,profile:result.profile});
  return {inputHash,placements,unplaced,held};
}

export function validateTrial(scenario,result) {
  const {rows,config}=scenario;
  const independent=evaluateCandidate({originalRows:rows,currentConfiguration:config,result,action:'accept-standard'});
  const verified=validatePmcCandidate(normalizePmcInput(rows,config).rows,result.config,result);
  assert.equal(independent.simulationGeometryStatus,'PASS',JSON.stringify(independent.blockingReasons));
  assert.equal(independent.permitted,true);
  assert.equal(verified.valid,true,JSON.stringify(verified.errors));
  return {status:independent.simulationGeometryStatus,complete:independent.completeness,
    operational:'UNKNOWN',violations:0};
}

export function metrics(result) {
  const m=measureLayout(result,balanceBasis(result.config));
  const {decks,...layout}=m;
  const boundary={x0:PMC.margin,y0:PMC.margin,x1:PMC.width-PMC.margin,y1:PMC.length-PMC.margin};
  const base={x:PMC.margin,y:PMC.margin,w:PMC.usableWidth,l:PMC.usableLength};
  const decksLocal=result.pallets.map(d=>d.items.map(b=>({...b,y:b.y-d.index*PMC.length})));
  let occupied=0,largestGapCm2=0;
  const gross=decksLocal.length*base.w*base.l;
  for(const boxes of decksLocal) {
    const floor=boxes.filter(b=>b.z<=EPS);
    occupied+=cover(base,floor).area;
    const spaces=floor.reduce(subtract,[boundary]);
    for(const s of spaces)largestGapCm2=Math.max(largestGapCm2,(s.x1-s.x0)*(s.y1-s.y0));
  }
  const support=mechanics(result);
  const clearances=result.placements.map(b=>{
    const mirrored=!!result.config.mirrored;
    return (contourHeight(mirrored?b.x:b.x+b.w,mirrored)-b.z-b.h)*10;
  });
  return {...layout,top:Math.max(0,...result.placements.map(b=>b.z+b.h)),
    minimumContourMm:clearances.length?round(Math.min(...clearances)):null,
    minimumSupportFraction:support.pieces.length?round(Math.min(...support.pieces.map(p=>p.supportFraction))):null,
    staticModelViolations:support.violations.length,operationalStatus:support.operationalStatus,
    cargoM3:round(result.placements.reduce((s,b)=>s+b.w*b.l*b.h,0)/1e6),installedEpsM3:0,
    knownKg:result.summary.knownWeightKg,unknownKgCount:result.summary.unknownWeightCount,
    utilization:gross?round(occupied/gross):null,freeUnionCm2:round(gross-occupied),largestGapCm2:round(largestGapCm2),
    ...planContact(decksLocal,boundary)};
}

export function bench(scenario,solver,{runs=1,warmup=0}={}) {
  if(!Number.isInteger(runs)||runs<1||runs>100||!Number.isInteger(warmup)||warmup<0||warmup>10)
    throw Error('Run count out of range');
  const before=sha(scenario),samples=[];
  let first,planHash,traceHash;
  for(let i=-warmup;i<runs;i++) {
    const t=performance.now();
    const attempt=solver(scenario.rows,scenario.config);
    const ms=performance.now()-t;
    assert.equal(before,sha(scenario),'Source modified');
    assert(!attempt.error && attempt.result,attempt.error);
    const witness=witnessFor(scenario,attempt.result);
    const checks=validateTrial(scenario,attempt.result);
    const digest=sha(witness),trace=attempt.diagnostics?.next??null;
    if(first) {
      assert.equal(digest,planHash,'Unstable plan');
      assert.equal(sha(trace),traceHash,'Unstable search');
    } else {
      planHash=digest;
      traceHash=sha(trace);
      first={checks,witness,planHash,traceHash,metrics:metrics(attempt.result),
        search:trace?{...trace.counters,termination:trace.termination,winner:trace.winner,seed:trace.seed}:null};
    }
    if(i>=0)samples.push(ms);
  }
  const {witness,...record}=first;
  const held=witness.held.length,placed=witness.placements.length,unplaced=witness.unplaced.length;
  const bound=singleLayerBound(scenario);
  if(bound){
    assert(placed<=bound.maxPlacedAtCap,'Cardinality contradicts layer bound');
    if(!unplaced)assert(record.metrics.pmcs>=bound.minimumPmcs,'Pallet count contradicts layer bound');
  }
  // Includes Node, prior trials in this process and validation. A fresh
  // process per case/variant is required for comparable RSS figures.
  const processPeakRssBytes=process.resourceUsage().maxRSS*1024;
  return {record:{...record,inputHash:witness.inputHash,requested:held+placed+unplaced,eligible:placed+unplaced,
    placed,unplaced,held,timing:timing(samples),bound,processPeakRssBytes},witness};
}
