import {CLOUD_HISTORY_BYTES} from '../../src/persistence/multipart.mjs';
import {encode,decode,aircraftMode} from './codec.mjs';
import {hash,canonicalJson,compactJson,openCloudRecord} from './v51.mjs';
import {collectSections,storeCloudRecord} from '../../src/persistence/cloud-record.mjs';
import {apply} from '../../src/persistence/incremental.mjs';
const size=x=>new TextEncoder().encode(JSON.stringify(x)).length;
const fail=status=>({status,data:{error:status===413?'Kayıt sınırı aşıldı.':status===409?'Kayıt sürümü değişti. Yerel plan korundu.':'Kayıt doğrulanamadı.'}});
const stamp=(rev,time)=>rev+'|'+time;
function same(a,b){return canonicalJson(a)===canonicalJson(b)}
const matches=(receipt,id,body)=>receipt?.project===id&&receipt.requestId===body.requestId&&
 receipt.rev===body.base+1&&receipt.stamp===stamp(receipt.rev,receipt.updated_at);
// Validate the split response, including the archive digest checks used by V53.
// The ordinary open path never requests the immutable archive.
export function readSections(d,mode){
  const blocks=d.sections;
  if(d.sectionMode!==mode || typeof d.legacy!=='boolean' || !blocks ||
     Object.hasOwn(d,'payload') || !['edit','archive','plan','append'].includes(mode) ||
     Object.hasOwn(blocks,'payload')!==(mode!=='archive') ||
     Object.hasOwn(blocks,'archive')!==['edit','archive'].includes(mode))throw Error('section response');
  const payload=mode==='archive'?{version:1,pmc:null,aircraft:null}:blocks.payload;
  const archive=mode==='plan'||mode==='append'?[]:blocks.archive;
  if(d.legacy && archive?.length)throw Error('legacy archive');
  const envelope={version:1,storageFormat:'cargo-project-record',storageVersion:1,document:{payload,archive}};
  const checked=openCloudRecord(envelope);
  return {...checked,previous:d.legacy?payload:envelope};
}
export async function pilotBridge({id,gateway,archive,body,writing,split=false,native=false,compatibility=false}){
 try{
  if(writing&&(!body||!Number.isSafeInteger(body.base)||body.base<0||typeof body.expected!=='string'||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(body.requestId)||
    Object.keys(body).some(k=>!['base','requestId','changes','expected','historyArchive'].includes(k))||
    !Array.isArray(body.changes)||body.changes.length>256||!Array.isArray(body.historyArchive??[])))return fail(400);
  const proof=writing?{requestId:body.requestId,requestHash:hash(body)}:{};
  if((native||compatibility)&&!split)return fail(409);
  const mode=writing?(native?'append':'edit'):archive?'archive':'plan';
  const res=await gateway('pilot_read',split?{...proof,readMode:mode}:proof);
  if(!res.ok)return fail(res.status);
  const d=await res.json();
  if(d.receipt)return writing&&matches(d.receipt,id,body)?{status:200,data:d}:fail(409);
  if(d.id!==id||!Number.isSafeInteger(d.rev)||d.rev<0)return fail(502);
  if((archive||writing)&&!d.can_edit)return fail(403);
  const {payload,archive:entries,previous=d.payload}=split?readSections(d,mode):openCloudRecord(d.payload);
  if(d.rows){
    const projected=decode(d.rows,id,d.rev).stored;
    if(!same(projected,payload))return fail(409);
  }
  const expected=stamp(d.rev,d.updated_at);
  if(!writing){
    if(archive)return {status:200,data:{id,updated_at:d.updated_at,archive:entries}};
    const {rows,rev,enabled,sections,sectionMode,legacy,...project}=d;
    return {status:200,data:{...project,payload,...(d.can_edit&&enabled?{pilot:{rev,stamp:expected}}:{})}};
  }
  if(!d.enabled||body.base!==d.rev||body.expected!==expected)return fail(409);
  const next=apply(payload,body.changes);
  if(aircraftMode(payload.aircraft)==='REVIEW_ONLY'?!same(payload.aircraft,next.aircraft):aircraftMode(next.aircraft)==='REVIEW_ONLY')return fail(409);
  if(next.optimizationHistory&&size(compactJson(next.optimizationHistory))>(native?CLOUD_HISTORY_BYTES:820000))return fail(413);
  const pending=body.historyArchive??[];
  let update;
  if(native){
    update={writeMode:'append',sections:collectSections(previous,next,pending)};
  }else{
    const stored=storeCloudRecord(previous,next,pending);
    // Recovery mode uses V54's compact encoder with the 02-L database
    // adapter. Its input is only the current plan and new archive candidates.
    if(!compatibility&&size(stored)>1900000)return fail(413);
    update={stored};
  }
  const rows=encode(next,id,body.base+1);
  if(!same(decode(structuredClone(rows),id,body.base+1).stored,next))return fail(409);
  const write=await gateway('pilot_write',{...proof,base:body.base,expected:d.updated_at,...update,rows});
  if(!write.ok)return fail(write.status);
  const data=await write.json();
  if(!matches(data.receipt,id,body)||data.updated_at!==data.receipt.updated_at)return fail(502);
  return {status:200,data};
 }catch(e){return fail([400,409,413].includes(e.status)?e.status:502)}
}
