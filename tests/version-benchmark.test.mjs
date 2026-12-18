import test from 'node:test';
import assert from 'node:assert/strict';
import history from '../worker/benchmark-history.json' with {type:'json'};
import {compare} from '../src/benchmark/compare.mjs';
import {median,measure,summarize} from '../src/benchmark/metrics.mjs';
import {samples} from '../src/benchmark/scenarios.mjs';
import {runSuite,checkSuite} from '../src/benchmark/suite.mjs';

test('same conditions required, missing pieces and centre regression cannot be hidden by savings',()=>{
  const a=history.cases.equal.results[124];
  const diff=patch=>compare(a,{...a,...patch}).state;
  assert.equal(diff({input:'other'}),'skip');
  assert.equal(diff({profile:'other'}),'skip');
  assert.equal(diff({placed:83,pmcs:27}),'loss');
  assert.equal(diff({placedIds:'other'}),'review');
  assert.equal(diff({plan:'other'}),'changed');
  assert.equal(diff({meanOffset:null}),'review');
  assert.equal(diff({pmcs:29,worstOffset:a.worstOffset+1}),'review');
  assert.equal(diff({pmcs:29}),'gain');
  assert.equal(diff({}),'same');
  assert.equal(compare(undefined,a).state,'skip');
});
test('time noise, input mutation and unstable runs',()=>{
  const a={...history.cases.full.results[124],ms:100};
  assert.equal(median([9,1,2]),2);
  assert.equal(median([9,1,2,4]),3);
  assert.equal(compare(a,{...a,ms:150}).slow,false);
  assert.equal(compare(a,{...a,ms:151}).slow,true);
  assert.equal(compare(a,{...a,ms:300},{timing:false}).slow,false);
  assert.throws(()=>summarize([{metrics:{a:1},ms:1},{metrics:{a:2},ms:1}]));
  assert.throws(()=>measure(samples.rotate,rows=>{rows.pop();return {result:{}};}),/tutarsız/);
  assert.equal(samples.rotate.rows.length,2);
  assert.ok(checkSuite(history,runSuite(()=>{},()=>{throw Error()}),125).every(r=>r.state==='error'));
});
test('archive preserves V124 and V125 reference without rows or coordinates',()=>{
  assert.ok(Object.keys(history.cases).length>=11);
  for(const {results} of Object.values(history.cases)){
    assert.equal(compare(results[124],results[125]).state,'same');
    for(const r of Object.values(results)){
      assert.equal(r.runs,history.runs);
      assert.ok(r.ms>=r.min&&r.ms<=r.max);
      for(const [k,v] of Object.entries(r)){
        if(['input','plan','placedIds','profile'].includes(k))assert.match(v,/^[0-9a-f]{64}$/);
        else assert.ok(v===null||Number.isFinite(v));
      }
      if(r.unknown)assert.deepEqual([r.inversions,r.meanOffset,r.worstOffset,r.meanHeight],[null,null,null,null]);
    }
  }
  const f=history.cases.full.results;
  assert.deepEqual([f[119].pmcs,f[120].pmcs,f[124].pmcs,f[125].placed,f[125].requested],[32,29,28,84,90]);
  assert.equal(history.cases.layer.results[123],undefined);
});
test('current solver reproduces the reviewed release on every device scenario',()=>{
  const ticks=[];
  const checks=checkSuite(history,runSuite(p=>ticks.push(p.done)),history.version);
  assert.equal(ticks.length,24);
  assert.deepEqual(checks.map(x=>x.state),Array(6).fill('same'));
});
