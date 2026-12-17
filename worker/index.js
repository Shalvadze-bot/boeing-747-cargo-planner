import {receivePart} from './receive-part.mjs';
import {CLOUD_HISTORY_BYTES,byteSize} from '../src/persistence/multipart.mjs';
import {compactJson} from '../src/persistence/compact-json.mjs';
import {serveProfile} from './profile-route.mjs';
import {pilotBridge} from './pilot/bridge.mjs';
import {expandJson} from '../src/persistence/compact-json.mjs';
import {delta} from '../src/persistence/incremental.mjs';
import {collectSections,openCloudRecord,storeCloudRecord} from '../src/persistence/cloud-record.mjs';
import {authRoute,authorizedRequest} from './auth.mjs';

const projectsPath = "/api/projects";
const maxBodyBytes = 2_000_000;

function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

function displayName(request, email) {
  let name = request.headers.get('oai-authenticated-user-full-name') ?? '';
  if (request.headers.get('oai-authenticated-user-full-name-encoding') === 'percent-encoded-utf-8') {
    try { name = decodeURIComponent(name); } catch { name = ''; }
  }
  return (name.trim() || email.split('@')[0]).slice(0, 100);
}

async function handleProjects(request, url, env) {
  const owner = request.headers.get("oai-authenticated-user-id");
  const email = request.headers.get("oai-authenticated-user-email");
  if (!owner || !email) return reply({ error: "ChatGPT oturumu gerekiyor." }, 401);
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.CARGO_WORKER_TOKEN) {
    return reply({ error: "Bulut kaydı şu anda kullanılamıyor." }, 503);
  }

  const id = url.pathname === projectsPath ? null : url.pathname.slice(projectsPath.length + 1);
  if (id !== null && !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
    return reply({ error: "Yük listesi bulunamadı." }, 404);
  }

  let operation;
  let input = {};
  const members = id && url.searchParams.has('members');
  if (request.method === "GET") {
    operation = members ? 'members' : id ? (url.searchParams.has('version') ? 'version' : 'read') : 'list';
  } else {
    if (request.headers.get("Origin") !== url.origin) return reply({ error: "Geçersiz istek." }, 403);
    if (request.method === "DELETE" && id) {
      operation = "delete";
    } else if (request.method === 'POST' && id && url.searchParams.has('presence')) {
      operation = 'presence';
    } else if ((request.method === 'POST' && (!id || members)) || (request.method === 'PATCH' && id)) {
      if (!request.headers.get("Content-Type")?.startsWith("application/json")) {
        return reply({ error: "Geçersiz veri biçimi." }, 415);
      }
      try {
        const raw = await request.text();
        if (new TextEncoder().encode(raw).length > maxBodyBytes) {
          return reply({ error: "Yük listesi verisi çok büyük." }, 413);
        }
        input = JSON.parse(raw);
        if(input?.upload){
          if(members||url.search||Object.keys(input).length!==1||env.CARGO_NATIVE_WRITES!=='on'||
             env.CARGO_SAVE_SCOPE!=='all'||env.CARGO_SPLIT_READS!=='on')return reply({error:'Geçersiz aktarım.'},400);
          const part=await receivePart(input.upload,env,owner,id);
          if(part.status)return reply({error:'Parçalı kayıt tamamlanamadı. Önceki kayıt korundu.'},part.status);
          if(part.ack)return reply(part.ack);
          input=part.body;
        }
        if (input?.packed) input = {name:input.name,...expandJson(input.packed)};
        if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid body");
      } catch {
        return reply({ error: "Yük listesi bilgileri okunamadı." }, 400);
      }
      if (members) {
        if (request.method !== 'POST' || !['grant', 'revoke'].includes(input.action) || typeof input.email !== 'string') {
          return reply({ error: 'Geçersiz erişim isteği.' }, 400);
        }
        operation = input.action;
      } else {
        operation = !id ? 'create' : Object.hasOwn(input,'delta') ? 'incremental' : Object.hasOwn(input, 'payload') ? 'save' : 'rename';
      }
    } else {
      return reply({ error: "Geçersiz işlem." }, 405);
    }
  }

  try {
    // The server controls rollout. Clearing the scope restores single-list routing.
    const allLists = env.CARGO_SAVE_SCOPE === 'all';
    const native = env.CARGO_NATIVE_WRITES === 'on';
    const compatibility = env.CARGO_NATIVE_WRITES === 'compat';
    const partitioned = native || compatibility;
    if(partitioned && (!allLists || env.CARGO_SPLIT_READS!=='on'))return reply({error:'Kayıt yapılandırması eksik.'},503);
    const pilot = !!id && (allLists || (!env.CARGO_SAVE_SCOPE && id === env.CARGO_PILOT_PROJECT));
    if(operation==='incremental'&&(!pilot || Object.keys(input).length!==1 || !input.delta))
      return reply({error:'Kayıt sürümü değişti. Yerel plan korundu.'},409);
    const gateway = async (op, payload = input.payload) => fetch(new URL(op==='pilot_read'||op==='pilot_write' ? "/functions/v1/cargo-pilot" : "/functions/v1/cargo-sites", env.SUPABASE_URL), {
      method: "POST",
      headers: {apikey:env.SUPABASE_PUBLISHABLE_KEY,"X-Cargo-Worker-Token":env.CARGO_WORKER_TOKEN,"Content-Type":"application/json"},
      body:JSON.stringify({owner,email,id,operation:op,name:input.name,activity:true,
        actor:displayName(request,email),member:input.email,payload,expected:input.expected}),
    });
    if(partitioned && operation==='save'){
      // Old tabs submit whole plans. Check the same version and permissions
      // before converting to a delta. Never interpret a reference as a plan.
      const current=await pilotBridge({id,gateway,split:true,native,compatibility,writing:false});
      if(current.status!==200)return reply(current.data,current.status);
      const d=current.data;
      if(!d.can_edit)return reply({error:'Bu işlem liste sahibine açık.'},403);
      if(!d.pilot||input.expected!==d.updated_at)return reply({error:'Kayıt sürümü değişti.'},409);
      const body=delta({...d.pilot,payload:d.payload},input.payload,input.historyArchive);
      const saved=await pilotBridge({id,gateway,split:true,native,compatibility,body,writing:true});
      return reply(saved.data,saved.status);
    }
    if(pilot && (operation==='read'||operation==='incremental')){
      const result=await pilotBridge({id,gateway,native,compatibility,split:env.CARGO_SPLIT_READS==='on',archive:url.searchParams.has('archive'),
        body:input.delta,writing:operation==='incremental'});
      return reply(result.data,result.status);
    }
    const createNative=partitioned && operation==='create';
    if (createNative){
      if(native&&input.payload?.optimizationHistory&&byteSize(compactJson(input.payload.optimizationHistory))>CLOUD_HISTORY_BYTES)
        return reply({error:'Geçmiş kapasitesi aşıldı.'},413);
      const sections=collectSections(null,input.payload,input.historyArchive);
      input.payload={writeMode:'create',sections};
    } else if (operation === 'save' || operation === 'create') {
      let previous = null;
      if (operation === 'save') {
        const probe = await gateway('read', undefined);
        if (!probe.ok) return reply({error:'Yük listesi açılamadı.'},[403,404].includes(probe.status)?probe.status:502);
        const current = await probe.json();
        if (current.can_edit !== true) return reply({error:'Bu işlem liste sahibine açık.'},403);
        if (current.updated_at !== input.expected) return reply({error:'Yük listesi başka cihazda güncellendi.'},409);
        previous = current.payload;
      }
      input.payload = storeCloudRecord(previous,input.payload,input.historyArchive);
      // Existing Edge Function / SQL limits remain in force, with room for identity metadata.
      if (new TextEncoder().encode(JSON.stringify(input.payload)).length > 1_900_000)
        return reply({error:'Arşiv kapasitesi aşıldı. Önceki kayıt korundu.'},413);
    }
    const result = await gateway(createNative?'pilot_write':operation);
    const data = await result.json();
    if(result.ok && ['read','create'].includes(operation) && data.payload) {
      const record=openCloudRecord(data.payload);
      if(url.searchParams.has('archive')) {
        if(data.can_edit!==true)return reply({error:'Bu işlem liste sahibine açık.'},403);
        return reply({id:data.id,updated_at:data.updated_at,archive:record.archive});
      }
      data.payload=record.payload;
      // The insert trigger creates revision zero in the same transaction.
      if (allLists && operation === 'create' && data.can_edit === true) {
        data.pilot = {rev:0, stamp:'0|' + data.updated_at};
      }
    }
    if (!result.ok && ![400, 403, 404, 409, 413].includes(result.status)) {
      return reply({ error: "Supabase bağlantısı şu anda kullanılamıyor." }, 502);
    }
    if (!result.ok && typeof data?.error === "string") {
      data.error = data.error.replace(/^Projeler /, "Yük listeleri ")
        .replace(/^Proje /, "Yük listesi ").replace("proje sahibine", "liste sahibine");
    }
    if(operation==='list' && result.ok && url.searchParams.get('pilot')==='02h'){
      const target=data.find(x=>x.id===env.CARGO_PILOT_PROJECT && x.can_edit===true);
      return reply({projects:target?[target]:[]});
    }
    return reply(operation === "list" && result.ok ? { projects: data } : data, result.status);
  } catch (error) {
    if([400,413].includes(error.status))return reply({error:error.message},error.status);
    return reply({ error: "Supabase bağlantısı kurulamadı." }, 502);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if(url.pathname.startsWith('/api/auth/')) return authRoute(request,env);
    if (url.pathname.startsWith('/api/technical-profiles/')) {
      if(env.CARGO_AUTH_MODE==='on'){
        const verified=await authorizedRequest(request,env);
        if(verified instanceof Response){
          // Guests receive only the pinned bundled public research profile.
          if(request.method==='GET'&&!url.search&&url.pathname==='/api/technical-profiles/a330f-curved-v36/1')
            return reply({source:'offline'});
          return verified;
        }
        return serveProfile(verified,env);
      }
      return serveProfile(request,env);
    }
    if (url.pathname === projectsPath || url.pathname.startsWith(`${projectsPath}/`)) {
      const verified=await authorizedRequest(request,env);
      if(verified instanceof Response)return verified;
      return handleProjects(verified, url, env);
    }
    if(url.pathname.startsWith("/api/"))return reply({error:"Bulunamadı."},404);
    const response = await env.ASSETS.fetch(request);
    // Tabs opened in V87–89 request the retired module by its old hash.
    // Only recover the known worker paths with the same input protocol.
    if(response.status===404 && request.method==='GET' &&
       /^\/assets\/profile-worker-(?:CHRp3s48|D5PNpeFA|66dkIB3F)\.js$/.test(url.pathname)){
      const replacement=new URL('/assets/cargo-calculation-v1.js',url);
      return env.ASSETS.fetch(new Request(replacement,request));
    }
    const acceptsHtml = request.headers.get("accept")?.includes("text/html");

    if (response.status !== 404 || !acceptsHtml || !["GET", "HEAD"].includes(request.method)) {
      return response;
    }

    const indexUrl = new URL(request.url);
    indexUrl.pathname = "/index.html";
    indexUrl.search = "";
    return env.ASSETS.fetch(new Request(indexUrl, request));
  },
};
