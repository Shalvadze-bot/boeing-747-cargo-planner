import { presets, makeCargo, makePlan, sbsGroups } from './presets.mjs';

function requireThat(condition,message) {
  if (!condition) throw new Error(message);
}
function close(actual,expected,epsilon=1e-6) {
  requireThat(Number.isFinite(actual) && Math.abs(actual-expected)<=epsilon,
    `Ölçülen ${actual}, beklenen ${expected}, sayısal tolerans ${epsilon}`);
}
function same(actual,expected) {
  requireThat(actual===expected,`Ölçülen ${String(actual)}, beklenen ${String(expected)}`);
}
function checkOf(record,checkId) {
  const item = record?.checks?.find(c => c.checkId===checkId);
  requireThat(item,`${checkId} sonucu eksik`);
  return item;
}
function localValue(report,id,checkId) {
  const p = report.placementReports.find(p => p.id===id || p.placementId===id || p.cargoId===id);
  requireThat(p,`${id} parça raporu eksik`);
  return checkOf(p,checkId).actualValue;
}
function snapshot(value) {
  return JSON.stringify(value,(_,v)=>typeof v==='number' && !Number.isFinite(v)?String(v):v);
}
function targetResult(report,status,margin) {
  same(report.targetReport.status,status);
  close(report.targetReport.signedMargin,margin,0.006);
  same(report.actualAircraftGeometryStatus,'UNKNOWN');
}
function invalidInputs(base,validatePlan) {
  for (const [key,value] of [['x',Infinity],['y',-Infinity],['z',NaN],['w',0],['h',-2],['l','100'],['x',null]]) {
    const edited=structuredClone(base);
    edited.placements[0].x=85;
    edited.placements[0][key]=value;
    same(checkOf(validatePlan(edited),'C01').status,'FAIL');
  }
}
const specialTests = {
  fourEdges(r) {
    const v=localValue(r,'A:1','C03');
    for (const key of ['leftMargin','rightMargin','frontMargin','rearMargin']) close(v[key],0);
  },
  right436(r) { targetResult(r,'PASS',436); },
  leftFailure(r) { targetResult(r,'FAIL',-864.38); },
  rotatedLeft(r,input,api) {
    targetResult(r,'PASS',436);
    const p=r.targetReport.placements[0];close(p.x,1503.4);close(p.y,2240);close(p.z,0);
    close(input.placements[0].x,85);close(input.placements[0].y,85);
    same(r.operationalStatus,'UNKNOWN');
    same(r.targetReport.rotationPermissionStatus,'UNKNOWN');
  },
  actualAircraftUnknown(r) {
    same(r.targetReport.status,'UNKNOWN');same(r.actualAircraftGeometryStatus,'UNKNOWN');
    same(snapshot(r.targetReport.rrCandidatesMm),snapshot([2150,2200]));
  },
  union90(r) { const v=localValue(r,'C:1','C05');close(v.coverage,0.9);close(v.supportArea,18000); },
  partial(r) { same(r.completeness,'PARTIAL');same(r.placedCount,1);same(r.unplacedCount,1); },
  empty(r) { same(r.completeness,'EMPTY');requireThat(r.simulationGeometryStatus!=='PASS','Boş plan geometri PASS'); },
  invalidNumbers(r,input,api) { invalidInputs(input,api.validatePlan); },
  interiorMinimum(r,input,api) {
    const example={type:'linear',points:[[0,140],[100,90],[200,160]]};
    close(api.minimumRoofSegment(example,10,185),90);
    close(api.minimumRoofSegment(example,10,80),100);
  },
  stepContact(r,input,api) {
    const example={type:'step',segments:[[0,100,200],[100,200,125]]};
    close(api.minimumRoofSegment(example,20,100),200);
    close(api.minimumRoofSegment(example,20,100.001),125);
    close(api.minimumRoofSegment(example,100,180),125);
  },
  allSbs(r,input,api) {
    for (const prefix of sbsGroups) for (const side of ['L','R']) {
      const sample=structuredClone(input);
      sample.target.positionId=prefix+side;
      const result=api.validatePlan(sample);
      targetResult(result,side==='L'?'FAIL':'PASS',side==='L'?-864.38:436);
    }
  },
  doubleRotation(r,input,api) {
    const p=input.placements[0],again=api.rotate180(api.rotate180(p));
    for (const key of ['x','y','z','w','l','h']) close(again[key],p[key]);
  },
  rotationUnknown(r,input,api) {
    same(r.targetReport.rotationPermissionStatus,'UNKNOWN');same(r.targetReport.disposition,'WAIT');
    same(api.acceptedResult(input,r),null);
    const edited=structuredClone(input);edited.target.rotation=90;
    same(api.validatePlan(edited).targetReport.status,'UNKNOWN');
  },
  hashMismatch(r) {same(r.profileStatus,'UNKNOWN');same(checkOf(r,'C07').status,'UNKNOWN');},
  stale(r,input,api) {
    same(api.isFresh(input,r),true);
    const dims=structuredClone(input); dims.rows[0].h+=1;
    same(api.isFresh(dims,r),false);same(api.acceptedResult(dims,r),null);
    const moved=structuredClone(input); moved.placements[0].x+=1;
    same(api.isFresh(moved,r),false);same(api.acceptedResult(moved,r),null);
    const held=structuredClone(input); held.held.push({id:'A:2',rowId:'A'});
    same(api.isFresh(held,r),false);
  },
  historical(r,input,api) {
    requireThat(r.simulationGeometryStatus!=='PASS','Tanımsız geçmiş profil ile PASS');
    const missing=structuredClone(input);delete missing.profileId;
    requireThat(api.validatePlan(missing).simulationGeometryStatus!=='PASS','Geçmiş profil eksikken PASS');
  },
  unitRoundTrip(r,input,api) {
    for (const mm of [0,0.8,85,231.76,2438.4,3175,-9.05]) {
      close(api.mmToCm(mm),mm/10);close(api.cmToMm(api.mmToCm(mm)),mm);
    }
  },
  datum(r,input,api) {
    same(api.physicalHeight(250),null);
    same(r.actualAircraftGeometryStatus,'UNKNOWN');
  },
  longTransfer(r) {same(r.targetReport.status,'UNKNOWN');same(r.operationalApproved,false);},
  inactiveBuffer(r) {same(r.verticalSafetyBuffer.active,false);same(r.verticalSafetyBuffer.proposedMm,30);close(checkOf(r,'C07').signedMargin,0.62);},
  operational(r,input,api) {
    const manual=structuredClone(input);manual.operationalApproved=true;manual.operationalStatus='PASS';
    const manualReport=api.validatePlan(manual);
    for (const result of [r,manualReport]) {
      same(result.operationalStatus,'UNKNOWN');same(result.operationalApproved,false);
      same(result.mechanicalStatus,'UNKNOWN');
    }
  }
};

export function evaluatePreset(fixture,api) {
  const input=structuredClone(fixture.input);
  const before=snapshot(input);
  const start=performance.now();
  try {
    const report=api.validatePlan(input);
    const checkIds=new Set(report.checks.map(check=>check.checkId));
    same(checkIds.size,10);
    for (let n=1;n<=10;n++) {
      const check=checkOf(report,'C'+String(n).padStart(2,'0'));
      for (const key of ['scope','reasonCode','message','affectedCargoIds','affectedPalletIds','actualValue','requiredValue','signedMargin','unit','sourceReference']) {
        requireThat(Object.hasOwn(check,key),check.checkId+' eksik alan: '+key);
      }
    }
    for (const expected of fixture.expected) {
      if (expected.assertion) {specialTests[expected.assertion](report,input,api);continue;}
      const actual=checkOf(report,expected.checkId);
      same(actual.status,expected.status);
      if ('margin' in expected) close(actual.signedMargin,expected.margin);
    }
    same(report.operationalApproved,false);
    same(report.operationalStatus,'UNKNOWN');
    same(snapshot(input),before);
    return {id:fixture.id,title:fixture.title,passed:true,durationMs:performance.now()-start};
  } catch(error) {
    return {id:fixture.id,title:fixture.title,passed:false,error:error.message,durationMs:performance.now()-start};
  }
}

export function runMandatoryTests(api) {return presets.map(f=>evaluatePreset(f,api));}

function generator(initial) {
  let seed=initial>>>0;
  return () => {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
}
// Four independent families and one deterministic seed; every case records its replay index.
export function runRandomizedTests(api,count=48,seed=0x503033) {
  const random=generator(seed);
  const results=[];
  const run=(family,index,fn) => {
    const start=performance.now();
    try { fn();results.push({family,index,seed,passed:true,durationMs:performance.now()-start}); }
    catch(error) {results.push({family,index,seed,passed:false,error:error.message,durationMs:performance.now()-start});}
  };
  for(let i=0;i<count;i++){
    const w=20+random()*150,l=30+random()*160,h=30+random()*140;
    const x=100+random()*500,y=120+random()*500,z=20+random()*180;
    const box=makeCargo('A',w,l,h,{x,y,z});
    run('rotation',i,()=>{
      const t=api.rotate180(box.placement);close(t.x,2438.4-x-w);close(t.y,3175-y-l);
      const twice=api.rotate180(t);
      for(const k of ['x','y','z','w','l','h']) close(twice[k],box.placement[k]);
    });
    const anchor=1300+random()*650;
    run('mirror',i,()=>{
      const sample=makeCargo('A',w,l,h,{x:anchor,y});
      const mirrored=makeCargo('A',w,l,h,{x:2438.4-anchor-w,y});
      const source=checkOf(api.validatePlan(makePlan([sample])),'C07');
      const other=checkOf(api.validatePlan(makePlan([mirrored],{pallets:[{id:'P1',mirrored:true}]})),'C07');
      requireThat(Number.isFinite(source.signedMargin),'Kaynak kontur marjı eksik');
      close(other.signedMargin,source.signedMargin);
    });
    const gap=[0,-0.001,0.001,10][i%4],axis=['x','y','z'][i%3];
    run('collision',i,()=>{
      const coords={x,y,z}; const span={x:w,y:l,z:h}[axis];coords[axis]+=span+gap;
      const other=makeCargo('B',w,l,h,coords), both=makePlan([box,other]);
      same(checkOf(api.validatePlan(both),'C04').status,gap<0?'FAIL':'PASS');
    });
    const distance=[0,-0.0001,0.0001,-1][i%4],edge=['left','right','front','rear'][Math.floor(i/4)%4];
    run('edge',i,()=>{
      const c={x:300,y:300};
      if(edge==='left')c.x=85+distance;
      if(edge==='right')c.x=2353.4-w-distance;
      if(edge==='front')c.y=85+distance;
      if(edge==='rear')c.y=3090-l-distance;
      const res=checkOf(api.validatePlan(makePlan([makeCargo('A',w,l,h,c)])),'C03');
      same(res.status,distance<0?'FAIL':'PASS');close(res.signedMargin,distance);
    });
  }
  return results;
}
