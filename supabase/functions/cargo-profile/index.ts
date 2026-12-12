// The Sites Worker authenticates the visitor. Only the signed server
// credential is forwarded. The database verifies it before reading any rows.
Deno.serve(async (req: Request) => {
  const reply = (body: unknown,status: number) => Response.json(body,{
    status,headers:{"Cache-Control":"private, no-store"},
  });
  if (req.method !== "POST") return reply({},405);
  const worker_token = req.headers.get("X-Cargo-Worker-Token") ?? "";
  if (!/^[0-9a-f]{64}$/.test(worker_token)) return reply({},401);
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const url = Deno.env.get("SUPABASE_URL");
  if (!key || !url) return reply({},500);
  let result;
  try {
    result = await fetch(new URL("/rest/v1/rpc/cargo_technical_catalog",url),{
      method:"POST",redirect:"error",
      headers:{apikey:key,Authorization:`Bearer ${key}`,"Content-Type":"application/json"},
      body:JSON.stringify({worker_token}),
    });
  } catch { return reply({},503); }
  if ([502,503,504].includes(result.status)) return reply({},503);
  try {
    const data=await result.json();
    if (!result.ok) return reply({},data?.code==="42501"?403:422);
    return reply(data,200);
  } catch { return reply({},422); }
});
