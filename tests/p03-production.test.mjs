// Run from the Site checkout at tests/p03-production-tests.test.mjs.
// P03_SITE_SOURCE may point to its src/ directory for an external read-only run.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const base = process.env.P03_SITE_SOURCE
  ? pathToFileURL(resolve(process.env.P03_SITE_SOURCE) + '/')
  : new URL('../src/',import.meta.url);
const {runPacking}=await import(new URL('pmc-engine.mjs',base));
const {runLongCargo}=await import(new URL('pmc-long-cargo.mjs',base));
const {stampPlannerResult,validatePlannerResult}=await import(new URL('p03/planner-validation.mjs',base));

const config={maxPallets:2,mirrored:false,allowOverhang:false};
const row=overrides=>({id:'A',width:85,length:85,height:200,quantity:1,stackable:false,
  allowRotation:false,orientationMode:'upright',...overrides});
const check=(report,checkId)=>report.checks.find(c=>c.checkId===checkId);
const fresh=rows=>stampPlannerResult(runPacking(rows,config));
const close=(actual,expected,eps=1e-6)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<eps,
  `measured ${actual}; expected ${expected} within ${eps} mm`);

test('standard Site engine writes a fresh profile copy and validates two physical pallets in local millimetres',()=>{
  const rows=[row({quantity:2,width:150,length:200,height:100})];
  const raw=runPacking(rows,config),before=structuredClone(raw);
  const stamped=stampPlannerResult(raw);
  assert.notEqual(stamped,raw);
  assert.deepEqual(raw,before);
  assert.equal(stamped.geometryProfile.id,'a330f-curved-v36');
  assert.ok(stamped.geometryProfile.hash);
  const viewRows=rows.map(r=>({...r,width:String(r.width),length:String(r.length),height:String(r.height),quantity:String(r.quantity)}));
  const {input,report}=validatePlannerResult(stamped,viewRows);
  assert.equal(report.requestedCount,2);assert.equal(report.placedCount,2);
  assert.equal(input.pallets.length,2);
  assert.equal(new Set(input.placements.map(p=>p.palletId)).size,2);
  assert.ok(input.placements.every(p=>Math.abs(p.y-85)<1e-6));
  assert.equal(report.profileHash,stamped.geometryProfile.hash);
  assert.equal(report.simulationGeometryStatus,'PASS');assert.equal(report.operationalApproved,false);
});

test('a yaw performed with omitted original permission stays UNKNOWN despite engine defaults',()=>{
  const item=row({width:250,length:40,height:80});delete item.allowRotation;
  const rows=[item],stamped=fresh(rows);
  assert.equal(stamped.placements.length,1);assert.equal(stamped.placements[0].rotated,true);
  const {input,report}=validatePlannerResult(stamped,rows);
  assert.notEqual(input.rows[0].allowRotation,true);
  assert.equal(check(report,'C02').status,'UNKNOWN');assert.equal(report.operationalStatus,'UNKNOWN');
});

test('a physically changed width fails the independent manifest check even if producer marks it valid',()=>{
  const rows=[row({})],modified=structuredClone(fresh(rows));
  modified.placements[0].w+=1;
  modified.pallets=modified.pallets.map(deck=>({...deck,items:deck.items.map(p=>({...p,w:modified.placements[0].w}))}));
  modified.operationalApproved=true;
  const {report}=validatePlannerResult(modified,rows);
  assert.equal(check(report,'C01').status,'FAIL');assert.equal(report.operationalApproved,false);
});

test('unversioned and incompatible history cannot acquire a valid profile during restore',()=>{
  const rows=[row({})],historical=runPacking(rows,config);
  const original=structuredClone(historical);
  const incompatible=structuredClone(stampPlannerResult(historical));
  incompatible.geometryProfile={...incompatible.geometryProfile,hash:'stale-content'};
  for(const archived of [historical,incompatible]){
    const response=validatePlannerResult(archived,rows);
    assert.ok(response.report==null || response.report.simulationGeometryStatus!=='PASS');
    assert.ok(response.reason || response.report?.profileStatus==='UNKNOWN');
  }
  assert.deepEqual(historical,original);
});

test('actual experimental Long Cargo result remains explicitly outside aircraft transfer',()=>{
  const rows=[row({width:40,length:350,height:25})],result=runLongCargo(rows,config);
  assert.equal(result.placements.length,1);
  const {input,report}=validatePlannerResult(stampPlannerResult(result),rows,{palletId:'P1',positionId:'ABR',rotation:0});
  assert.equal(input.mode,'long');assert.equal(report.targetReport.status,'UNKNOWN');
  assert.equal(report.actualAircraftGeometryStatus,'UNKNOWN');assert.equal(report.operationalApproved,false);
});

test('ORIENT-01 recomputes right / wrong left / hypothetically rotated left from the same sealed 85 cm carton',()=>{
  const rows=[row({})],stamped=fresh(rows);
  const before=structuredClone(stamped.placements);
  for(const [positionId,rotation,permission,status,clearance] of [
    ['ABR',0,'unknown','PASS',436],['ABL',0,'unknown','FAIL',-864.38],['ABL',180,'hypothetical','PASS',436],
  ]){
    const {report}=validatePlannerResult(stamped,rows,{palletId:'P1',positionId,rotation,rotationPermission:permission});
    assert.equal(report.targetReport.status,status);close(report.targetReport.signedMargin,clearance,0.006);
    assert.equal(report.actualAircraftGeometryStatus,'UNKNOWN');assert.equal(report.operationalApproved,false);
    if(rotation===180)assert.equal(report.targetReport.rotationPermissionStatus,'UNKNOWN');
  }
  assert.deepEqual(stamped.placements,before);
});
