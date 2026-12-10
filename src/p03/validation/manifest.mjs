export const safeList=v=>Array.isArray(v)?v.map(p=>p&&typeof p==='object'?p:{}):[];
import {validBox,EPS} from '../geometry/box.mjs';
import {record} from './report.mjs';
export function ledger(input,rows,pallets,placements,unplaced,held){
 const findings=[],catalog=new Map(),decks=new Map(),seen=new Set(),uniquePlaced=new Set();
 let requested=0;
 const fail=(reason,msg,ids=[])=>findings.push(record(1,'FAIL',reason,msg,null,{affectedCargoIds:ids}));
 for(const k of ['rows','pallets','placements','unplaced','held'])if(!Array.isArray(input[k]))fail('INVALID_LIST','Eksik veya geçersiz liste: '+k);
 for(const pallet of pallets){
  if(typeof pallet.id!=='string'||!pallet.id.trim()||decks.has(pallet.id))fail('PALLET_ID','Palet kimliği geçersiz veya yinelenmiş.');
  decks.set(pallet.id,pallet);
 }
 for(const r of rows){
  if(typeof r.id!=='string'||!r.id.trim()||catalog.has(r.id)||!Number.isSafeInteger(r.quantity)||r.quantity<=0||![r.w,r.l,r.h].every(v=>Number.isFinite(v)&&v>0)){fail('ROW_INVALID','Manifest satırı geçersiz veya yinelenmiş.',[r.id]);continue}
  catalog.set(r.id,r);requested+=r.quantity;
 }
 for(const [kind,list] of [['placed',placements],['unplaced',unplaced],['held',held]]){
  for(const p of list){
   const r=catalog.get(p.rowId), id=p.id;
   const prefix=p.rowId+':', index=typeof id==='string'&&id.startsWith(prefix)?Number(id.slice(prefix.length)):NaN;
   if(!r||!Number.isSafeInteger(index)||index<1||index>r.quantity||id!==prefix+index||seen.has(id)){fail('PACKAGE_ID','Bilinmeyen veya yinelenen parça kimliği.',[id]);continue}
   seen.add(id);
   if(kind!=='placed')continue;
   if(!validBox(p)||!decks.has(p.palletId)){fail('PLACEMENT_INVALID','Geçersiz koordinat, ölçü veya palet.',[id]);continue}
   uniquePlaced.add(id);
   if(p.adjacentPalletIds!==undefined&&(!Array.isArray(p.adjacentPalletIds)||p.adjacentPalletIds.some(id=>!decks.has(id)||id===p.palletId)||new Set(p.adjacentPalletIds).size!==p.adjacentPalletIds.length))fail('ADJACENT_INVALID','Komşu palet kaydı geçersiz.',[id]);
   if(input.mode!=='long'&&p.adjacentPalletIds?.length)fail('UNAUTHORIZED_ADJACENCY','Standart yük komşu palet işgal edemez.',[id]);
   const sorted=a=>a.sort((a,b)=>a-b);
   const original=sorted([r.w,r.l,r.h]);
   if(sorted([p.w,p.l,p.h]).some((n,i)=>Math.abs(n-original[i])>EPS))fail('SIZE_CHANGED','Fiziksel parça ölçüleri değiştirilmiş.',[id]);
  }
 }
 if(seen.size!==requested)fail('MISSING_PACKAGE','Manifestteki her parça yerleşen, yerleşmeyen veya bekleyen listesinde bir kez bulunmalı.');
 if(!findings.length)findings.push(record(1,requested?'PASS':'UNKNOWN',requested?'ACCOUNTED':'EMPTY',requested?'Parça kimlikleri ve sayım eşleşiyor.':'Manifest boş.'));
 return {catalog,decks,requested,placed:uniquePlaced.size,findings};
}
export function orientation(p,r){
 if(!r)return ['UNKNOWN','Kaynak satır bulunamadı.'];
 const face=p.face, mode=r.pieceOrientations?.[String(p.id).slice(String(p.rowId).length+1)]??r.orientationMode;
 const faces={'upright':[r.w,r.l,r.h],'side-width':[r.h,r.l,r.w],'side-length':[r.w,r.h,r.l]};
 if(!Object.hasOwn(faces,face)||typeof p.rotated!=='boolean')return ['UNKNOWN','Gerçek yön bilgisi eksik.'];
 let [w,l,h]=faces[face];if(p.rotated)[w,l]=[l,w];
 if([p.w-w,p.l-l,p.h-h].some(x=>Math.abs(x)>EPS))return ['FAIL','Ölçüler belirtilen yönle uyuşmuyor.'];
 if(p.rotated&&r.allowRotation===false)return ['FAIL','Yatay dönüş yasak.'];
 if(face!=='upright'&&['upright','side-length','side-width','all'].includes(mode)&&mode!==face&&mode!=='all')return ['FAIL','Yana yatırma yasak.'];
 if((p.rotated&&r.allowRotation!==true)||(face!=='upright'&&mode!==face&&mode!=='all'))return ['UNKNOWN','Gerekli yön izni bilinmiyor.'];
 return ['PASS','Ölçüler ve kullanılan yön uyumlu.'];
}
