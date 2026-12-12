import {PART_BYTES,SINGLE_BYTES,MAX_UPLOAD_BYTES,digest} from '../src/persistence/multipart.mjs';
const bad=status=>({status});
export async function receivePart(packet,env,owner,id){
  if(!packet || typeof packet!=='object'||Array.isArray(packet))return bad(400);
  const {batch,bytes,sha,index,data}=packet;
  if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(batch)||typeof batch!=='string'||
    typeof sha!=='string'||!/^[0-9a-f]{64}$/.test(sha)||!Number.isSafeInteger(bytes)||
    !Number.isSafeInteger(index)||index< -1||index>=Math.ceil(bytes/PART_BYTES)||
    bytes<=SINGLE_BYTES||bytes>MAX_UPLOAD_BYTES)return bad(400);
  if(index===-1?data!==undefined:typeof data!=='string'||data.length!==4*Math.ceil(Math.min(PART_BYTES,bytes-index*PART_BYTES)/3)
     ||!/^[A-Za-z0-9+/]+={0,2}$/.test(data))return bad(400);
  try{
    const res=await fetch(new URL('/functions/v1/cargo-upload',env.SUPABASE_URL),{
      method:'POST',redirect:'manual',headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,
        'X-Cargo-Worker-Token':env.CARGO_WORKER_TOKEN,'Content-Type':'application/json'},
      body:JSON.stringify({site_owner:owner,project_id:id,packet:{batch,bytes,sha,index,data}}),
    });
    if(!res.ok)return bad([400,403,409,413,429].includes(res.status)?res.status:502);
    const result=await res.json();
    if(index>=0)return result?.accepted===index&&result.batch===batch?{ack:{accepted:index,batch}}:bad(502);
    if(typeof result?.raw!=='string')return bad(502);
    const raw=new TextEncoder().encode(result.raw);
    if(raw.length!==bytes||await digest(raw)!==sha)return bad(502);
    const body=JSON.parse(result.raw);
    if(!body||typeof body!=='object'||Array.isArray(body)||Object.hasOwn(body,'upload')||
       (id ? body.delta?.requestId!==batch : !body.payload&&!body.packed))return bad(400);
    return {body};
  }catch{return bad(502)}
}
