import test from 'node:test';
import assert from 'node:assert/strict';
import {evacuations,keepsBalance} from '../src/packing/next/pallet-reduction.mjs';
import {preparePacking,assemblePacking,PMC} from '../src/pmc-engine.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {preparePieces} from '../src/packing/p04/search.mjs';
import {balanceBasis} from '../src/packing/p04/stability.mjs';
import {placed} from '../src/packing/next/kernel.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';

test('each mass metric must be known and may veto a smaller plan independently',()=>{
  const previous={meanHeight:60,meanOffset:7,worstOffset:14};
  assert.ok(keepsBalance({...previous},previous));
  const better={meanHeight:55,meanOffset:5,worstOffset:13};
  assert.ok(keepsBalance(better,previous));
  for(const k of Object.keys(previous)){
    for(const value of [null,NaN,Infinity,undefined,previous[k]+0.01])
      assert.equal(keepsBalance({...better,[k]:value},previous),false);
    assert.equal(keepsBalance(better,{...previous,[k]:null}),false);
  }
});

function evacuate(width,limit){
  const config={mirrored:false,maxPallets:null,allowOverhang:false};
  const rows=[width,165,165].map((width,i)=>({id:'R'+i,name:'Test '+i,width,
    length:i?265:60,height:55,weight:30,quantity:1,orientationMode:'upright',
    allowRotation:false,stackable:false,color:'#bbccdd'}));
  const {items,result:template}=preparePacking(rows,config);
  const pieces=preparePieces(items);
  const placements=pieces.map((p,index)=>placed({supportIds:[],point:{...p.faces[0],
    x:PMC.margin,y:PMC.margin+index*PMC.length,z:0}},{index},p));
  const result=assemblePacking(template,items.length,{placements,allocated:3,unplaced:[]});
  const basis=balanceBasis(config);
  basis.input.maxGross=limit;
  const kernel={config,basis,opts:{stack:true,vcs:true,grid:false},
    byIdMap:new Map(pieces.map(p=>[p.item.instanceId,p]))};
  const before=structuredClone(result);
  const raw=evacuations({result,metrics:{pmcs:3}},kernel,{attempts:0}).next().value;
  assert.deepEqual(result,before);
  if(!raw)return;
  const reduced=stampPlannerResult(assemblePacking(template,items.length,raw),rows,config);
  validateTrial({rows,config},reduced);
  witnessFor({rows,config},reduced);
  return reduced;
}

test('an early sparse deck can be emptied and later decks get consistent local coordinates',()=>{
  const result=evacuate(45,60);
  assert.equal(result.pallets.length,2);
  assert.equal(result.placements.length,3);
  assert.deepEqual(result.unplaced,[]);
  for(const b of result.placements){
    assert.deepEqual(b.touchedPallets,[b.palletIndex]);
    if(b.id!=='R0:1')assert.equal(b.y-b.palletIndex*PMC.length,PMC.margin);
  }
});
test('gross and orientation limits prevent evacuation without dropping freight',()=>{
  assert.equal(evacuate(45,59),undefined);
  assert.equal(evacuate(90,60),undefined);
});
