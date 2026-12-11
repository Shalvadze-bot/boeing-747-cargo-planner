import {writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {runPacking} from '../src/pmc-engine.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {makePmcSnapshot} from '../src/plan-history.mjs';
import {compactJson,expandJson} from '../src/persistence/compact-json.mjs';
import {storeCloudRecord,openCloudRecord} from '../src/persistence/cloud-record.mjs';
const bytes=v=>Buffer.byteLength(JSON.stringify(v));
export function benchmarkFixture(n,dense=false){
 const rows=[{id:'bench',name:'Sentetik ölçüm yükü',width:dense?100:200,length:dense?100:290,height:60,quantity:n*(dense?6:1),weight:100,stackable:false,allowRotation:false}];
 const config={maxPallets:30};
 const result=stampPlannerResult(runPacking(rows,config),rows,config);
 assert.equal(result.pallets.length,n);assert.equal(result.placements.length,rows[0].quantity);
 const snapshot=makePmcSnapshot(result,rows,config);snapshot.at='2026-12-11T00:03:00Z';
 const history={version:1,aircraft:[],pmc:Array.from({length:3},(_,i)=>({...structuredClone(snapshot),at:`2026-12-11T00:0${i}:00Z`})),currentPmc:snapshot};
 return {version:1,aircraft:null,pmc:{version:1,rows,config},recovery:[],optimizationHistory:history};
}
export function measurements(){return [1,10,30].flatMap(n=>[false,true].map(dense=>{
 const payload=benchmarkFixture(n,dense),history=payload.optimizationHistory;
 const packed=compactJson(history),record=storeCloudRecord(payload,payload);
 assert.deepEqual(expandJson(packed),history);assert.deepEqual(openCloudRecord(record).payload,payload);
 const request={payload,expected:'2026-12-11T00:00:00.000Z'},wire=compactJson(request);
 return {pmc:n,pieces:payload.pmc.rows[0].quantity,density:dense?'dense':'sparse',historyBefore:bytes(history),historyAfter:bytes(packed),historyReductionPercent:Math.round((1-bytes(packed)/bytes(history))*1000)/10,requestBefore:bytes(request),requestAfter:bytes(wire),cloudRecordWithArchive:bytes(record),archivedRecords:openCloudRecord(record).archive.length};
}));}
if(process.argv[1]?.endsWith('benchmark-persistence.mjs')){const results=measurements();mkdirSync('docs/package-01b/evidence',{recursive:true});writeFileSync('docs/package-01b/evidence/sizes.json',JSON.stringify(results,null,2)+'\n');console.table(results);}
