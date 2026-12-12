import {delta,apply,outbox} from './incremental.mjs';
const check=(v)=>{if(!v)throw Object.assign(new Error('Kayıt sürümü doğrulanamadı.'),{status:409});};
const box=(storage,id)=>outbox(storage,id,'pilot-v1');
async function send(project,queue,body,request){
  const data=await request('/'+project.id,{method:'PATCH',body:{delta:body}});
  const receipt=data.receipt;
  check(data.updated_at && receipt?.stamp===receipt?.rev+'|'+data.updated_at);
  queue.ack(receipt);
  return {pilot:{rev:receipt.rev,stamp:receipt.stamp},updatedAt:data.updated_at};
}
export async function resume(project,storage,request){
  if(!project.can_edit)return project;
  const queue=box(storage,project.id),prior=queue.pending();
  if(!prior)return project;
  try{
    check(project.pilot);
    await send(project,queue,prior,request);
  }catch(error){
    if(![409,413].includes(error.status))throw error;
    // Keep a verified copy of the conflicting request when reopening the server version.
    queue.preserve(prior);
  }
  return request('/'+project.id);
}
export async function savePilot(project,payload,pending,storage,request,guard){
  const queue=box(storage,project.id);
  const commit=async body=>{
    guard();
    check(body.base===project.pilot.rev&&body.expected===project.pilot.stamp);
    const saved=apply(project.basePayload,body.changes);
    const state=await send(project,queue,body,request);
    Object.assign(project,state,{basePayload:saved});
    guard();
  };
  const retry=queue.pending();
  if(retry)await commit(retry);
  const body=delta({...project.pilot,payload:project.basePayload},payload,pending);
  if(!body.changes.length&&!pending.length)return;
  if(new TextEncoder().encode(JSON.stringify({delta:body})).length>2000000)
    throw new Error('Kayıt istek sınırını aşıyor. Yerel plan korundu.');
  guard();
  queue.stage(body);
  await commit(body);
}
