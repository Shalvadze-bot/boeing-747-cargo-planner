// Offline, synthetic A/B comparison. No customer data and no service calls.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { runPacking, DEFAULT_CONFIG, SAMPLE_CARGO } from '../src/pmc-engine.mjs';
import { evaluateCandidate } from '../src/p03/candidate-gateway.mjs';
import { stampPlannerResult } from '../src/p03/planner-validation.mjs';
import { validatePmcCandidate } from '../src/pmc-candidate-validation.mjs';
import { optimizePmc } from '../src/packing/p04/optimizer.mjs';
import { measureLayout, balanceBasis } from '../src/packing/p04/stability.mjs';

let seed=20261213;
const rand=n=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return Math.floor(n*seed/2**32);};
const scenarios=[];
for (const mode of ['upright','side-width','side-length','all']) {
  scenarios.push({name:'demo-'+mode,rows:SAMPLE_CARGO.map(r=>r.id==='c'?{...r,orientationMode:mode}:r),config:DEFAULT_CONFIG});
}
for (let n=0;n<100;n++) {
  const rows=Array.from({length:3+rand(6)},(_,i)=>({
    id:'r'+i,name:'Koli '+i,width:22+rand(103),length:25+rand(125),height:18+rand(135),
    quantity:1+rand(6),weight:n%9===0 && i===1 ? null : 1+rand(150),
    allowRotation:rand(4)>0,stackable:rand(4)>0,
    orientationMode:['upright','side-width','side-length','all'][rand(4)],
    pieceOrientations:i===0?{1:'upright'}:{},
  }));
  scenarios.push({name:'seed-'+n,rows,config:{...DEFAULT_CONFIG,mirrored:!!(n%2),maxPallets:[null,1,2,3,6][n%5]}});
}
const report=[];
for (const {name,rows,config} of scenarios) {
  const before=JSON.stringify({rows,config});
  const legacy=stampPlannerResult(runPacking(rows,config),rows,config);
  const valid=evaluateCandidate({result:legacy,originalRows:rows,currentConfiguration:config,action:'accept-standard'}).permitted
    && validatePmcCandidate(rows,legacy.config,legacy).valid;
  const t=performance.now();
  const {result,evaluation,diagnostics,error}=optimizePmc(rows,config);
  const elapsed=Math.round(performance.now()-t);
  assert.equal(error,undefined,name);
  assert.equal(JSON.stringify({rows,config}),before,name);
  assert.equal(evaluation.permitted,true,name);
  assert.equal(evaluation.validationReport.operationalApproved,false);
  assert.equal(evaluation.freshnessStatus,'CURRENT');
  assert.equal(validatePmcCandidate(rows,result.config,result).valid,true,name);
  const a=measureLayout(legacy,balanceBasis(config)),b=measureLayout(result,balanceBasis(config));
  if (valid) {
    assert.ok(b.placed>=a.placed,name);
    if (b.placed===a.placed) assert.ok(b.pmcs<=a.pmcs,name);
  }
  const delta=!valid?'recovered':b.placed>a.placed?'more':b.pmcs<a.pmcs?'fewer':'same';
  report.push({name,delta,elapsed,selected:diagnostics.goals.recommended,options:diagnostics.distinct,
    before:a&&[a.placed,a.pmcs,a.peak,a.inversions,a.meanOffset],
    after:[b.placed,b.pmcs,b.peak,b.inversions,b.meanOffset]});
}
const counts=key=>Object.fromEntries(Object.entries(Object.groupBy(report,x=>x[key])).map(([k,v])=>[k,v.length]));
console.log(JSON.stringify({n:report.length,delta:counts('delta'),selected:counts('selected'),
  maxMs:Math.max(...report.map(x=>x.elapsed)),report},null,2));
