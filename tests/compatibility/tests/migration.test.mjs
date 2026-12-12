// Package 01 proposed acceptance contract. Run only against an isolated candidate
// with an owner-reviewed thin adapter. No default fake implementation or skips.
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {variants,rows,config,profile,aircraftFixture,clone,hashInput,MemoryStorage,historyAtSize,bytes} from '../fixtures/build.mjs';
import golden from '../fixtures/hash-golden.json' with {type:'json'};
if(!process.env.CARGO_ADAPTER||!process.env.CARGO_ROOT)throw new Error('Set CARGO_ADAPTER (candidate adapter path) and CARGO_ROOT (isolated source checkout, e.g. P03.1 or V48).');
const A=await import(pathToFileURL(resolve(process.env.CARGO_ADAPTER)).href);
const load=p=>import(pathToFileURL(resolve(process.env.CARGO_ROOT,'src',p)).href);
const {runPacking,DEFAULT_CONFIG}=await load('pmc-engine.mjs');
const {stampPlannerResult}=await load('p03/planner-validation.mjs');
const {makePmcSnapshot}=await load('plan-history.mjs');
const {importPmcPallets}=await load('pmc-aircraft.mjs');
const cfg={...DEFAULT_CONFIG,maxPallets:2,mirrored:false,longCargo:false};
const context={rows:clone(rows),config:clone(cfg)};
const fresh=()=>stampPlannerResult(runPacking(clone(rows),clone(cfg)),clone(rows),clone(cfg));
const snapshot=()=>makePmcSnapshot(fresh(),rows,cfg);
const {place}=await load('engine.mjs');
const aircraft=()=>{
  const x=importPmcPallets({cargo:[],plan:{},locked:[],result:fresh(),weights:[200],rotationPermission:'allowed'});
  // M07 and M09 need an occupied, locked position. V48 can hold a single
  // unbalanced pallet, so create that fixture through the manual placement API.
  const plan=Object.keys(x.plan).length ? x.plan : place(x.plan,x.cargo,x.cargo[0].id,'M01').plan;
  assert.ok(plan && Object.keys(plan).length===1,'expected one valid assignment');
  return JSON.parse(JSON.stringify({cargo:x.cargo,plan,locked:Object.keys(plan)}));
};
const wrap=(kind,data,id='SYN-001')=>({id,kind,raw:JSON.stringify(data,null,2)});
async function inspect(record,ctx=context){const input=clone(record),ctxCopy=clone(ctx);const out=await A.inspectRecord(input,ctxCopy);assert.deepEqual(input,record,'input mutated');assert.deepEqual(ctxCopy,ctx,'context mutated');assert.equal(out.originalRaw,record.raw,'original bytes changed');assert.equal(out.operationalApproved,false);assert.equal(out.operationalStatus,'UNKNOWN');return out}
function diagnostic(out){assert.equal(out.eligible,false);assert.equal(out.classification,'DIAGNOSTIC')}
function valid(out){assert.equal(out.eligible,true);assert.equal(out.classification,'VALIDATED_SIMULATION')}
test('M01 valid P03.1 historical PMC remains valid with original stamp and exact geometry',async()=>{const s=snapshot(),o=await inspect(wrap('pmc',s));valid(o);assert.deepEqual(o.projection.geometryProfile,s.result.geometryProfile);assert.deepEqual(o.projection.placements,s.result.placements);assert.deepEqual(o.projection.validationOrigin,s.result.validationOrigin)});
test('M02 profileless PMC stays diagnostic with original stamp absence',async()=>{const s=snapshot();delete s.result.geometryProfile;const o=await inspect(wrap('pmc',s));diagnostic(o);assert.equal(o.projection.geometryProfile,undefined);assert.deepEqual(o.projection.placements,s.result.placements)});
test('M03 archived revisions and hashes never silently resolve to active profile',async()=>{for(const patch of [{revision:88},{hash:'0'.repeat(64)}]){const s=snapshot();Object.assign(s.result.geometryProfile,patch);const o=await inspect(wrap('pmc',s));diagnostic(o);assert.deepEqual(o.projection.geometryProfile,s.result.geometryProfile)}});
test('M04 all bad membership variants are rejected without repair or data loss',async()=>{for(const k of ['missingRef','missingOwner','duplicateRef','duplicatePlacement','wrongOwner'])diagnostic(await inspect(wrap('pmc',variants()[k])))});
test('M05 stale input/config and missing provenance do not qualify for restore',async()=>{const s=snapshot();diagnostic(await inspect(wrap('pmc',s),{...context,rows:rows.map(r=>({...r,quantity:2}))}));diagnostic(await inspect(wrap('pmc',s),{...context,config:{...cfg,mirrored:true}}));delete s.result.validationOrigin;diagnostic(await inspect(wrap('pmc',s)))});
test('M06 candidate supports exact versioned historical fingerprint algorithm',async()=>{assert.deepEqual(await A.legacyFingerprints(clone(hashInput)),golden);for(const key of Object.keys(golden)){const x=clone(hashInput);if(key==='inputHash')x.rows[0].quantity++;if(key==='placementHash')x.placements[0].x++;if(key==='configurationHash')x.profileRevision++;const h=await A.legacyFingerprints(x);assert.notEqual(h[key],golden[key]);for(const other of Object.keys(golden).filter(k=>k!==key))assert.equal(h[other],golden[other])}});
test('M07 saved valid aircraft preserves all cargo, slot map, locks and assignment evidence',async()=>{const x=aircraft();const o=await inspect(wrap('aircraft',x));valid(o);assert.deepEqual(o.projection.cargo,x.cargo);assert.deepEqual(o.projection.plan,x.plan);assert.deepEqual(o.projection.locked,x.locked)});
test('M08 legacy source-less aircraft remains visible with archived slot map/locks, not eligible',async()=>{const x=clone(aircraftFixture),o=await inspect(wrap('aircraft',x));diagnostic(o);assert.deepEqual(o.projection.cargo,x.cargo);assert.deepEqual(o.projection.plan,x.plan);assert.deepEqual(o.projection.locked,x.locked)});
test('M09 tampered aircraft assignment stays diagnostic with source, positions and locks preserved',async()=>{const x=aircraft(),sid=Object.keys(x.plan)[0];x.cargo[0].pmc.assignments[sid].placements[0].x++;const o=await inspect(wrap('aircraft',x));diagnostic(o);assert.deepEqual(o.projection,x)});
test('M10 malformed and unsupported envelopes are archived, never replaced with empty default',async()=>{for(const record of [{id:'bad',kind:'history',raw:'{broken'},{id:'future',kind:'history',raw:'{"version":99,"custom":"keep"}'}]){const out=await inspect(record);diagnostic(out)}});
test('M11 same source/context inspected twice is deterministic and non-mutating',async()=>{const r=wrap('pmc',snapshot());const a=await inspect(r),b=await inspect(r);assert.deepEqual(b,a)});
const records=()=>[wrap('pmc',snapshot(),'pmc-valid'),wrap('pmc',variants().profileless,'pmc-legacy'),wrap('aircraft',aircraft(),'aircraft'),{id:'unknown',kind:'history',raw:'{"version":99,"payload":"保留"}'},{id:'corrupt',kind:'history',raw:'{bad'}];
const assertRecords=(a,b)=>assert.deepEqual([...a].sort((x,y)=>x.id.localeCompare(y.id)),[...b].sort((x,y)=>x.id.localeCompare(y.id)));
test('M12 archive transaction retains all raw records across reload',async()=>{const s=new MemoryStorage(),r=records();await A.persistArchive(s,clone(r));assertRecords(await A.readArchive(s),r)});
test('M13 idempotent replay must not duplicate or rewrite original bytes',async()=>{const s=new MemoryStorage(),r=records();await A.persistArchive(s,clone(r));await A.persistArchive(s,clone(r));assertRecords(await A.readArchive(s),r)});
test('M14 quota failure preserves previous committed archive and unrelated storage',async()=>{const s=new MemoryStorage({unrelated:'KEEP'}),r=records();await A.persistArchive(s,r);const before=s.dump();s.fail=true;await assert.rejects(async()=>A.persistArchive(s,[...r,{id:'new',kind:'history',raw:'{}'}]));assert.deepEqual(s.dump(),before);assertRecords(await A.readArchive(s),r)});
test('M15 exact 921196-byte archive and fourth history record survive; no silent truncation',async()=>{const s=new MemoryStorage(),r=records();const raw=JSON.stringify(historyAtSize(921196));assert.equal(bytes(raw),921196);r.push({id:'large',kind:'history',raw});for(let i=0;i<4;i++)r.push({id:'extra-'+i,kind:'history',raw:JSON.stringify({version:1,aircraft:[],pmc:[],currentPmc:null,marker:i})});await A.persistArchive(s,clone(r));assertRecords(await A.readArchive(s),r)});
test('M16 conflicting record ID must fail, not overwrite original',async()=>{const s=new MemoryStorage(),r=records();await A.persistArchive(s,r);await assert.rejects(async()=>A.persistArchive(s,[{...r[0],raw:'{}'}]));assertRecords(await A.readArchive(s),r)});
test('M17 simulated interrupted multi-write leaves last committed snapshot readable',async()=>{const s=new MemoryStorage(),r=records();await A.persistArchive(s,r);let n=0;const fragile={getItem:k=>s.getItem(k),setItem:(k,v)=>{if(n++>=1)throw new Error('interrupted');s.setItem(k,v)},removeItem:k=>s.removeItem(k)};const incoming=[...r,{id:'later',kind:'history',raw:'{}'}];let failed=false;try{await A.persistArchive(fragile,incoming)}catch{failed=true}assertRecords(await A.readArchive(s),failed?r:incoming)});
