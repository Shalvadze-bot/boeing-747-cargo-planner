// One origin-authenticated Sites request is bound to the Worker identity.
// Never forward browser-supplied credentials or return staged data to clients.
Deno.serve(async (req: Request) => {
  const reply=(data: unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
  if(req.method!=="POST")return reply({},405);
  const worker_token=req.headers.get("X-Cargo-Worker-Token")??"";
  if(!/^[a-f0-9]{64}$/.test(worker_token))return reply({},401);
  const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),url=Deno.env.get("SUPABASE_URL");
  if(!key||!url)return reply({},503);
  try{
    const raw=await req.text();
    if(new TextEncoder().encode(raw).length>660000)return reply({},413);
    const {site_owner,project_id,packet}=JSON.parse(raw);
    const res=await fetch(new URL("/rest/v1/rpc/cargo_upload_part",url),{
      method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},
      body:JSON.stringify({worker_token,site_owner,project_id,packet}),
    });
    const data=await res.json();
    if(!res.ok)return reply({},data?.code==="42501"?403:String(data?.code).startsWith("22")?400:502);
    if(data?.conflict)return reply({},409);
    if(data?.busy)return reply({},429);
    return reply(data);
  }catch{return reply({},502)}
});
