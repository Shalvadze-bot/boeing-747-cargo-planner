export const PART_BYTES=480_000;
export const SINGLE_BYTES=800_000;
export const MAX_UPLOAD_BYTES=3_600_000;
export const CLOUD_HISTORY_BYTES=2_200_000;
const encoder=new TextEncoder();
export const byteSize=value=>encoder.encode(JSON.stringify(value)).length;
export async function digest(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
    b=>b.toString(16).padStart(2,'0')).join('');
}
function base64(bytes){
  let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}
export function checkSize(body){
  if(byteSize(body)>MAX_UPLOAD_BYTES)throw Object.assign(new Error('Kayıt aktarım kapasitesini aşıyor. Yerel plan korundu.'),{status:413});
}
// The original delta and request ID stay in the tab's durable outbox.
// Resend identical parts on retry. Only the final request can run a save.
export async function submitPlan(request,path,method,body,guard=()=>{}){
  const bytes=encoder.encode(JSON.stringify(body));
  if(bytes.length<=SINGLE_BYTES)return request(path,{method,body});
  checkSize(body);
  const ticket={batch:body.delta?.requestId??crypto.randomUUID(),bytes:bytes.length,sha:await digest(bytes)};
  const send=async(index,data)=>{
    guard();
    return request(path,{method,body:{upload:{...ticket,index,...(data?{data}:{})}}});
  };
  for(let i=0,offset=0;offset<bytes.length;i++,offset+=PART_BYTES){
    const part=await send(i,base64(bytes.subarray(offset,offset+PART_BYTES)));
    if(part?.batch!==ticket.batch||part.accepted!==i)throw Error('Kayıt parçası doğrulanamadı.');
  }
  return send(-1);
}
