-- 02-J/K. Apply in one transaction. V53's compatibility copy stays untouched.
set local lock_timeout = '3s';
create schema cargo_split;
revoke all on schema cargo_split from public,anon,authenticated,service_role;

-- The source is V53 compactJson, with ordered objects and backward dictionary
-- references. Preserve key order until the original byte count and SHA match.
create function cargo_split.expand_node(n jsonb, refs text[], depth int default 0)
returns text language plpgsql immutable strict set search_path='' as $$
declare
  kind jsonb; items jsonb; child jsonb; part text; result text; i int;
  length_used int:=2; num double precision; exponent int;
begin
  if depth>200 then raise invalid_parameter_value; end if;
  if jsonb_typeof(n)='number' then
    -- JSONB prints exponents as decimals. Restore the ECMAScript thresholds.
    num:=n::text::double precision;
    if num=0 then return '0'; end if;
    if abs(num)<1e-6 or abs(num)>=1e21 then
      return regexp_replace(num::text,'e([+-])0+','e\1');
    end if;
    return trim_scale(n::text::numeric)::text;
  end if;
  if jsonb_typeof(n) in ('null','string','boolean') then return n::text; end if;
  if jsonb_typeof(n)<>'array' or jsonb_array_length(n)<>2 then raise invalid_parameter_value; end if;
  kind:=n->0; items:=n->1;
  if kind='0'::jsonb then
    if jsonb_typeof(items)<>'number' or items::text !~ '^[0-9]+$' then raise invalid_parameter_value; end if;
    i:=items::text::int+1;
    if refs[i] is null then raise invalid_parameter_value; end if;
    return refs[i];
  end if;
  if kind not in ('1'::jsonb,'2'::jsonb) or jsonb_typeof(items)<>'array' then raise invalid_parameter_value; end if;
  result:=case when kind='1'::jsonb then '{' else '[' end;
  for child in select value from jsonb_array_elements(items) loop
    if kind='1'::jsonb then
      if jsonb_typeof(child)<>'array' or jsonb_array_length(child)<>2 or jsonb_typeof(child->0)<>'string' then
        raise invalid_parameter_value;
      end if;
      part:=(child->0)::text||':'||cargo_split.expand_node(child->1,refs,depth+1);
    else
      part:=cargo_split.expand_node(child,refs,depth+1);
    end if;
    length_used:=length_used+octet_length(part);
    if length_used>8000000 then raise invalid_parameter_value; end if;
    if octet_length(result)>1 then result:=result||','; length_used:=length_used+1; end if;
    result:=result||part;
  end loop;
  return result||case when kind='1'::jsonb then '}' else ']' end;
end $$;

create function cargo_split.unpack(stored jsonb) returns jsonb
language plpgsql immutable strict set search_path='' as $$
declare
  doc jsonb:=stored->'document'; ent jsonb; refs text[]:='{}'; decoded text; total bigint:=0;
begin
  if not stored ? 'storageFormat' then
    return jsonb_build_object('payload',stored,'archive','[]'::jsonb);
  end if;
  if stored->>'storageFormat' is distinct from 'cargo-project-record' or
     stored->'storageVersion' is distinct from '1'::jsonb then raise invalid_parameter_value; end if;
  if doc->>'format'='cargo-json-dictionary' then
    if doc->'version' is distinct from '1'::jsonb or jsonb_typeof(doc->'entries') is distinct from 'array'
      or (doc->>'bytes')::int not between 0 and 8000000 then raise invalid_parameter_value; end if;
    for ent in select value from jsonb_array_elements(doc->'entries') loop
      decoded:=cargo_split.expand_node(ent,refs);
      total:=total+octet_length(decoded);
      if total>64000000 then raise invalid_parameter_value; end if;
      refs:=array_append(refs,decoded);
    end loop;
    decoded:=cargo_split.expand_node(doc->'root',refs);
    if octet_length(decoded) is distinct from (doc->>'bytes')::int or
       encode(sha256(convert_to(to_json(decoded)::text,'UTF8')),'hex') is distinct from doc->>'digest'
    then raise exception 'Dictionary integrity mismatch' using errcode='22023'; end if;
    doc:=decoded::jsonb;
  end if;
  if jsonb_typeof(doc->'payload') is distinct from 'object' or jsonb_typeof(doc->'archive') is distinct from 'array'
    or (doc-'payload'-'archive')<>'{}'::jsonb then raise invalid_parameter_value; end if;
  return doc;
end $$;

-- V53 revisions continue to hold the original receipts and deltas. These tables
-- hold the current state for every project, including an untouched revision 0.
create table cargo_split.heads(
  project uuid primary key references public.cargo_projects(id) on delete cascade,
  source_hash bytea not null, plan_hash bytea not null, history_hash bytea not null,
  archive_hash bytea not null, archive_count int not null, legacy boolean not null
);
create table cargo_split.plan_parts(
  project uuid references cargo_split.heads on delete cascade,
  section text check(section in ('root','pmc','aircraft','slots')),
  field text, ordinal int check(ordinal>=0), item jsonb not null,
  primary key(project,section,field,ordinal)
);
create table cargo_split.history(
  project uuid references cargo_split.heads on delete cascade,
  field text, ordinal int check(ordinal>=0), item jsonb not null,
  primary key(project,field,ordinal)
);
create table cargo_split.archive(
  project uuid references cargo_split.heads on delete cascade,
  ordinal int check(ordinal>0), entry_id text not null, entry jsonb not null,
  primary key(project,ordinal), unique(project,entry_id),
  check(entry ? 'id' and entry_id=entry->>'id')
);
alter table cargo_split.heads enable row level security;
alter table cargo_split.plan_parts enable row level security;
alter table cargo_split.history enable row level security;
alter table cargo_split.archive enable row level security;
revoke all on all tables in schema cargo_split from public,anon,authenticated,service_role;

create function cargo_split.digest(v jsonb) returns bytea
language sql immutable strict set search_path='' as $$
  select sha256(convert_to(v::text,'UTF8'))
$$;

-- Zero denotes a scalar, object or an empty array. Non-empty arrays retain
-- exact ordering and duplicate values. No field is inferred from its name.
create function cargo_split.fields(obj jsonb)
returns table(field text,ordinal int,item jsonb)
language sql immutable strict set search_path='' as $$
  select k,coalesce(n,0)::int,coalesce(part,v)
  from jsonb_each(obj) f(k,v)
  left join lateral jsonb_array_elements(case when jsonb_typeof(v)='array' then v else '[]' end)
    with ordinality a(part,n) on true
$$;

create function cargo_split.read_plan(pid uuid) returns jsonb
language plpgsql stable strict set search_path='' as $$
declare sections jsonb; plan jsonb;
begin
  select jsonb_object_agg(section,obj) into sections from (
    select section,jsonb_object_agg(field,case when first_ord=0 then items->0 else items end) obj
    from (
      select section,field,min(ordinal) first_ord,jsonb_agg(item order by ordinal) items
      from cargo_split.plan_parts where project=pid group by section,field
    ) a group by section
  ) b;
  plan:=sections->'root';
  if sections ? 'pmc' then plan:=jsonb_set(plan,'{pmc}',sections->'pmc'); end if;
  if sections ? 'aircraft' then plan:=jsonb_set(plan,'{aircraft}',sections->'aircraft'); end if;
  if sections ? 'slots' then plan:=jsonb_set(plan,'{aircraft,plan}',sections->'slots'); end if;
  return plan;
end $$;

create function cargo_split.read_history(pid uuid) returns jsonb
language sql stable strict set search_path='' as $$
  select jsonb_object_agg(field,case when first_ord=0 then items->0 else items end)
  from (
    select field,min(ordinal) first_ord,jsonb_agg(item order by ordinal) items
    from cargo_split.history where project=pid group by field
  ) a
$$;

create function cargo_split.read_archive(pid uuid) returns jsonb
language sql stable strict set search_path='' as $$
  select coalesce(jsonb_agg(entry order by ordinal),'[]'::jsonb)
  from cargo_split.archive where project=pid
$$;

-- Reconstruct only the requested sections. A missing history field stays absent.
create function cargo_split.read_sections(pid uuid, source bytea, mode text) returns jsonb
language plpgsql stable strict set search_path='' as $$
declare
  h cargo_split.heads%rowtype; plan jsonb; hist jsonb; entries jsonb; result jsonb:='{}';
begin
  select * into strict h from cargo_split.heads where project=pid;
  if h.source_hash is distinct from source then raise exception 'Stale split record'; end if;
  if mode in ('plan','edit') then
    plan:=cargo_split.read_plan(pid);
    hist:=cargo_split.read_history(pid);
    if cargo_split.digest(plan) is distinct from h.plan_hash or
       cargo_split.digest(coalesce(hist,'{}')) is distinct from h.history_hash then
      raise exception 'Plan integrity mismatch';
    end if;
    if hist is not null then plan:=plan||jsonb_build_object('optimizationHistory',hist); end if;
    result:=jsonb_build_object('payload',plan);
  end if;
  if mode in ('archive','edit') then
    entries:=cargo_split.read_archive(pid);
    if jsonb_array_length(entries)<>h.archive_count or cargo_split.digest(entries) is distinct from h.archive_hash then
      raise exception 'Archive integrity mismatch';
    end if;
    result:=result||jsonb_build_object('archive',entries);
  end if;
  return result;
end $$;

create function cargo_split.sync(pid uuid, stored jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare
  doc jsonb:=cargo_split.unpack(stored); root jsonb:=doc->'payload';
  entries jsonb:=doc->'archive'; hist jsonb:='{}'; aircraft jsonb; plan_hash bytea;
  source bytea:=cargo_split.digest(stored); old cargo_split.heads%rowtype;
begin
  if root->'version' is distinct from '1'::jsonb then raise invalid_parameter_value; end if;
  select * into old from cargo_split.heads where project=pid;
  if jsonb_typeof(root->'optimizationHistory')='object' and root->'optimizationHistory'<>'{}'::jsonb then
    hist:=root->'optimizationHistory';
    root:=root-'optimizationHistory';
  end if;
  plan_hash:=cargo_split.digest(root);
  insert into cargo_split.heads values(pid,source,plan_hash,cargo_split.digest(hist),
    cargo_split.digest(entries),jsonb_array_length(entries),not stored ? 'storageFormat')
  on conflict(project) do update set source_hash=excluded.source_hash,plan_hash=excluded.plan_hash,
    history_hash=excluded.history_hash,archive_hash=excluded.archive_hash,
    archive_count=excluded.archive_count,legacy=excluded.legacy;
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
  -- Immutable prefix. Do not silently drop or reorder a previously saved entry.
  insert into cargo_split.archive
    select pid,n::int,v->>'id',v from jsonb_array_elements(entries) with ordinality a(v,n)
    where n>coalesce(old.archive_count,0);
  if cargo_split.read_sections(pid,source,'edit') is distinct from doc then
    raise exception 'Reconstructed record differs from source';
  end if;
end $$;

-- This trigger has no client-supplied identifier. It only mirrors the exact row
-- that passed the existing project RLS / signed worker write.
create function cargo_split.on_save() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_relid<>'public.cargo_projects'::regclass or tg_op not in ('INSERT','UPDATE') then
    raise insufficient_privilege;
  end if;
  if tg_op='UPDATE' and old.payload=new.payload then return new; end if;
  perform cargo_split.sync(new.id,new.payload);
  return new;
end $$;
revoke all on all functions in schema cargo_split from public,anon,authenticated,service_role;
grant usage on schema cargo_split to service_role;
grant select on all tables in schema cargo_split to service_role;
grant execute on function cargo_split.read_sections(uuid,bytea,text),
 cargo_split.read_plan(uuid),cargo_split.read_history(uuid),cargo_split.read_archive(uuid),
 cargo_split.digest(jsonb) to service_role;

-- Attach the mirror before backfill. The DDL lock prevents an old snapshot
-- winning a concurrent write. Any mismatch aborts the entire migration.
create trigger cargo_split_on_save after insert or update of payload on public.cargo_projects
  for each row execute function cargo_split.on_save();
do $$
declare rec record;
begin
  for rec in select id,payload from public.cargo_projects loop
    perform cargo_split.sync(rec.id,rec.payload);
  end loop;
end $$;

-- Keep the tested V53 gateway, including its account checks, compare-and-swap,
-- exact receipts and revision codec. The new branch is opt-in for V54 only.
alter function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text)
  set schema cargo_pilot;
create function public.cargo_sites_pilot_request(
 worker_token text, operation text, site_owner text, site_email text, actor_name text,
 project_id uuid, project_name text, project_payload jsonb, expected_updated_at timestamptz, member_email text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  mode text:=project_payload->>'readMode'; doc jsonb; blocks jsonb; enabled_now boolean; rev bigint;
begin
  if operation is distinct from 'pilot_read' or mode is null or mode='edit' then
    doc:=cargo_pilot.cargo_sites_pilot_request(worker_token,operation,site_owner,site_email,actor_name,
        project_id,project_name,project_payload,expected_updated_at,member_email);
    if operation is distinct from 'pilot_read' or mode is null or not doc ? 'payload' then return doc; end if;
  elsif mode in ('plan','archive') then
    doc:=public.cargo_sites_activity_request(worker_token,'read',site_owner,site_email,actor_name,
        project_id,null,null,null,null);
    if not doc ? 'payload' then return doc; end if;
    select t.enabled,t.head into strict enabled_now,rev from cargo_pilot.targets t where t.project=project_id;
    doc:=doc||jsonb_build_object('enabled',enabled_now and doc->'can_edit'='true'::jsonb,'rev',rev);
  else
    raise invalid_parameter_value;
  end if;
  if mode<>'plan' and doc->'can_edit' is distinct from 'true'::jsonb then
    return '{"forbidden":true}'::jsonb;
  end if;
  blocks:=cargo_split.read_sections(project_id,cargo_split.digest(doc->'payload'),mode);
  return (doc-'payload')||jsonb_build_object('sectionMode',mode,'sections',blocks,
    'legacy',not (doc->'payload') ? 'storageFormat');
end $$;
revoke all on function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text) from public,anon,authenticated;
grant execute on function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text) to service_role;
