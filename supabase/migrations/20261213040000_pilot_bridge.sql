-- Apply only after separate hosted acceptance. An empty pilot registry is inactive.
create schema cargo_pilot;
revoke all on schema cargo_pilot from public,anon,authenticated;
grant usage on schema cargo_pilot to service_role;
create table cargo_pilot.targets(
 project uuid primary key references public.cargo_projects(id) on delete cascade,
 enabled boolean not null default false, head bigint not null default 0 check(head>=0)
);
create table cargo_pilot.revisions(
 project uuid references cargo_pilot.targets on delete cascade, rev bigint check(rev>0),
 source_stamp timestamptz not null, source_hash bytea not null, request_id uuid not null, request_hash text not null check(request_hash~'^[0-9a-f]{64}$'),
 receipt jsonb not null, primary key(project,rev), unique(project,request_id)
);
create table cargo_pilot.parts(
 project uuid references cargo_pilot.targets on delete cascade, kind text, digest bytea, item jsonb not null,
 primary key(project,kind,digest), check(jsonb_typeof(item)='object'),check(digest=sha256(convert_to(item::text,'UTF8')))
);
create table cargo_pilot.links(
 project uuid,rev bigint,kind text,ordinal int check(ordinal>0),digest bytea not null,
 primary key(project,rev,kind,ordinal),
 foreign key(project,rev) references cargo_pilot.revisions on delete cascade,
 foreign key(project,kind,digest) references cargo_pilot.parts on delete cascade
);
create index on cargo_pilot.links(project,kind,digest);
alter table cargo_pilot.targets enable row level security;
alter table cargo_pilot.revisions enable row level security;
alter table cargo_pilot.parts enable row level security;
alter table cargo_pilot.links enable row level security;
revoke all on all tables in schema cargo_pilot from public,anon,authenticated,service_role;
grant select on all tables in schema cargo_pilot to service_role;
grant update(head) on cargo_pilot.targets to service_role;
grant insert on cargo_pilot.parts,cargo_pilot.revisions,cargo_pilot.links to service_role;

create function public.cargo_sites_pilot_request(
 worker_token text, operation text, site_owner text, site_email text, actor_name text,
 project_id uuid, project_name text, project_payload jsonb, expected_updated_at timestamptz, member_email text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 doc jsonb; stage jsonb; result jsonb; saved jsonb;
 prior cargo_pilot.revisions%rowtype; v bigint; on_pilot boolean; stamp timestamptz;
 req uuid; proof text; section text; blob jsonb; dt jsonb;
 sections constant text[]:=array['plan_revisions','profile_refs','manifest_rows','pieces','plan_settings','anchors','pallets',
 'placements','piece_supports','pallet_contacts','piece_states','aircraft_cargo','aircraft_evidence','slot_assignments',
 'slot_locks','history_entries','history_links','recovery_entries','fragments'];
begin
 if operation is null or operation not in ('pilot_read','pilot_write') or project_id is null then raise invalid_parameter_value; end if;
 -- Check the same Worker token and account binding as V51 before any pilot lookup.
 doc:=public.cargo_sites_activity_request(worker_token,'read',site_owner,site_email,actor_name,project_id,null,null,null,null);
 if doc->>'notFound'='true' or doc->>'forbidden'='true' then return doc; end if;
 if (doc->>'can_edit') is distinct from 'true' then
   if operation='pilot_write' or project_payload ? 'requestId' then return '{"forbidden":true}'; end if;
   return doc||'{"rev":0,"enabled":false}'::jsonb;
 end if;
 if operation='pilot_write' then
   select head,enabled into v,on_pilot from cargo_pilot.targets where project=project_id for update;
 else
   select head,enabled into v,on_pilot from cargo_pilot.targets where project=project_id;
 end if;
 if on_pilot is not true then
   if operation='pilot_write' or project_payload ? 'requestId' then return '{"conflict":true}'; end if;
   return doc||'{"rev":0,"enabled":false}'::jsonb;
 end if;
 -- Refresh after waiting for another writer. V51's save performs the final time comparison under lock.
 doc:=public.cargo_sites_activity_request(worker_token,'read',site_owner,site_email,actor_name,project_id,null,null,null,null);
 if (doc->>'can_edit') is distinct from 'true' then return '{"notFound":true}'; end if;
 stamp:=(doc->>'updated_at')::timestamptz;
 req:=(project_payload->>'requestId')::uuid; proof:=project_payload->>'requestHash';
 if req is not null then
   select * into prior from cargo_pilot.revisions where project=project_id and request_id=req;
   if found then
     if proof is distinct from prior.request_hash then return '{"conflict":true}'; end if;
     return prior.receipt;
   end if;
 end if;
 if operation='pilot_read' then
   if v>0 then
     select * into strict prior from cargo_pilot.revisions where project=project_id and rev=v;
     if prior.source_stamp=stamp and prior.source_hash=sha256(convert_to((doc->'payload')::text,'UTF8')) then
       select jsonb_object_agg(k,coalesce(items,'[]')) into stage from unnest(sections) k
       left join lateral (
        select jsonb_agg(case when l.kind in ('history_entries','recovery_entries','fragments') then p.item else p.item||jsonb_build_object('rev',l.rev) end order by l.ordinal) items from cargo_pilot.links l join cargo_pilot.parts p using(project,kind,digest)
        where l.project=project_id and l.rev=v and l.kind=k
       ) a on true;
       doc:=doc||jsonb_build_object('rows',stage);
     end if;
   end if;
   return doc||jsonb_build_object('rev',v,'enabled',true);
 end if;
 if req is null or proof is null or (project_payload->>'base')::bigint is distinct from v
   or (project_payload->>'expected')::timestamptz is distinct from stamp then return '{"conflict":true}'; end if;
 stage:=project_payload->'rows'; saved:=project_payload->'stored';
 if jsonb_typeof(saved) is distinct from 'object' or jsonb_typeof(stage) is distinct from 'object'
    or not stage ?& sections or (stage-sections)<>'{}'::jsonb
    or jsonb_array_length(stage->'plan_revisions')<>1 then raise invalid_parameter_value; end if;
 v:=v+1;
 foreach section in array sections loop
   if jsonb_typeof(stage->section) is distinct from 'array' then raise invalid_parameter_value; end if;
   for blob in select value from jsonb_array_elements(stage->section) loop
     if (blob->>'project_id')::uuid is distinct from project_id or
       (section not in ('history_entries','recovery_entries','fragments') and (blob->>'rev')::bigint is distinct from v)
       or (section in ('history_entries','recovery_entries','fragments') and blob ? 'rev') then raise invalid_parameter_value; end if;
   end loop;
 end loop;
 result:=public.cargo_sites_activity_request(worker_token,'save',site_owner,site_email,actor_name,project_id,null,saved,stamp,null);
 if result->>'updated_at' is null then return result; end if;
 dt:=jsonb_build_object('updated_at',result->'updated_at','receipt',jsonb_build_object(
    'project',project_id,'rev',v,'stamp',v::text||'|'||(result->>'updated_at'),'updated_at',result->'updated_at','requestId',req));
 insert into cargo_pilot.revisions values(project_id,v,(result->>'updated_at')::timestamptz,
   sha256(convert_to(saved::text,'UTF8')),req,proof,dt);
 -- Strip the revision from stored rows. Reattach it on read, allowing unchanged pieces to share content.
 insert into cargo_pilot.parts
 select distinct project_id,k,sha256(convert_to((item-'rev')::text,'UTF8')),item-'rev'
 from jsonb_each(stage) e(k,items) cross join lateral jsonb_array_elements(items) a(item)
 on conflict do nothing;
 insert into cargo_pilot.links
 select project_id,v,k,pos,sha256(convert_to((item-'rev')::text,'UTF8'))
 from jsonb_each(stage) e(k,items) cross join lateral jsonb_array_elements(items) with ordinality a(item,pos);
 update cargo_pilot.targets set head=v where project=project_id;
 return dt;
end $$;
revoke all on function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text) from public,anon,authenticated;
grant execute on function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text) to service_role;
