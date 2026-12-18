import test from 'node:test';
import assert from 'node:assert/strict';
import {preparePacking,assemblePacking} from '../src/pmc-engine.mjs';
import {preparePieces} from '../src/packing/p04/search.mjs';
import {balanceBasis} from '../src/packing/p04/stability.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {validateTrial,witnessFor} from './hub-fixtures/benchmark.mjs';
import {globalLayouts} from '../src/packing/next/global-pallets.mjs';
import {betterFill} from '../src/packing/next/voids.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';

function tryStrip({mirrored=false,stack=true,limit=null,fill=true,width=100}={}){
  const config={mirrored,maxPallets:null,allowOverhang:false};
  const rows=[[110,140,60,4],[width,280,50,2]].map(([width,length,height,quantity],i)=>({
    id:'S'+i,name:'Item '+i,width,length,height,quantity,weight:null,stackable:i===0||stack,
    allowRotation:false,orientationMode:'upright',color:'#aabbcc',maxStackLoadKg:i?limit:null}));
  const {items,result}=preparePacking(rows,config);
  const stats={},metrics={pmcs:2,peak:1,top:120,bilateral:0,inversions:0,meanHeight:null};
  const plans=globalLayouts(preparePieces(items),{result,metrics},balanceBasis(config),stats,fill);
  for(const raw of plans){
    if(raw.allocated!==1)continue;
    const plan=stampPlannerResult(assemblePacking(result,items.length,raw),rows,config);
    validateTrial({rows,config},plan);
    witnessFor({rows,config},plan);
    assert.deepEqual(mechanics(plan,{rows}).violations,[]);
    return plan;
  }
}
test('the remaining long strip can accept two stacked items on either contour',()=>{
  assert.equal(tryStrip({fill:false}),undefined);
  for(const mirrored of [false,true]){
    const plan=tryStrip({mirrored});
    assert.equal(plan.placements.length,6);
    assert.equal(plan.placements.filter(b=>b.z===0).length,3);
    assert.equal(plan.placements.filter(b=>b.z>0&&b.supportIds.length===1).length,3);
    assert.ok(plan.placements.every(b=>!b.rotated&&b.weight===null));
  }
});
test('a cavity does not authorize rotation, overlap, a forbidden stack or unknown load on a rated base',()=>{
  for(const opts of [{stack:false},{limit:100},{width:120}])assert.equal(tryStrip(opts),undefined);
});
test('equal-count fallback rejects no improvement and refuses additional raised boxes',()=>{
  const deck=(z,h)=>({placements:[{z,h}],pallets:[{items:[{z,h}]}]});
  assert.ok(betterFill(deck(0,60),deck(0,70)));
  assert.ok(!betterFill(deck(0,60),deck(0,60)));
  assert.ok(!betterFill(deck(10,40),deck(0,60)));
});
