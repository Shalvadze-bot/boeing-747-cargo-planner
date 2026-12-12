-- Temporary staging only. No access to writers or project tables from the browser.
set local lock_timeout='3s';
create schema cargo_upload;
revoke all on schema cargo_upload from public,anon,authenticated,service_role;
create table cargo_upload.parts (
 principal text not null, batch uuid not null, project uuid, digest text not null,
 total int not null, idx int not null, fragment bytea not null, expires timestamptz not null,
 primary key(principal,batch,idx)
);
create index on cargo_upload.parts(expires);
alter table cargo_upload.parts enable row level security;
revoke all on cargo_upload.parts from public,anon,authenticated,service_role;

create function cargo_upload.stage(worker_token text, site_owner text, project_id uuid, packet jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 ident uuid:=(packet->>'batch')::uuid; sha text:=packet->>'sha';
 bytes int:=(packet->>'bytes')::int; part int:=(packet->>'index')::int;
 data bytea; n int; width constant int:=480000;
begin
 if worker_token is null or worker_token !~ '^[0-9a-f]{64}$' or site_owner is null
 or length(site_owner) not between 1 and 255 or not exists(
 select from cargo_sites_private.worker_credential w where w.token_digest=extensions.digest(worker_token,'sha256'))
 then raise insufficient_privilege; end if;
 if project_id is not null and not exists(
   select from public.cargo_projects p where p.id=project_id and
   (p.site_owner_id=site_owner or p.user_id=(select l.legacy_user from cargo_sites_private.account_links l
     where l.site_owner=stage.site_owner))) then raise insufficient_privilege; end if;
 if ident is null or sha is null or sha !~ '^[0-9a-f]{64}$' or bytes is null
   or bytes not between 800001 and 3600000 or part is null
   or part not between -1 and (bytes-1)/width then raise invalid_parameter_value; end if;
 perform pg_advisory_xact_lock(hashtextextended(site_owner,123741));
 delete from cargo_upload.parts where expires<=now();
 if exists(select from cargo_upload.parts p where p.principal=site_owner and p.batch=ident
    and (p.project is distinct from project_id or p.digest<>sha or p.total<>bytes))
 then return '{"conflict":true}'; end if;
 if part>=0 then
   data:=decode(packet->>'data','base64');
   if data is null or octet_length(data)<>least(width,bytes-part*width) then raise invalid_parameter_value; end if;
   if exists(select from cargo_upload.parts p where p.principal=site_owner and p.batch=ident
     and p.idx=part and p.fragment<>data) then return '{"conflict":true}'; end if;
   if not exists(select from cargo_upload.parts where principal=site_owner and batch=ident)
     and (select count(distinct batch) from cargo_upload.parts where principal=site_owner)>=4
     then return '{"busy":true}'; end if;
   insert into cargo_upload.parts values(site_owner,ident,project_id,sha,bytes,part,data,now()+interval '30 minutes')
     on conflict do nothing;
   return jsonb_build_object('accepted',part,'batch',ident);
 end if;
 select count(*),string_agg(fragment,''::bytea order by idx) into n,data from cargo_upload.parts
    where principal=site_owner and batch=ident;
 if n<>(bytes-1)/width+1 or octet_length(data)<>bytes or encode(sha256(data),'hex')<>sha then
   return '{"conflict":true}';
 end if;
 delete from cargo_upload.parts where principal=site_owner and batch=ident;
 return jsonb_build_object('raw',convert_from(data,'UTF8'));
end $$;
revoke all on function cargo_upload.stage(text,text,uuid,jsonb) from public,anon,authenticated,service_role;
grant usage on schema cargo_upload to service_role;
grant execute on function cargo_upload.stage(text,text,uuid,jsonb) to service_role;
create function public.cargo_upload_part(worker_token text,site_owner text,project_id uuid,packet jsonb)
returns jsonb language sql security invoker set search_path='' as $$
 select cargo_upload.stage(worker_token,site_owner,project_id,packet)
$$;
revoke all on function public.cargo_upload_part(text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.cargo_upload_part(text,text,uuid,jsonb) to service_role;
