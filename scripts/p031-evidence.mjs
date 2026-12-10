import {writeFile,mkdir} from 'node:fs/promises';
import {presets} from '../tests/p03-fixtures/presets.mjs';
import {evaluatePreset} from '../tests/p03-fixtures/acceptance.mjs';
import {validatePlan} from '../src/p03/validation/validate-plan.mjs';
import {isFresh,acceptedResult} from '../src/p03/validation/lifecycle.mjs';
import {minimumRoofSegment} from '../src/p03/geometry/contour.mjs';
import {rotate180} from '../src/p03/geometry/pallet-transform.mjs';
import {transformPoint,FRAMES,mmToCm,cmToMm} from '../src/geometry/coordinates.mjs';
import {runPacking,DEFAULT_CONFIG} from '../src/pmc-engine.mjs';
import {stampPlannerResult} from '../src/p03/planner-validation.mjs';
import {makePmcSnapshot} from '../src/plan-history.mjs';
import {importPmcPallets} from '../src/pmc-aircraft.mjs';
const api={validatePlan,isFresh,acceptedResult,minimumRoofSegment,rotate180,mmToCm,cmToMm,physicalHeight:z=>transformPoint({x:0,y:0,z},FRAMES.CARGO_SUPPORT,FRAMES.PMC_BOTTOM)?.z??null};
const folder=new URL('../docs/p031/evidence/',import.meta.url);await mkdir(folder,{recursive:true});
const reports=presets.map(f=>({id:f.id,title:f.title,expected:f.expected,test:evaluatePreset(f,api),actual:validatePlan(f.input),sourceModule:'src/p03/validation/validate-plan.mjs'}));
await writeFile(new URL('40-acceptance-reports.json',folder),JSON.stringify(reports,null,2));
const config={...DEFAULT_CONFIG,maxPallets:1};
const row={id:'REF',name:'Sentetik referans',width:85,length:85,height:200,quantity:1,weight:100,stackable:true,allowRotation:false,orientationMode:'upright',color:'#4bb5f7'};
const samples=[
 ['A · Standart doğrulama',[row]],
 ['B · Çok katlı destek',[{...row,width:150,length:200,height:50,quantity:3}]],
 ['C · ORIENT-01',[row]],
 ['D · Tanı: kontur ihlali',[{...row,width:100,length:100,height:243.5}]],
 ['E · Geçmiş: profil bilinmiyor',[row]],
];
const projects=samples.map(([name,rows],index)=>{
 const result=stampPlannerResult(runPacking(rows,config),rows,config);
 if(index===3){result.placements[0].h=243.6;rows[0].height=243.6;result.validationOrigin.rows=structuredClone(rows);}
 if(index===4)delete result.geometryProfile;
 const snapshot=makePmcSnapshot(result,rows,config);
 const payload={version:1,pmc:{version:1,rows,config},aircraft:null,recovery:[],optimizationHistory:{version:1,aircraft:[],pmc:[],currentPmc:snapshot}};
 if(index===2){
  const transfer=importPmcPallets({cargo:[],plan:{},locked:[],result,weights:[200],rotationPermission:'allowed'});
  payload.aircraft={version:2,aircraftModel:'A330-243F',cargo:transfer.cargo,plan:transfer.plan,locked:[]};
 }
 return {id:`45cc2dc0-44fa-4e93-b2f8-91d3238dccc${index}`,name:'P03.1 '+name+' · sentetik',payload};
});
await writeFile(new URL('preview-fixtures.json',folder),JSON.stringify(projects,null,2));
console.log(JSON.stringify({scenarios:reports.length,passed:reports.filter(r=>r.test.passed).length,previewProjects:projects.length}));

const largeRows=Array.from({length:100},(_,i)=>({...row,id:'LOAD'+i,width:200,length:290,height:60,quantity:2,stackable:false}));
const largeConfig={...DEFAULT_CONFIG,maxPallets:30};
const large=stampPlannerResult(runPacking(largeRows,largeConfig),largeRows,largeConfig);
const started=performance.now();
const transfer=importPmcPallets({cargo:[],plan:{},locked:[],result:large,weights:large.pallets.map(()=>200)});
const storedAircraftBytes=new TextEncoder().encode(JSON.stringify({cargo:transfer.cargo,plan:transfer.plan,locked:[]})).length;
if(transfer.added.length!==30||storedAircraftBytes>=2_000_000)throw new Error('Large transfer exceeds persistence budget');
await writeFile(new URL('large-transfer.json',folder),JSON.stringify({requested:200,pallets:30,storedAircraftBytes,seconds:(performance.now()-started)/1000},null,2));
