import {endpoint,reference,catalogHash} from '../src/profiles/profile-session.mjs';
import {canonicalHash,validateProfileSnapshot} from '../src/profiles/profile-snapshot.mjs';

const respond=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const offline=()=>respond({source:'offline'});
const invalid=()=>respond({error:'Teknik profil doğrulanamadı.'},422);

export async function serveProfile(request,env){
  const url=new URL(request.url);
  if(url.pathname!==endpoint || url.search) return respond({error:'Profil bulunamadı.'},404);
  if(request.method!=='GET') return respond({error:'Salt okunur.'},405);
  if(!request.headers.get('oai-authenticated-user-id') || !request.headers.get('oai-authenticated-user-email'))
    return respond({error:'ChatGPT oturumu gerekiyor.'},401);
  if(env.CARGO_TECH_SOURCE!=='database') return offline();
  if(!env.SUPABASE_URL||!env.SUPABASE_PUBLISHABLE_KEY||!env.CARGO_WORKER_TOKEN) return invalid();
  let response;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),3500);
  try{
    response=await fetch(new URL('/functions/v1/cargo-profile',env.SUPABASE_URL),{
      method:'POST',redirect:'manual',signal:controller.signal,
      headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,'X-Cargo-Worker-Token':env.CARGO_WORKER_TOKEN},
    });
  }catch{
    console.warn('Technical catalog transport unavailable');
    return offline();
  }finally{clearTimeout(timer)}
  if([502,503,504].includes(response.status))return offline();
  if(!response.ok)return invalid();
  try{
    const {profile,catalog}=await response.json();
    if(!validateProfileSnapshot(profile,reference)||canonicalHash(catalog)!==catalogHash)return invalid();
    // Only advertise the pinned revision after validating the actual DB payload.
    // Older clients still need the full response.
    const proof={source:'database',...reference,catalogHash};
    if(request.headers.get('X-Cargo-Profile-Format')==='pinned-v1')
      return respond({...proof,format:'pinned-v1'});
    return respond({...proof,profile,catalog});
  }catch{return invalid()}
}
