import assert from 'node:assert/strict';
import test from 'node:test';
import { LEGACY_ZX11, TC_MCZ_RECORDED, TC_MCZ_CONDITIONAL, profileRef, resolveProfile, positionGeometry } from '../src/profiles/aircraft-profiles.mjs';
import { FRAMES, cmToMm, mmToCm, legacyBoxToMm, transformPoint } from '../src/geometry/coordinates.mjs';
import { boxRelation, containsFootprint, footprintMargins, minimumRoofHeight, geometricSupport } from '../src/geometry/pmc-geometry.mjs';

const box = {x:85,y:85,z:0,w:1000,l:1000,h:1000};
const roof = TC_MCZ_CONDITIONAL.contours.SBS.roof;
test('versioned immutable profiles preserve sources, conflicts and unknowns', () => {
  assert.equal(resolveProfile(),LEGACY_ZX11);
  for (const profile of [LEGACY_ZX11, TC_MCZ_RECORDED, TC_MCZ_CONDITIONAL]) {
    assert.equal(resolveProfile(profileRef(profile)),profile);
    assert.ok(profile.sources.length>=2);
    assert.ok(Object.isFrozen(profile.deck.nominalMm.value));
    assert.equal(resolveProfile({...profileRef(profile), revision:2}),null);
  }
  assert.equal(resolveProfile(null),null);
  assert.equal(TC_MCZ_RECORDED.contours.SBS.roof,null);
  assert.deepEqual(TC_MCZ_RECORDED.contours.RR.upperHeightMm,
    {value:null,candidates:[2150,2200],evidence:'CONFLICT'});
  assert.equal(TC_MCZ_RECORDED.frame.cargoSupportOffsetMm.value,null);
  assert.equal(TC_MCZ_RECORDED.unresolved.physicalToleranceMm.value,null);
  assert.equal(TC_MCZ_CONDITIONAL.contours.SBS.evidence,'ASSUMED');
  assert.equal(TC_MCZ_CONDITIONAL.contours.SBS.smallerIntermediateSteps.value,null);
  assert.equal(TC_MCZ_CONDITIONAL.sourceProfile.id,TC_MCZ_RECORDED.id);
});
test('22 positions preserve each gross source value and transverse direction', () => {
  const expected = {AB:2000,BC:2358,CE:2400,EF:3825,FH:4321,HJ:4321,JK:4321,KM:2964,MP:2756};
  const pairs = Object.entries(expected).flatMap(([row,kg])=>[[row+'L',kg],[row+'R',kg]]);
  assert.deepEqual(TC_MCZ_RECORDED.positions.map(p=>[p.id,p.grossLimitKg.value]),
    [...pairs,['PP',4048],['RR',4048],['SS',3389],['TT',2809]]);
  assert.ok(TC_MCZ_RECORDED.positions.every(p=>p.stationMm.value===null));
  assert.ok(TC_MCZ_RECORDED.positions.slice(18).every(p=>p.transversePmcEdge==='LONG_125_IN'));
});
test('85 mm boundaries are inclusive at every height', () => {
  const exact = {...box,w:2268.4,l:3005,z:500};
  assert.deepEqual(footprintMargins(exact,TC_MCZ_RECORDED.deck),{left:0,right:0,front:0,rear:0});
  for (const [key,delta] of [['x',-.1],['y',-.1],['w',.1],['l',1]]) {
    assert.equal(containsFootprint({...exact,[key]:exact[key]+delta},TC_MCZ_RECORDED.deck),false);
  }
});
test('explicit transformations, mirrored SBS, and no second mirroring', () => {
  assert.equal(cmToMm(8.5),85);
  assert.equal(mmToCm(2438.4),243.84);
  assert.equal(legacyBoxToMm({...box,y:326},1,317.5).y,85);
  assert.equal(transformPoint(box,FRAMES.CARGO_SUPPORT,FRAMES.PMC_BOTTOM),null);
  assert.deepEqual(transformPoint({x:0,y:0,z:10},FRAMES.USABLE_FOOTPRINT,FRAMES.CARGO_SUPPORT,{edgeMm:85}),{x:85,y:85,z:10});
  assert.equal(transformPoint(box,FRAMES.VISUALIZATION,FRAMES.AIRCRAFT_POSITION),null);
  assert.deepEqual(transformPoint({x:0,y:0,z:0},FRAMES.USABLE_FOOTPRINT,FRAMES.PMC_BOTTOM,
    {edgeMm:85,cargoSupportOffsetMm:50}),{x:85,y:85,z:50});
  assert.equal(positionGeometry(TC_MCZ_CONDITIONAL,'ABL',true).mirrored,true);
  assert.equal(positionGeometry(TC_MCZ_CONDITIONAL,'ABR',true).mirrored,false);
  assert.equal(minimumRoofHeight(roof,{...box,x:1860,w:400},2438.4,true),2438);
  assert.equal(minimumRoofHeight(roof,{...box,x:1860,w:400},2438.4,false),1050);
});
test('an interval evaluates crossed steps and interior linear joints', () => {
  assert.equal(minimumRoofHeight(roof,{...box,w:953.4},2438.4),2438);
  assert.equal(minimumRoofHeight(roof,{...box,w:953.5},2438.4),2300);
  assert.equal(minimumRoofHeight(roof,{...box,w:2100},2438.4),1450);
  assert.equal(minimumRoofHeight(roof,{...box,y:-1},2438.4),null);
  assert.equal(minimumRoofHeight({type:'linear',points:[[0,2000],[500,500],[1000,2000]]},
    {...box,x:0,w:1000},1000),500);
});
test('boundaries permit face contact and support unions use area once', () => {
  assert.equal(boxRelation(box,{...box,x:1085}),'CONTACT');
  assert.equal(boxRelation(box,{...box,x:1084.9}),'OVERLAP');
  const bottom = {...box,w:500,id:'first'};
  const top = {...box,z:1000};
  assert.equal(geometricSupport(top,[bottom,{...bottom,id:'second',x:585}]).fullySupported,true);
  assert.equal(geometricSupport(top,[bottom,{...bottom,id:'second',x:500}]).coveredArea,915000);
});

import {inspectResearchBox} from '../src/geometry/tc-mcz-research.mjs';
import {PMC,runPacking} from '../src/pmc-engine.mjs';
import {ACTIVE_PMC_PROFILE,contourHeight,contourOutline} from '../src/pmc-right-contour.mjs';
import {PMC_DECK_MM} from '../src/profiles/pmc-deck.mjs';

test('default geometry is the v36 curve, never TC-MCZ or the historical trapezoid',()=>{
  assert.equal(ACTIVE_PMC_PROFILE.id,'a330f-curved-v36');
  assert.equal(ACTIVE_PMC_PROFILE.deckMm,PMC_DECK_MM);
  assert.equal(ACTIVE_PMC_PROFILE.heightCm,contourHeight);
  assert.equal(ACTIVE_PMC_PROFILE.outlineCm,contourOutline);
  assert.equal(PMC.shoulderX,107.92);
  assert.equal(PMC.maxHeight,243.6);
  assert.equal(PMC.usableWidth,226.84);
});
test('the standard mode still stacks a supported load on the same PMC',()=>{
  const result=runPacking([{id:'stack',length:270,width:210,height:50,quantity:2,stackable:true,allowRotation:false}],{maxPallets:1});
  assert.equal(result.placements.length,2);
  assert.deepEqual(result.placements.map(p=>p.z).sort((a,b)=>a-b),[0,50]);
});
test('TC-MCZ keeps unknown real contours, forbids edge intrusion, and limits conditional calculations to SBS',()=>{
  const row={...box,x:85,w:953.5,h:2350};
  assert.deepEqual(inspectResearchBox(row,'ABR'),{footprint:'PASS',simulatedRoof:'UNKNOWN',roofMm:null,actualContour:'UNKNOWN',operationalApproved:false});
  assert.equal(inspectResearchBox(row,'ABR',true).simulatedRoof,'FAIL');
  assert.equal(inspectResearchBox({...row,x:84.9,z:500},'ABR',true).footprint,'FAIL');
  assert.equal(inspectResearchBox(row,'RR',true).roofMm,null);
  assert.equal(inspectResearchBox(row,'missing',true),null);
  assert.equal(inspectResearchBox({...row,w:0},'ABR',true),null);
});
