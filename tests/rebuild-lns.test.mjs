import test from 'node:test';
import assert from 'node:assert/strict';
import {rebuildGroups,sparseRepairs,improves} from '../src/packing/next/rebuild-lns.mjs';
import {globalLayouts} from '../src/packing/next/global-pallets.mjs';
import {preparePacking,assemblePacking,PMC} from '../src/pmc-engine.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {preparePieces} from '../src/packing/p04/search.mjs';
import {balanceBasis,measureLayout} from '../src/packing/p04/stability.mjs';
import {placed} from '../src/packing/next/kernel.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';
import {solveStudy} from '../src/packing/next/solve.mjs';

function fixture(mirrored=false){
  const config={mirrored,maxPallets:null,allowOverhang:false};
  const rows=[80,80,210].map((width,i)=>({id:'R'+i,name:'Test '+i,width,
    length:280,height:i===2?75:165,weight:null,quantity:1,orientationMode:'upright',
    allowRotation:false,stackable:false,color:'#bbccdd'}));
  const {items,result:template}=preparePacking(rows,config);
  const pieces=preparePieces(items);
  const placements=pieces.map((p,index)=>placed({supportIds:[],point:{...p.faces[0],
    x:mirrored?PMC.width-PMC.margin-p.faces[0].w:PMC.margin,
    y:PMC.margin+index*PMC.length,z:0}},{index},p));
  const result=assemblePacking(template,items.length,{placements,allocated:3,unplaced:[]});
  const basis=balanceBasis(config),metrics={...measureLayout(result,basis),top:165};
  return {basis,rows,config,template,pieces,result,metrics};
}

test('partial rebuild closes one gap and preserves the untouched deck in local coordinates',()=>{
  for(const mirrored of [false,true]){
    const {result,metrics,basis,pieces,template,rows,config}=fixture(mirrored);
    const before=structuredClone(result),cache={},stats={probes:0,groups:0};
    const current={result,metrics};
    Array.from(globalLayouts(pieces,current,basis,{},true,cache));
    const raw=rebuildGroups(current,cache,basis,stats).next().value;
    assert.deepEqual(result,before);
    assert.ok(stats.probes>0&&stats.probes<=210000);
    assert.equal(raw.allocated,2);
    const plan=stampPlannerResult(assemblePacking(template,3,raw),rows,config);
    validateTrial({rows,config},plan);
    witnessFor({rows,config},plan);
    const untouched=plan.placements.find(b=>b.id==='R2:1');
    assert.equal(untouched.x,before.placements[2].x);
    assert.equal(untouched.y,before.placements[2].y-PMC.length);
    assert.deepEqual(untouched.touchedPallets,[1]);
  }
});

test('sparse geometric repair is bounded and requires all removed pieces to fit',()=>{
  const {result,metrics,basis,pieces,config}=fixture();
  const stats={},kernel={config,basis,opts:{stack:true,vcs:true,grid:false},
    byIdMap:new Map(pieces.map(p=>[p.item.instanceId,p]))};
  const raw=sparseRepairs({result,metrics},kernel,stats).next().value;
  assert.equal(raw.allocated,2);
  assert.equal(raw.placements.length,3);
  assert.ok(stats.work<=10000);
  basis.input.maxGross=50;
  assert.equal(sparseRepairs({result,metrics},kernel,stats).next().value,undefined);
});

test('no gain, a higher peak or extra elevated pieces cannot replace a same-count plan',()=>{
  const plan=(h,z=0)=>({placements:[{h,z}],pallets:[{items:[{h,z}]}]});
  const m={pmcs:1,top:90,bilateral:0,meanOffset:null,meanHeight:null};
  assert.equal(improves(plan(90),m,plan(90),m),false);
  assert.equal(improves(plan(95),{...m,top:95},plan(90),m),false);
  assert.equal(improves(plan(65,10),{...m,top:75},plan(90),m),false);
  assert.ok(improves(plan(80),{...m,top:80},plan(90),m));
});

test('partial masses, explicit work limits and disabled search skip post-repair',()=>{
  const {rows,config}=fixture();
  for(const opts of [{rebuildLns:false},{work:9000},{iterations:0},{lns:false},{}]){
    const input=Object.keys(opts).length?rows:rows.map((r,i)=>i?r:{...r,weight:100});
    const {rebuildLns}=solveStudy(input,config,opts).diagnostics.next;
    assert.equal(rebuildLns.probes,0);
    assert.equal(rebuildLns.work,undefined);
  }
});
