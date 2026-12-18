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
  const actual=solveStudy(rows,config,{...opts,reduction:false});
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
  assert.equal(mixed.diagnostics.next.reduction.attempts,0);
  assert.deepEqual(mixed.diagnostics.next.reduction.searches,[]);
});

test('automatic reduction drops two PMCs or preserves the V119 incumbent when the shape guard binds',()=>{
  for(const mirrored of [false,true]){
    const cfg={...config,mirrored};
    // Isolate the count pass. The later LNS can redistribute the same
    // cargo across the same decks without changing the slenderness cap.
    const opts={rebuildLns:false,priority:'balance',goal:'recommended'};
    const prev=solveStudy(example,cfg,{...opts,reduction:false});
    const actual=solveStudy(example,cfg,opts);
    assert.equal(prev.diagnostics.next.reduction.attempts,0);
    if(mirrored){
      // The mirrored incumbent has a much lower slenderness ceiling.
      assert.ok(prev.diagnostics.next.goals.recommended.peak<1);
      assert.equal(actual.diagnostics.next.reduction.accepted,0);
      assert.deepEqual(actual.result,prev.result);
    }else{
      assert.equal(prev.result.pallets.length,15);
      assert.equal(actual.diagnostics.next.reduction.accepted,1);
      assert.equal(actual.result.pallets.length,13);
    }
    assert.deepEqual(actual.result.placements.map(b=>b.id).sort(),prev.result.placements.map(b=>b.id).sort());
    assert.deepEqual(actual.result.unplaced,prev.result.unplaced);
    assert.equal(actual.diagnostics.next.goals.recommended.meanHeight,null);
    assert.equal(actual.evaluation.permitted,true);
    assert.deepEqual(mechanics(actual.result,{rows:example}).violations,[]);
    validateTrial({rows:example,config:cfg},actual.result);
    witnessFor({rows:example,config:cfg},actual.result);
  }
});

test('a regrouped subset can reduce the weighted plan after vetoing a less balanced global plan',()=>{
  const rows=example.map(r=>({...r,weight:100}));
  const opts={priority:'balance',goal:'recommended'};
  for(const mirrored of [false,true]){
    const cfg={...config,mirrored};
    const prev=solveStudy(rows,cfg,{...opts,reduction:false});
    const actual=solveStudy(rows,cfg,opts);
    const old=prev.diagnostics.next.goals.recommended,m=actual.diagnostics.next.goals.recommended;
    assert.ok(actual.diagnostics.next.reduction.balanceRejected>0);
    assert.equal(actual.diagnostics.next.reduction.accepted,1);
    assert.ok(m.pmcs<old.pmcs);
    assert.equal(m.placed,old.placed);
    assert.ok(m.bilateral>=old.bilateral);
    for(const field of ['meanHeight','meanOffset','worstOffset','peak','inversions']){
      assert.ok(Number.isFinite(m[field])&&m[field]<=old[field]+1e-6);
    }
    validateTrial({rows,config:cfg},actual.result);
    witnessFor({rows,config:cfg},actual.result);
    assert.deepEqual(mechanics(actual.result,{rows}).violations,[]);
  }
});

test('global optimization improves a weighted mirrored plan without degrading the V120 balance metrics',()=>{
  const rows=example.map(r=>({...r,weight:100}));
  const cfg={...config,mirrored:true};
  const opts={priority:'balance',goal:'recommended'};
  const prev=solveStudy(rows,cfg,{...opts,globalPallets:false});
  const next=solveStudy(rows,cfg,opts);
  const before=prev.diagnostics.next.goals.recommended,after=next.diagnostics.next.goals.recommended;
  assert.equal(before.pmcs,15);
  assert.equal(after.pmcs,14);
  assert.equal(next.diagnostics.next.globalPallets.saved,1);
  assert.ok(after.bilateral>=before.bilateral);
  for(const k of ['meanHeight','meanOffset','worstOffset','inversions','peak'])
    assert.ok(Number.isFinite(after[k])&&after[k]<=before[k]+1e-6);
  assert.equal(after.placed,40);
  assert.deepEqual(next.result.unplaced,prev.result.unplaced);
  assert.deepEqual(mechanics(next.result,{rows}).violations,[]);
  validateTrial({rows,config:cfg},next.result);
  witnessFor({rows,config:cfg},next.result);
});

test('void filling improves total deck height on an unchanged manifest with no fabricated mass',()=>{
  const rows=example.map((r,i)=>i===example.length-1?{...r,quantity:2}:r);
  const opts={priority:'balance',goal:'recommended'};
  const prev=solveStudy(rows,config,{...opts,voids:false});
  const next=solveStudy(rows,config,opts);
  const before=prev.diagnostics.next.goals.recommended,after=next.diagnostics.next.goals.recommended;
  assert.equal(next.diagnostics.next.voids.accepted,true);
  assert.ok(next.diagnostics.next.voids.heightSaved>0);
  assert.equal(after.placed,41);
  assert.equal(after.meanHeight,null);
  assert.equal(after.pmcs,before.pmcs);
  assert.ok(after.height<=before.height&&after.bilateral>=before.bilateral);
  assert.deepEqual(next.result.unplaced,prev.result.unplaced);
  validateTrial({rows,config},next.result);
  witnessFor({rows,config},next.result);
});

test('mirrored LNS reduces peak-height decks under the original shape ceiling',()=>{
  const cfg={...config,mirrored:true};
  const opts={priority:'balance',goal:'recommended'};
  const prev=solveStudy(example,cfg,{...opts,rebuildLns:false});
  const next=solveStudy(example,cfg,opts);
  const a=prev.diagnostics.next.goals.recommended,b=next.diagnostics.next.goals.recommended;
  assert.ok(next.diagnostics.next.rebuildLns.accepted>0);
  assert.equal(b.placed,40);
  assert.equal(b.pmcs,a.pmcs);
  assert.ok(b.peak<=a.peak&&b.height<=a.height&&b.bilateral>=a.bilateral);
  const tops=d=>d.result.pallets.map(p=>Math.max(...p.items.map(x=>x.z+x.h)));
  const count=d=>tops(d).filter(h=>h>=a.height).length;
  assert.ok(count(next)<count(prev));
  assert.ok(tops(next).reduce((x,y)=>x+y)<=tops(prev).reduce((x,y)=>x+y));
  assert.deepEqual(next.result.unplaced,prev.result.unplaced);
  assert.equal(b.meanHeight,null);
  assert.deepEqual(mechanics(next.result,{rows:example}).violations,[]);
  validateTrial({rows:example,config:cfg},next.result);
  witnessFor({rows:example,config:cfg},next.result);
});
