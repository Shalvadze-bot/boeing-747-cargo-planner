import assert from 'node:assert/strict';
import test from 'node:test';
import { TC_MCZ_RECORDED,profileRef } from '../src/profiles/aircraft-profiles.mjs';
import { matchedInputs,matchedStandard,parsePrivateBenchmark } from '../src/benchmark/benchmark-inputs.mjs';
import { collectBenchmarkMetrics,summarizeTimes } from '../src/benchmark/benchmark-metrics.mjs';
import { runPackingV2 } from '../src/packing/optimizer-v2.mjs';

const config={maxPallets:1,geometryProfile:profileRef(TC_MCZ_RECORDED)};
const row=(id,changes={})=>({id,width:100,length:100,height:50,quantity:1,weight:20,orientationMode:'upright',
  allowRotation:false,stackable:true,...changes});

test('matched engines keep held identifiers separate and disable stacking in both',()=>{
  const rows=[row('mixed',{quantity:3,orientationMode:null,pieceOrientations:{2:'upright'}}),row('upright')];
  const bundle=matchedInputs(rows);
  const standard=matchedStandard(bundle,config);
  const v2=runPackingV2(bundle.normalized,{...config,packingEngine:'v2'});
  for(const result of [standard,v2]){
    assert.deepEqual(result.placements.map(box=>box.id).sort(),['mixed:2','upright:1']);
    assert.deepEqual(result.unplaced.map(box=>box.id),['mixed:1','mixed:3']);
    assert.ok(result.placements.every(box=>box.z===0));
    assert.equal(result.geometryReview.checks.accounting.status,'PASS');
  }
});
test('residual free area uses a physical union and timing does not enter hashes',()=>{
  const bundle=matchedInputs([row('fits')]);
  const result=runPackingV2(bundle.normalized,{...config,packingEngine:'v2'});
  const one=collectBenchmarkMetrics(bundle.normalized,result,TC_MCZ_RECORDED,bundle.input);
  result.optimization.runtimeMs+=99;
  const two=collectBenchmarkMetrics(bundle.normalized,result,TC_MCZ_RECORDED,bundle.input);
  assert.ok(Math.abs(one.actualFreeAreaMm2-(2268.4*3005-1e6))<1e-8);
  assert.ok(one.largestResidualMm2<one.actualFreeAreaMm2);
  assert.equal(one.hash,two.hash);
  assert.equal(one.lowerBounds.area,1);
  assert.equal(one.lowerBounds.packageCount,1);
  assert.deepEqual(one.knownViolations,[]);
});
test('percentile requires enough samples and reports nearest rank when available',()=>{
  assert.equal(summarizeTimes([3,1,5]).p95Ms,null);
  const stats=summarizeTimes(Array.from({length:21},(_,i)=>i+1));
  assert.equal(stats.medianMs,11);
  assert.equal(stats.p95Ms,20);
  assert.equal(stats.rangeMs,20);
});
test('private CSV loader checks canonical physical IDs and control totals',()=>{
  const body=Array.from({length:39},(_,index)=>[
    index+2,'BD001-'+String(index+1).padStart(2,'0'),index+1,1100,950,1350,1,index===38?170:154,
  ].join(',')).join('\n');
  const text='\ufeffSheet,Cargo\n1,item_id,source_row,length_mm,width_mm,height_mm,quantity,gross_kg\n'+body+'\nSheet,README\n';
  const csv=parsePrivateBenchmark(text,'BD001');
  assert.equal(csv.length,39);
  assert.equal(csv[0].width,95);
  assert.equal(csv[0].length,110);
  assert.throws(()=>parsePrivateBenchmark(text.replace(',170\n',',169\n'),'BD001'),/kontrol toplamı/);
});
