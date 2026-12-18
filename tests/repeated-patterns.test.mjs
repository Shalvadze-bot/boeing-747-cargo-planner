import test from 'node:test';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import assert from 'node:assert/strict';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {repeatedLayout} from '../src/packing/next/repeated-patterns.mjs';
import {preparePacking,assemblePacking} from '../src/pmc-engine.mjs';
import {preparePieces} from '../src/packing/p04/search.mjs';
import {balanceBasis} from '../src/packing/p04/stability.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';

const config={maxPallets:null,mirrored:false,allowOverhang:false};
const row=(id,length,width,height,quantity)=>({id,name:'Test '+id,length,width,height,quantity,
  weight:null,stackable:true,allowRotation:true,orientationMode:'all',color:'#aabbcc'});
const example=[[230,150,110,4],[135,115,110,8],[230,60,150,3],[230,135,80,5],[230,150,130,3],
  [230,180,70,3],[230,147,95,6],[230,180,140,4],[230,45,150,3],[230,90,150,1]].map((v,i)=>row('R'+i,...v));
test('repeated patterns reduce PMC count, replay deterministically and permit a V118 fallback',()=>{
  const opts={goal:'recommended',priority:'balance'};
  const baseline=solveStudy(example,config,{...opts,patterns:false});
  const d=solveStudy(example,config,opts);
  const again=solveStudy(example,config,opts);
  assert.equal(d.diagnostics.next.patterns.accepted,true);
  assert.deepEqual(d.result.placements,again.result.placements);
  assert.ok(d.result.pallets.length<baseline.result.pallets.length);
  assert.deepEqual(d.result.placements.map(b=>b.id).sort(),baseline.result.placements.map(b=>b.id).sort());
  assert.deepEqual(d.result.unplaced,baseline.result.unplaced);
  assert.equal(d.evaluation.permitted,true);
  assert.equal(d.evaluation.validationReport.operationalApproved,false);
  assert.equal(d.result.placements.length,40);
  assert.deepEqual(mechanics(d.result).violations,[]);
  validateTrial({rows:example,config},d.result);
  witnessFor({rows:example,config},d.result);
  const limited=solveStudy(example,config,{work:12});
  assert.equal(limited.diagnostics.next.patterns.groups,undefined);
  assert.ok(limited.diagnostics.next.counters.work<=12);
});

function tryPatterns(rows,mirrored=false,limit=null){
  const cfg={...config,mirrored};
  const {items,result}=preparePacking(rows,cfg);
  const basis=balanceBasis(cfg);
  basis.input.maxGross=limit;
  const stats={};
  const raw=repeatedLayout(preparePieces(items),{result,metrics:{pmcs:2,peak:4,top:224}},basis,stats);
  return {stats,plan:raw&&stampPlannerResult(assemblePacking(result,items.length,raw),rows,cfg)};
}
const upright=(...v)=>({...row(...v),orientationMode:'upright',allowRotation:false});
const bottom={...upright('A',230,150,110,1),weight:100,maxStackLoadKg:60};
const top={...upright('B',115,140,110,2),weight:30,stackable:false};
test('two identical top boxes keep their support and identities on either contour',()=>{
  for(const mirrored of [false,true]){
    const rows=[bottom,top],{plan}=tryPatterns(rows,mirrored);
    assert.equal(plan.pallets.length,1);
    assert.equal(plan.placements.length,3);
    assert.deepEqual(plan.placements.slice(1).map(b=>b.supportIds),[['A:1'],['A:1']]);
    assert.ok(plan.placements.every(b=>b.orientationFace==='upright'&&!b.rotated));
    assert.deepEqual(mechanics(plan,{rows}).violations,[]);
    validateTrial({rows,config:{...config,mirrored}},plan);
  }
});
test('a combined pattern cannot bypass stack, mass or gross limits',()=>{
  assert.equal(tryPatterns([{...bottom,stackable:false},top]).plan,null);
  assert.equal(tryPatterns([{...bottom,maxStackLoadKg:59},top]).plan,null);
  assert.equal(tryPatterns([bottom,{...top,weight:null}]).plan,null);
  assert.equal(tryPatterns([bottom,top],false,159).plan,null);
  assert.equal(tryPatterns([bottom,top],false,160).plan.pallets.length,1);
});
test('distinct orientation restrictions and capacities remain separate groups',()=>{
  const b={...top,id:'C',allowRotation:true};
  const c={...top,id:'D',maxStackLoadKg:40};
  assert.equal(tryPatterns([top,b,c]).stats.groups,3);
  assert.equal(tryPatterns([bottom,{...top,quantity:1}]).plan,null);
});
test('pattern catalogue has a deterministic cutoff for small, highly combinable pieces',()=>{
  const rows=Array.from({length:12},(_,i)=>row('C'+i,25+i,24+i,20+i,6));
  const {stats,plan}=tryPatterns(rows);
  assert.equal(plan,null);
  assert.equal(stats.limited,true);
});

test('a smaller pattern plan loses to the balanced plan when mass metrics regress',()=>{
  const rows=example.map(r=>({...r,weight:100}));
  const opts={priority:'balance',goal:'recommended'};
  const prev=solveStudy(rows,config,{...opts,patterns:false});
  const actual=solveStudy(rows,config,opts);
  const stats=actual.diagnostics.next.patterns;
  assert.equal(stats.mass,'KNOWN');
  assert.ok(stats.proposed<prev.result.pallets.length);
  assert.equal(stats.balanceRejected,true);
  assert.equal(stats.accepted,false);
  assert.deepEqual(actual.result,prev.result);
  rows[0].weight=null;
  const mixed=solveStudy(rows,config,opts);
  assert.equal(mixed.diagnostics.next.patterns.mass,'PARTIAL');
  assert.equal(mixed.diagnostics.next.patterns.accepted,false);
});
