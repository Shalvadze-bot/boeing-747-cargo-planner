import assert from 'node:assert/strict';
import test from 'node:test';
import { destroyOperators } from '../src/packing/lns.mjs';
import { runPackingV2 } from '../src/packing/optimizer-v2.mjs';
import { runPacking } from '../src/pmc-engine.mjs';
import { validateGeometryPlan, researchCandidateEligible } from '../src/geometry/validate-plan.mjs';
import { TC_MCZ_RECORDED,profileRef } from '../src/profiles/aircraft-profiles.mjs';

const config={geometryProfile:profileRef(TC_MCZ_RECORDED),maxPallets:3};
const rows=[
  {id:'large',width:125,length:155,height:60,quantity:3,allowRotation:true,orientationMode:'upright'},
  {id:'strip',width:29,length:210,height:65,quantity:4,allowRotation:true,orientationMode:'upright'},
  {id:'small',width:63,length:79,height:50,quantity:6,allowRotation:true,orientationMode:'upright'},
  {id:'held',width:20,length:20,height:20,quantity:1,orientationMode:null},
];
const run=options=>runPackingV2(rows,config,options);

test('destroy operators preserve protected pieces and target a real physical pallet',()=>{
  const piece=(id,index,area)=>({index,box:{id,x:0,y:0,w:10,l:area/10},item:{area,w:10,l:area/10,h:10,orientations:[{}]}});
  const locked=piece('locked',0,100), loose=piece('loose',0,110), tail=piece('tail',2,300);
  const groups=[{index:0,entries:[locked,loose],free:[{x0:10,y0:0,x1:90,y1:90}]},{index:2,entries:[tail],free:[]}];
  const movable=p=>p!==locked;
  const context={groups,movable,incumbent:{placements:[locked,loose,tail]},nextRandom:()=>0};
  assert.deepEqual(destroyOperators['low-utilization'](context).removed,[loose]);
  assert.deepEqual(destroyOperators['fragmented-region'](context).removed,[loose]);
  assert.ok(destroyOperators['related-packages'](context).removed.every(movable));
  assert.deepEqual(destroyOperators['empty-final'](context),{removed:[tail],closedIndex:2});
  assert.deepEqual(destroyOperators['empty-final']({...context,movable:p=>p!==tail}),{removed:[]});
});

test('LNS validates the supplied incumbent, preserves locked coordinates, and never loses placed count',()=>{
  const incumbent=run();
  const protectedIds=[incumbent.placements[0].id];
  const options={lns:true,initialPlan:incumbent,protectedIds,seed:0xfe12,lnsIterations:15};
  const a=run(options), b=run(options);
  assert.deepEqual(a.placements,b.placements);
  assert.deepEqual(a.optimization.lns,b.optimization.lns);
  assert.ok(a.optimization.lns.repaired>0);
  assert.equal(a.optimization.lns.attempted,15);
  assert.ok(a.summary.placedCount>=incumbent.summary.placedCount);
  if(a.summary.placedCount===incumbent.summary.placedCount) {
    assert.ok(a.summary.physicalPmcCount<=incumbent.summary.physicalPmcCount);
  }
  const protectedPlacement=a.placements.find(box=>protectedIds.includes(box.id));
  assert.deepEqual(protectedPlacement,{...incumbent.placements[0],protected:true});
  assert.equal(a.summary.heldCount,1);
  assert.ok(researchCandidateEligible(validateGeometryPlan({rows,config:a.config,result:a,fresh:true})));
  assert.equal(run({lns:true,initialPlan:runPacking(rows,config)}).optimization.termination,'INVALID_INCUMBENT');
});

test('a cancelled or timed-out repair keeps the validated incumbent',()=>{
  const incumbent=run();
  const options={lns:true,initialPlan:incumbent,timeBudgetMs:0};
  const timed=run(options);
  assert.equal(timed.optimization.termination,'TIME_LIMIT');
  assert.deepEqual(timed.placements,incumbent.placements);
  const stopped=run({...options,timeBudgetMs:Infinity,signal:AbortSignal.abort()});
  assert.equal(stopped.optimization.termination,'CANCELLED');
  assert.deepEqual(stopped.placements,incumbent.placements);
  assert.ok(run({lns:true,candidateBudget:400}).optimization.searchWork<=400);
});
