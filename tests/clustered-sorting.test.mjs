import assert from 'node:assert/strict';
import test from 'node:test';
import {clusteredOrdering, DEFAULT_CLUSTER_THRESHOLDS} from '../src/packing/clustered-sorting.mjs';
import {runPackingV2} from '../src/packing/optimizer-v2.mjs';

const load=(id,w,h=51,yaw=false)=>({id,w,l:400,h,area:w*400,yaw});
const key=piece=>String(piece.yaw);
const ids=pieces=>pieces.map(piece=>piece.id);

test('ordering is deterministic and groups repeated sizes without changing physical identities or permissions',()=>{
  const a=load('a',100), c=load('c',100), b=load('b',100,51,true);
  assert.deepEqual(clusteredOrdering([b,c,a],key),[a,c,b]);
  assert.deepEqual(clusteredOrdering([a,b,c],key),[a,c,b]);
});

test('relative tolerances are configurable and never chain across incompatible endpoints',()=>{
  const a=load('a',108), b=load('b',104), c=load('c',99);
  const other=load('x',105,70);
  const tight={...DEFAULT_CLUSTER_THRESHOLDS, dimensions:.05};
  const loose={...DEFAULT_CLUSTER_THRESHOLDS, dimensions:.09};
  assert.deepEqual(ids(clusteredOrdering([b,c,other,a],key,tight)),['a','b','x','c']);
  assert.deepEqual(ids(clusteredOrdering([b,c,other,a],key,loose)),['a','b','c','x']);
});

test('clustered ordering adds starts and retains V2 single-layer validation',()=>{
  const rows=['a','b','c'].map((id,i)=>({id,width:50+i,length:112,height:100,quantity:2,orientationMode:'upright'}));
  const plain=runPackingV2(rows);
  const clustered=runPackingV2(rows,{}, {clustering:true});
  assert.equal(plain.optimization.startsEvaluated,10);
  assert.equal(clustered.optimization.startsEvaluated,12);
  assert.equal(clustered.summary.placedCount,plain.summary.placedCount);
  assert.equal(clustered.geometryReview.checks.physicalPmc.status,'PASS');
  assert.equal(runPackingV2(rows,{}, {clustering:true,clusterThresholds:{area:-1}}).optimization.termination,'INVALID_INPUT');
});
