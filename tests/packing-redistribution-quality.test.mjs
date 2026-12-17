import test from 'node:test';
import assert from 'node:assert/strict';
import {solveStudy} from '../src/packing/next/solve.mjs';
import {redistributionQuality} from '../src/packing/next/redistribution-quality.mjs';
import {floorQuality} from '../src/packing/next/floor-quality.mjs';
import {mechanics} from '../src/packing/next/mechanics.mjs';
import {generate} from './hub-fixtures/probe.mjs';
import {example} from './hub-fixtures/scenario.mjs';

const compare=(rows,config)=>{
  const a=solveStudy(rows,config,{redistribution:false}),b=solveStudy(rows,config);
  assert.equal(b.evaluation.permitted,true);
  assert.equal(b.evaluation.validationReport.operationalApproved,false);
  assert.deepEqual(mechanics(b.result).violations,[]);
  assert.equal(a.result.placements.length,b.result.placements.length);
  assert.equal(a.result.pallets.length,b.result.pallets.length);
  assert.deepEqual(a.result.placements.map(p=>p.id).sort(),b.result.placements.map(p=>p.id).sort());
  assert.ok(floorQuality(b.result).floorCoveragePct>=floorQuality(a.result).floorCoveragePct-1e-6);
  return [a,b,redistributionQuality(a.result),redistributionQuality(b.result)];
};

test('V67 puts a broad raised part on the ground and removes a layer at equal pieces and PMC count',()=>{
  const {rows,config}=generate(13);
  const [,b,aQ,bQ]=compare(rows,config);
  assert.equal(aQ.wideRaised,1);assert.equal(bQ.wideRaised,0);
  assert.equal(aQ.maxLayer,2);assert.equal(bQ.maxLayer,1);
  assert.equal(b.diagnostics.next.redistributionCandidates.length,6);
  assert.ok(b.diagnostics.next.redistributionCandidates.every(x=>x.work<=12000));
});

test('mixed blue/orange/purple synthetic case moves both wide boxes to the base and lowers peak',()=>{
  const rows=example();
  Object.assign(rows[0],{width:60,length:90,height:50,quantity:5,weight:58,orientationMode:'upright'});
  Object.assign(rows[1],{width:30,length:50,height:50,quantity:10,weight:11,orientationMode:'upright'});
  Object.assign(rows[2],{width:70,length:100,height:170,quantity:2,weight:33});
  const [a,b,aQ,bQ]=compare(rows,{maxPallets:1});
  assert.ok(a.result.placements.some(p=>p.rowId==='c'&&p.z>0));
  assert.equal(b.result.placements.filter(p=>p.rowId==='c'&&p.z===0).length,2);
  assert.ok(bQ.wideRaised<aQ.wideRaised);
  assert.ok(b.diagnostics.next.goals.recommended.height<a.diagnostics.next.goals.recommended.height);
});

test('mixed boxes redistribute upper layers without increasing height or changing support permissions',()=>{
  const rows=[{"id":"a","name":"Mavi kutu","length":70,"width":70,"height":40,"quantity":9,"weight":31,"color":"#4bb5f7","allowRotation":true,"orientationMode":"upright","stackable":true},{"id":"b","name":"Turuncu kutu","length":80,"width":30,"height":50,"quantity":14,"weight":11,"color":"#fb9a57","allowRotation":true,"orientationMode":"upright","stackable":true},{"id":"c","name":"Mor kutu","length":80,"width":70,"height":150,"quantity":2,"weight":49,"color":"#a98bf5","allowRotation":true,"orientationMode":"all","stackable":true}];
  const [a,b,aQ,bQ]=compare(rows,{maxPallets:1});
  assert.equal(aQ.maxLayer,3);assert.equal(bQ.maxLayer,2);
  assert.ok(b.diagnostics.next.goals.recommended.height<=a.diagnostics.next.goals.recommended.height);
});

test('explicit user search budgets remain ceilings and V67 never changes locked poses',()=>{
  const {rows,config}=generate(13);
  for(const work of [0,3000,25000]){
    const x=solveStudy(rows,config,{work});
    assert.ok(x.diagnostics.next.counters.work<=work);
    assert.equal(x.evaluation.permitted,true);
  }
  const base=solveStudy(rows,config,{redistribution:false}).result;
  const first=base.placements[0];
  const locked=solveStudy(rows,config,{incumbent:base,lockedIds:[first.id]});
  assert.deepEqual(locked.result.placements.find(p=>p.id===first.id),first);
  assert.deepEqual(locked.diagnostics.next.redistributionCandidates,[]);
});
