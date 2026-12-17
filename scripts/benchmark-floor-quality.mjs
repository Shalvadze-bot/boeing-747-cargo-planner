// V65/V66 floor-gap regression gate. V67's separate redistribution gate
// intentionally measures the trade-off between unused gap and occupied floor.
// Only aggregated measurements from synthetic inputs.
import assert from 'node:assert/strict';
import {demo} from '../tests/hub-fixtures/examples.mjs';
import {generate} from '../tests/hub-fixtures/probe.mjs';
import {bench} from '../tests/hub-fixtures/benchmark.mjs';
import {floorQuality} from '../src/packing/next/floor-quality.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';

const cases=Object.entries(Object.fromEntries([
  ...['kutular','mor','mor-dik','tek-palet','dar-alan','eps','ucak'].map(id=>[id,demo(id)]),
  ...[3,4,8,13,19,23,28,32,41,50,72,100].map(seed=>['seed-'+seed,generate(seed)]),
]));
const out=[];
for (const [name,scenario] of cases){
  const measure = quality => {
    let actual;
    const {metrics,timing,checks:validation,search}=bench(scenario,(rows,config)=>{
      const result=solveStudy(rows,config,{quality,redistribution:false});
      actual=floorQuality(result.result);
      return result;
    },{runs:2}).record;
    return {placed:metrics.placed,pmcs:metrics.pmcs,top:metrics.top,
      violations:metrics.staticModelViolations,ms:timing.medianMs,
      floor:actual,work:search?.work,validation};
  };
  const before=measure(false), after=measure(true);
  assert.equal(after.violations,0,name);
  assert.ok(after.placed>=before.placed,name+' lost pieces');
  if(after.placed===before.placed){
    assert.ok(after.pmcs<=before.pmcs,name+' more pallets for equal count');
    if(after.pmcs===before.pmcs){
      assert.ok(after.top<=before.top+1e-6,name+' increased stack height');
      assert.ok(after.floor.floorCoveragePct+1e-6>=before.floor.floorCoveragePct,name+' degraded floor coverage');
      assert.ok(after.floor.largestFreeFloorM2+1e-6>=before.floor.largestFreeFloorM2,name+' shrank reusable floor gap');
    }
  }
  out.push({name,before,after});
}
console.log(JSON.stringify({cases:out.length,results:out},null,2));
