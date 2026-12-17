// Flight-level shipment identity. Never infer a waybill from a customer's
// name, row name, colour, or pallet. Plain pre-Hub manifests use the old path.
import {preparePacking} from '../../pmc-engine.mjs';
import {normalizePmcInput} from '../../pmc-search-strategies.mjs';
import {canonicalHash} from '../../profiles/profile-hash.mjs';
import {stable} from '../next/spatial.mjs';

export class ManifestError extends Error {
  constructor(code,info='') { super(code+(info?' · '+info:'')); this.code=code; }
}
const fail=(code,detail)=>{throw new ManifestError(code,detail);};
const clean=x=>typeof x==='string'?x.trim():'';
export const record=value=>value!==null&&typeof value==='object'&&
  [Object.prototype,null].includes(Object.getPrototypeOf(value));
const positive=x=>Number.isFinite(x)&&x>0;
const completeMass=parts=>parts.every(p=>p.weight!=null)?parts.reduce((n,p)=>n+p.weight,0):null;

export function waybillId(input){
  const id=clean(input).toUpperCase();
  if(!id||id.length>64||!/^[-A-Z0-9._/]+$/.test(id)||!/[A-Z0-9]/.test(id))
    fail('AWB_REQUIRED');
  // Normalise only this unambiguous printed form. Preserve leading zeroes.
  return /^\d{3}-\d{8}$/.test(id)?id.replace('-',''):id;
}

export function destinationId(value){
  const id=clean(value).toUpperCase();
  if(!/^[A-Z]{3}$/.test(id))fail('DESTINATION_REQUIRED');
  return id;
}
export function routeOrder(stops){
  if(stops==null)return null;
  if(!Array.isArray(stops)||!stops.length)fail('INVALID_ROUTE');
  const order=new Map(stops.map((s,i)=>[destinationId(s),i]));
  if(order.size!==stops.length)fail('DUPLICATE_STOP');
  return order;
}
export function shipmentManifest(original,configuration={},options={}){
  if(!Array.isArray(original)||!original.length||original.length>100)fail('INVALID_MANIFEST');
  if(!record(configuration)||!record(options)||configuration.pmcBalance!=null&&!record(configuration.pmcBalance)||
    configuration.maxPallets!=null&&!['number','string'].includes(typeof configuration.maxPallets))fail('PMC_INPUT');
  if(configuration.longCargo||configuration.allowOverhang||configuration.manualXAnchors||
    configuration.highEdgeAnchors)fail('STANDARD_PMC_ONLY');
  const order=routeOrder(options.stops);
  const input=original.map((r,i)=>{
    if(!record(r)||!clean(r.id)||r.id!==r.id.trim()||r.id.length>128)fail('ROW_ID',String(i+1));
    if(r.name!=null&&typeof r.name!=='string'||r.color!=null&&typeof r.color!=='string')fail('INVALID_MANIFEST');
    if(r.cargoType!=null&&r.cargoType!=='general'||r.specialRequirements)fail('SPECIAL_REVIEW',r.id);
    // Never grant permissions to a legacy row on the way into an AWB calculation.
    for(const k of ['width','length','height','quantity','weight','maxStackLoadKg']){
      if(r[k]!=null&&typeof r[k]!=='number'&&typeof r[k]!=='string')fail('INVALID_NUMBER',r.id);
    }
    if(r.maxStackLoadKg!=null&&(!Number.isFinite(r.maxStackLoadKg)||r.maxStackLoadKg<0))fail('STACK_LIMIT',r.id);
    if(r.pieceOrientations!=null&&(!record(r.pieceOrientations)||
       Object.keys(r.pieceOrientations).some(k=>String(Number(k))!==k||Number(k)>Number(r.quantity))))
      fail('INVALID_MANIFEST',r.id);
    const awb=waybillId(r.awb),destination=destinationId(r.destination);
    if(order&&!order.has(destination))fail('DESTINATION_NOT_ON_ROUTE',destination);
    return {...structuredClone(r),awb,destination,allowRotation:r.allowRotation??false,
      stackable:r.stackable??false,orientationMode:r.orientationMode??'upright'};
  });
  const {rows,config}=normalizePmcInput(input,configuration);
  const {items,result}=preparePacking(rows,config);
  if(result.errors.length||!items.length)fail('INVALID_MANIFEST',result.errors.join(' '));
  const byRow=new Map(),pieces=new Map(),groups=new Map();
  for(const row of rows){
    const {awb,destination}=row;
    if(!groups.has(awb))groups.set(awb,{awb,destination,rows:[],pieces:[],count:0,volumeM3:0,declared:null});
    const g=groups.get(awb);
    if(g.destination!==destination)fail('AWB_DESTINATION_CONFLICT',awb);
    if(row.awbPieces!=null){
      if(!Number.isSafeInteger(row.awbPieces)||row.awbPieces<1||
        (g.declared!=null&&g.declared!==row.awbPieces))fail('AWB_COUNT_CONFLICT',awb);
      g.declared=row.awbPieces;
    }
    g.rows.push(row.id);g.count+=row.quantity;byRow.set(row.id,g);
    g.volumeM3+=row.width*row.length*row.height*row.quantity/1e6;
  }
  for(const piece of items){
    if(pieces.has(piece.instanceId))fail('DUPLICATE_PIECE');
    pieces.set(piece.instanceId,piece);
    groups.get(piece.awb).pieces.push(piece);
  }
  const list=[...groups.values()].sort((a,b)=>stable(a.awb,b.awb));
  for(const group of list){
    if(group.declared!==null&&group.count!==group.declared)fail('AWB_COUNT_MISMATCH',group.awb);
    group.netKg=completeMass(group.pieces);
    if(!positive(group.volumeM3)||group.netKg!==null&&!positive(group.netKg))fail('INVALID_TOTAL');
  }
  const totals={count:pieces.size,netKg:completeMass(items),volumeM3:list.reduce((s,g)=>s+g.volumeM3,0)};
  if(!positive(totals.volumeM3)||totals.netKg!==null&&!positive(totals.netKg))fail('INVALID_TOTAL');
  return {rows,config,byRow,pieces,groups,list,order,totals,
    coverage:list.every(g=>g.declared!=null)?'DECLARED_COUNTS':'INPUT_ROWS_ONLY',
    fingerprint:canonicalHash(JSON.parse(JSON.stringify({rows,config,stops:order?[...order.keys()]:null})))};
}

export function selectedTotals(groups){
  return {count:groups.reduce((n,g)=>n+g.count,0),
    netKg:groups.every(g=>g.netKg!=null)?groups.reduce((n,g)=>n+g.netKg,0):null,
    volumeM3:groups.reduce((n,g)=>n+g.volumeM3,0)};
}

// Independent cross-check against the ORIGINAL manifest, even when the
// packing engine received a subset. A withheld waybill is always explicit.
export function verifyShipmentPlan(manifest,plan,held=[],{allowMixedDestinations=false,assignments=null}={}){
  const {pieces,groups,order}=manifest;
  if(!Array.isArray(held)||new Set(held).size!==held.length||held.some(k=>!groups.has(k)))
    fail('INVALID_HELD_GROUPS');
  const waiting=new Set(held),seen=new Set(),loaded=new Map(),pallets=new Map(),stopByPiece=new Map();
  if(!Array.isArray(plan?.placements)||!Array.isArray(plan.pallets)||!plan.pallets.length||
    !Array.isArray(plan.unplaced)||plan.unplaced.length||plan.held?.length)fail('INCOMPLETE_PLAN');
  const ids=new Map();
  for(const deck of plan.pallets){
    if(!Number.isSafeInteger(deck.index)||deck.index<0||deck.index>=plan.pallets.length||
      pallets.has(deck.index)||!Array.isArray(deck.items)||!deck.items.length)fail('PALLET_ID');
    pallets.set(deck.index,{awbs:new Set(),destinations:new Set(),count:0,netKg:0,volumeM3:0,firstStop:null});
    for(const item of deck.items){
      if(!item?.id||ids.has(item.id))fail('PALLET_MEMBERS');
      ids.set(item.id,{index:deck.index,item});
    }
  }
  for(const b of plan.placements){
    const p=pieces.get(b.id);
    const member=ids.get(b.id);
    if(!p||p.id!==b.rowId||seen.has(b.id)||member?.index!==b.palletIndex||
       (p.weight??null)!==(b.weight??null))fail('PIECE_MISMATCH',b.id);
    if(!Array.isArray(b.supportIds)||!member||member.item!==b&&(
      ['x','y','z','w','l','h','rowId','palletIndex','orientationFace','rotated','weight','stackable']
        .some(k=>member.item[k]!==b[k])||JSON.stringify(member.item.supportIds)!==JSON.stringify(b.supportIds)))
      fail('PALLET_MEMBERS',b.id);
    if(waiting.has(p.awb))fail('HELD_ON_BOARD',p.awb);
    seen.add(b.id);
    const deck=pallets.get(b.palletIndex);
    if(!deck)fail('PALLET_ID');
    if(!loaded.has(p.awb))loaded.set(p.awb,new Set());
    loaded.get(p.awb).add(b.palletIndex);
    deck.awbs.add(p.awb); deck.destinations.add(p.destination); deck.count++;
    deck.volumeM3+=p.width*p.length*p.height/1e6;
    deck.netKg=deck.netKg!=null&&p.weight!=null?deck.netKg+p.weight:null;
    if(order){
      const index=order.get(p.destination);
      stopByPiece.set(b.id,index);deck.firstStop=Math.min(deck.firstStop??Infinity,index);
    }
  }
  if(ids.size!==seen.size)fail('PALLET_MEMBERS');
  for(const [id,p] of pieces)if(seen.has(id)===waiting.has(p.awb))fail('AWB_INCOMPLETE',p.awb);
  const mixed=[...pallets.values()].filter(p=>p.destinations.size>1).length;
  if(mixed&&allowMixedDestinations!==true)fail('DESTINATION_MIX');
  if(order)for(const b of plan.placements)for(const s of b.supportIds){
    if(!stopByPiece.has(s)||stopByPiece.get(s)<stopByPiece.get(b.id))fail('BLOCKED_SUPPORT');
  }
  if(assignments!==null){
    if(!Array.isArray(assignments)||assignments.length!==pallets.size||
       new Set(assignments.map(x=>x.index)).size!==pallets.size||
       new Set(assignments.map(x=>x.position)).size!==pallets.size||
       assignments.some(x=>!pallets.has(x.index)||!clean(x.position)||x.parts!==pallets.get(x.index).count))
      fail('INCOMPLETE_AIRCRAFT');
  }
  const extraPallets=[...loaded.values()].reduce((n,ps)=>n+ps.size-1,0);
  return {loaded:[...loaded.keys()].sort(stable),held:[...waiting].sort(stable),extraPallets,mixed,
    delivered:selectedTotals(manifest.list.filter(g=>!waiting.has(g.awb))),
    withheld:selectedTotals([...waiting].map(k=>groups.get(k))),
    pallets:[...pallets].map(([index,p])=>({...p,index,awbs:[...p.awbs].sort(stable),
      destinations:[...p.destinations].sort(stable)})).sort((a,b)=>a.index-b.index)};
}
