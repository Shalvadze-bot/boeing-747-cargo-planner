-- 02-L. No backfill, no edits to users' records. New writes use the V54
-- tables. The public row carries only an opaque, transaction-bound reference.
set local lock_timeout='3s';
alter table cargo_split.heads add column native boolean not null default false;

-- The project identity, version lock and revision receipt still come from the
-- original RPC. The trigger can consume this handoff once, in this transaction.
create table cargo_split.handoff(
  token uuid primary key, tx xid8 not null default pg_current_xact_id(),
  project uuid, plan jsonb not null, additions jsonb not null
);
alter table cargo_split.handoff enable row level security;
revoke all on cargo_split.handoff from public,anon,authenticated,service_role;
grant insert(token,project,plan,additions),select(token),delete on cargo_split.handoff to service_role;

-- For native projects, adding a snapshot extends the ordered digest without
-- materializing the old archive. Full integrity checks run on archive access.
create function cargo_split.archive_chain(pid uuid) returns bytea
language plpgsql stable strict security invoker set search_path='' as $$
declare acc bytea:=cargo_split.digest('[]'::jsonb); r record; i int:=0;
begin
  for r in select ordinal,entry from cargo_split.archive where project=pid order by ordinal loop
    i:=i+1;
    if r.ordinal<>i then raise exception 'Archive gap'; end if;
    acc:=sha256(acc||cargo_split.digest(r.entry));
  end loop;
  return acc;
end $$;
revoke all on function cargo_split.archive_chain(uuid) from public,anon,authenticated;
grant execute on function cargo_split.archive_chain(uuid) to service_role;

-- Reuse V54's plan checks and legacy verification unchanged.
alter function cargo_split.read_sections(uuid,bytea,text) rename to read_sections_v54;
create function cargo_split.read_sections(pid uuid, source bytea, mode text) returns jsonb
language plpgsql stable strict security invoker set search_path='' as $$
declare
  h cargo_split.heads%rowtype; result jsonb:='{}'; entries jsonb;
begin
  select * into strict h from cargo_split.heads where project=pid;
  if not h.native or mode='plan' then
    return cargo_split.read_sections_v54(pid,source,mode);
  end if;
  if h.source_hash is distinct from source or mode not in ('archive','edit') then
    raise exception 'Stale split record';
  end if;
  if mode='edit' then result:=cargo_split.read_sections_v54(pid,source,'plan'); end if;
  entries:=cargo_split.read_archive(pid);
  if jsonb_array_length(entries)<>h.archive_count or cargo_split.archive_chain(pid)<>h.archive_hash then
    raise exception 'Archive integrity mismatch';
  end if;
  return result||jsonb_build_object('archive',entries);
end $$;
revoke all on function cargo_split.read_sections(uuid,bytea,text) from public,anon,authenticated;
grant execute on function cargo_split.read_sections(uuid,bytea,text) to service_role;

create function cargo_split.write_native(pid uuid, marker jsonb, input_plan jsonb, additions jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare
  source bytea:=cargo_split.digest(marker); old cargo_split.heads%rowtype;
  root jsonb:=input_plan; hist jsonb:='{}'; aircraft jsonb; plan_hash bytea;
  acc bytea; n int; ent jsonb; previous jsonb; key_id text;
begin
  if root->'version' is distinct from '1'::jsonb or root ? 'storageFormat'
    or not (root ?& array['aircraft','pmc']) or jsonb_typeof(root->'aircraft') not in ('null','object')
    or jsonb_typeof(root->'pmc') not in ('null','object') or jsonb_typeof(additions)<>'array'
    or (root ? 'recovery' and jsonb_typeof(root->'recovery')<>'array') then
      raise invalid_parameter_value;
  end if;
  select * into old from cargo_split.heads where project=pid for update;
  n:=coalesce(old.archive_count,0);
  if old.native then
    acc:=old.archive_hash;
  elsif old.project is not null then
    perform cargo_split.read_sections_v54(pid,old.source_hash,'archive');
    acc:=cargo_split.archive_chain(pid);
  else
    acc:=cargo_split.digest('[]'::jsonb);
  end if;
  if jsonb_typeof(root->'optimizationHistory')='object' and root->'optimizationHistory'<>'{}'::jsonb then
    hist:=root->'optimizationHistory';
    root:=root-'optimizationHistory';
  end if;
  plan_hash:=cargo_split.digest(root);
  insert into cargo_split.heads(project,source_hash,plan_hash,history_hash,archive_hash,archive_count,legacy,native)
    values(pid,source,plan_hash,cargo_split.digest(hist),acc,n,false,true)
    on conflict(project) do update set source_hash=excluded.source_hash,plan_hash=excluded.plan_hash,
      history_hash=excluded.history_hash,legacy=false,native=true;
  if plan_hash is distinct from old.plan_hash then
    delete from cargo_split.plan_parts where project=pid;
    if jsonb_typeof(root->'pmc')='object' then
      insert into cargo_split.plan_parts select pid,'pmc',f.* from cargo_split.fields(root->'pmc') f;
      root:=jsonb_set(root,'{pmc}','{}');
    end if;
    aircraft:=root->'aircraft';
    if jsonb_typeof(aircraft)='object' then
      if jsonb_typeof(aircraft->'plan')='object' then
        insert into cargo_split.plan_parts select pid,'slots',f.* from cargo_split.fields(aircraft->'plan') f;
        aircraft:=jsonb_set(aircraft,'{plan}','{}');
      end if;
      insert into cargo_split.plan_parts select pid,'aircraft',f.* from cargo_split.fields(aircraft) f;
      root:=jsonb_set(root,'{aircraft}','{}');
    end if;
    insert into cargo_split.plan_parts select pid,'root',f.* from cargo_split.fields(root) f;
  end if;
  if cargo_split.digest(hist) is distinct from old.history_hash then
    delete from cargo_split.history where project=pid;
    insert into cargo_split.history select pid,f.* from cargo_split.fields(hist) f;
  end if;
  for ent in select value from jsonb_array_elements(additions) loop
    key_id:=ent->>'id';
    if key_id is null or ent->>'kind' is null or ent->>'kind' not in ('history-snapshot','legacy-payload')
      or key_id !~ ('^'||(ent->>'kind')||':[0-9a-f]{64}$')
      or jsonb_typeof(ent->'value') is distinct from 'object' then raise invalid_parameter_value; end if;
    select entry into previous from cargo_split.archive where project=pid and entry_id=key_id;
    if found then
      if previous<>ent then raise exception 'Archive identity conflict'; end if;
      continue;
    end if;
    n:=n+1;
    insert into cargo_split.archive(project,ordinal,entry_id,entry) values(pid,n,key_id,ent);
    acc:=sha256(acc||cargo_split.digest(ent));
  end loop;
  update cargo_split.heads set archive_count=n, archive_hash=acc where project=pid;
  if cargo_split.read_sections(pid,source,'plan')->'payload' is distinct from input_plan then
    raise exception 'Native plan integrity mismatch';
  end if;
end $$;
revoke all on function cargo_split.write_native(uuid,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;

create or replace function cargo_split.on_save() returns trigger
language plpgsql security definer set search_path='' as $$
declare batch cargo_split.handoff%rowtype;
begin
  if tg_relid<>'public.cargo_projects'::regclass or tg_op not in ('INSERT','UPDATE') then
    raise insufficient_privilege;
  end if;
  if tg_op='UPDATE' and old.payload=new.payload then return new; end if;
  if new.payload->>'storageFormat'='cargo-split-ref' then
    delete from cargo_split.handoff where token=(new.payload->>'token')::uuid
      and tx=pg_current_xact_id() and ((tg_op='INSERT' and project is null) or
        (tg_op='UPDATE' and project=new.id)) returning * into strict batch;
    perform cargo_split.write_native(new.id,new.payload,batch.plan,batch.additions);
  else
    if tg_op='UPDATE' and old.payload->>'storageFormat'='cargo-split-ref' then
      raise exception 'Outdated full document write' using errcode='40001';
    end if;
    perform cargo_split.sync(new.id,new.payload);
  end if;
  return new;
end $$;
revoke all on function cargo_split.on_save() from public,anon,authenticated,service_role;

-- Retain V54's public contract. Reads and writes remain behind the Worker
-- token and the existing project-level checks, including owner-only archives.
alter function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text)
  set schema cargo_split;
create function public.cargo_sites_pilot_request(
 worker_token text, operation text, site_owner text, site_email text, actor_name text,
 project_id uuid, project_name text, project_payload jsonb, expected_updated_at timestamptz, member_email text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  mode text:=project_payload->>'readMode'; doc jsonb; blocks jsonb; marker jsonb;
  ticket uuid:=gen_random_uuid(); creating boolean:=project_payload->>'writeMode'='create';
begin
  if operation='pilot_read' and mode in ('edit','append') then
    -- V54 expects an archive array on edit. It now only needs to compute
    -- candidates. The immutable prefix stays in SQL, including on rollback.
    doc:=cargo_pilot.cargo_sites_pilot_request(worker_token,operation,site_owner,site_email,actor_name,
        project_id,project_name,project_payload,expected_updated_at,member_email);
    if not doc ? 'payload' then return doc; end if;
    if doc->'can_edit' is distinct from 'true'::jsonb then return '{"forbidden":true}'::jsonb; end if;
    blocks:=cargo_split.read_sections(project_id,cargo_split.digest(doc->'payload'),'plan');
    if mode='edit' then blocks:=blocks||'{"archive":[]}'::jsonb; end if;
    return (doc-'payload')||jsonb_build_object('sectionMode',mode,'sections',blocks,
      'legacy',not (doc->'payload') ? 'storageFormat');
  end if;
  if operation is distinct from 'pilot_write' then
    return cargo_split.cargo_sites_pilot_request(worker_token,operation,site_owner,site_email,actor_name,
      project_id,project_name,project_payload,expected_updated_at,member_email);
  end if;
  if project_payload->>'writeMode' in ('create','append') then
    blocks:=project_payload->'sections';
  else
    -- A V54 browser/worker may still be in flight. Its complete document
    -- supplies candidates, never a replacement for an existing archive.
    blocks:=cargo_split.unpack(project_payload->'stored');
  end if;
  if jsonb_typeof(blocks->'payload') is distinct from 'object' or
     jsonb_typeof(blocks->'archive') is distinct from 'array' or
     (project_id is null) is distinct from coalesce(creating,false) then raise invalid_parameter_value; end if;
  marker:=jsonb_build_object('version',1,'pmc',null,'aircraft',null,'storageFormat','cargo-split-ref','token',ticket);
  insert into cargo_split.handoff(token,project,plan,additions)
    values(ticket,project_id,blocks->'payload',blocks->'archive');
  if creating then
    doc:=public.cargo_sites_activity_request(worker_token,'create',site_owner,site_email,actor_name,
       null,project_name,marker,null,null);
    if doc ? 'payload' then doc:=jsonb_set(doc,'{payload}',blocks->'payload'); end if;
  else
    doc:=cargo_pilot.cargo_sites_pilot_request(worker_token,operation,site_owner,site_email,actor_name,
      project_id,project_name,(project_payload-'sections')||jsonb_build_object('stored',marker),
      expected_updated_at,member_email);
  end if;
  -- Rejected requests and successful retries do not fire the project trigger.
  delete from cargo_split.handoff where token=ticket;
  return doc;
end $$;
revoke all on function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text) from public,anon,authenticated;
grant execute on function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text) to service_role;
-- Only needed to accept V54 writes. Both functions are pure decoders.
grant execute on function cargo_split.unpack(jsonb),cargo_split.expand_node(jsonb,text[],int) to service_role;
