// V67 independently compared to the full V66 result. A smaller free
// rectangle is allowed only when the selected foundation/stack improves and
// total floor coverage is maintained. No operational approval is claimed.
import assert from 'node:assert/strict';
import {demo} from '../tests/hub-fixtures/examples.mjs';
import {generate} from '../tests/hub-fixtures/probe.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {redistributionQuality,redistributionEligible} from '../src/packing/next/redistribution-quality.mjs';
import {floorQuality} from '../src/packing/next/floor-quality.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';
const cases=[...['kutular','mor','mor-dik','tek-palet','dar-alan','eps','ucak'].map(id=>[id,demo(id)]),
  ...[3,4,8,10,13,15,19,23,28,32,41,44,50,72,100].map(seed=>['seed-'+seed,generate(seed)])];
const records=[];
for(const [id,{rows,config}] of cases){
  const measure=redistribution=>{
    let winner;
    const start=performance.now();
    const run=solveStudy(rows,config,{redistribution,onVerified:c=>{
      // winner is retrieved by its exact ID after search.
      (runPool??=[]).push(c);
    }});
    const ms=performance.now()-start;
    winner=runPool.find(c=>c.id===run.diagnostics.next.winner);
    assert(winner,id);
    assert.equal(run.evaluation.permitted,true,id);
    assert.equal(run.evaluation.validationReport.operationalApproved,false,id);
    assert.deepEqual(mechanics(run.result).violations,[],id);
    return {winner,ms};
  };
  let runPool=[];
  const a=measure(false);
  runPool=[];
  const b=measure(true);
  assert.ok(redistributionEligible(b.winner,a.winner,c=>redistributionQuality(c.result)),id);
  const report=x=>({id:x.winner.id,pieces:x.winner.metrics.placed,pmcs:x.winner.metrics.pmcs,
    top:x.winner.metrics.top,...floorQuality(x.winner.result),...redistributionQuality(x.winner.result),ms:x.ms});
  records.push({case:id,before:report(a),after:report(b)});
}
console.log(JSON.stringify({cases:records.length,results:records},null,2));
