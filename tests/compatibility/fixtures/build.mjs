// Synthetic only. No access to browser storage or network.
export const clone = structuredClone;
export const bytes = s => new TextEncoder().encode(typeof s === 'string' ? s : JSON.stringify(s)).length;
export const profile = Object.freeze({id:'a330f-curved-v36',revision:1,hash:'0c5a5f6929c77da552ee7eac6f07becfa23322a9b242cbae931d8cfdac5e9f56'});
export const rows = [{id:'SYN-A',name:'Sentetik yük',width:85,length:85,height:200,quantity:1,weight:100,stackable:true,allowRotation:false,orientationMode:'upright'}];
export const config = {mirrored:false,longCargo:false,maxPallets:2,manualXAnchors:null,highEdgeAnchors:null};
export const placement = {id:'SYN-A:1',rowId:'SYN-A',palletIndex:0,x:8.5,y:8.5,z:0,w:85,l:85,h:200,weight:100,orientationFace:'upright',rotated:false};
export function compactFixture() {
 return {at:'2026-12-10T12:00:00.000Z',cargoKey:JSON.stringify(rows),config:clone(config),result:{placements:[clone(placement)],pallets:[{index:0,items:[placement.id]}],unplaced:[],held:[],errors:[],config:clone(config),geometryProfile:clone(profile),engineVersion:'pmc-curved-v36-r1',validationOrigin:{rows:clone(rows),configuration:clone(config),resultConfiguration:clone(config)}}};
}
export function variants() {
 const base=compactFixture();const change=f=>{const x=clone(base);f(x);return x};
 return {stamped:base,profileless:change(x=>delete x.result.geometryProfile),missingOrigin:change(x=>delete x.result.validationOrigin),unknownRevision:change(x=>x.result.geometryProfile.revision=88),wrongHash:change(x=>x.result.geometryProfile.hash='0'.repeat(64)),missingRef:change(x=>x.result.pallets[0].items.push('GHOST:1')),missingOwner:change(x=>x.result.pallets[0].items=[]),duplicateRef:change(x=>x.result.pallets[0].items.push(placement.id)),duplicatePlacement:change(x=>x.result.placements.push({...placement,x:150})),wrongOwner:change(x=>x.result.pallets=[{index:1,items:[placement.id]}]),invalidManifest:change(x=>x.cargoKey='{')};
}
// Standalone fingerprint contract, not a claim that it passes geometry validation.
export const hashInput={rows:[{id:'SYN-A',quantity:1,w:850,l:850,h:2000,weight:100,allowRotation:false}],placements:[{id:'SYN-A:1',rowId:'SYN-A',palletId:'P1',x:85,y:85,z:0,w:850,l:850,h:2000,face:'upright',rotated:false}],unplaced:[],held:[],pallets:[{id:'P1',mirrored:false}],profileId:profile.id,profileRevision:profile.revision,profileHash:profile.hash,engineId:'standard',engineVersion:'pmc-curved-v36-r1',mode:'standard',scenarioId:'synthetic-contract',target:{positionId:'ABR',palletId:'P1',rotation:0}};
export const aircraftFixture={cargo:[{id:'SYN-PAL',name:'Synthetic legacy PMC',weight:200,l:317.5,w:243.84,h:200,priority:1,pmc:{version:1,index:0,items:[clone(placement)],mirrored:false,sourceKey:'synthetic-old-key'}},{id:'SYN-WAIT',name:'Waiting pallet',weight:100,l:100,w:80,h:100,priority:1}],plan:{M02:'SYN-PAL'},locked:['M02']};
export const emptyHistory=()=>({version:1,aircraft:[],pmc:[],currentPmc:null});
export class MemoryStorage {
 #map=new Map(); writes=0; fail=false;
 constructor(entries={}){for(const [k,v] of Object.entries(entries))this.#map.set(k,v)}
 getItem(k){return this.#map.get(k)??null}
 setItem(k,v){if(this.fail)throw new Error('QuotaExceededError');this.writes++;this.#map.set(k,String(v))}
 removeItem(k){if(this.fail)throw new Error('Storage failure');this.writes++;this.#map.delete(k)}
 dump(){return Object.fromEntries(this.#map)}
}
// Exact UTF-8 envelope size, not an assertion about Sites limits or a real 30-PMC transfer.
export function historyAtSize(target){const h=emptyHistory();h.aircraft=[{at:'2026-12-10T00:00:00Z',cargoKey:'[]',plan:{},locked:[],deck:'main',selected:null,syntheticPadding:''}];const n=target-bytes(h);if(n<0)throw new Error('target too small');h.aircraft[0].syntheticPadding='x'.repeat(n);if(bytes(h)!==target)throw new Error('size mismatch');return h;}
