-- 02-P. Private recovery copies, independent of project cascades. Existing plans
-- are read, never updated. No RPC or application roles may access this schema.
set local lock_timeout='3s';
create schema cargo_vault;
revoke all on schema cargo_vault from public,anon,authenticated,service_role;
create table cargo_vault.plans(
 project uuid, digest bytea, body jsonb not null, primary key(project,digest)
);
create table cargo_vault.entries(
 project uuid, ordinal int check(ordinal>0), body jsonb not null, primary key(project,ordinal)
);
create table cargo_vault.snapshots(
 seq bigint generated always as identity primary key, project uuid not null,
 taken timestamptz not null default clock_timestamp(), metadata jsonb not null,
 plan bytea not null, n int not null check(n>=0), chain bytea not null, seal bytea not null,
 foreign key(project,plan) references cargo_vault.plans
);
create index on cargo_vault.snapshots(project,seq desc);
alter table cargo_vault.plans enable row level security;
alter table cargo_vault.entries enable row level security;
alter table cargo_vault.snapshots enable row level security;
revoke all on all tables in schema cargo_vault from public,anon,authenticated,service_role;
revoke all on all sequences in schema cargo_vault from public,anon,authenticated,service_role;

create function cargo_vault.capture(p public.cargo_projects) returns bigint
language plpgsql security invoker set search_path='' as $$
declare
 h cargo_split.heads%rowtype; prior cargo_vault.snapshots%rowtype;
 meta jsonb:=jsonb_build_object('id',p.id,'name',p.name,'owner',p.site_owner_id,'user',p.user_id);
 body_plan jsonb; fingerprint bytea; r record; count_entries int; acc bytea; result bigint;
begin
 select * into strict h from cargo_split.heads where project=p.id;
 body_plan:=cargo_split.read_sections(p.id,cargo_split.digest(p.payload),'plan')->'payload';
 fingerprint:=cargo_split.digest(body_plan);
 select * into prior from cargo_vault.snapshots where project=p.id order by seq desc limit 1;
 count_entries:=coalesce(prior.n,0);
 acc:=coalesce(prior.chain,cargo_split.digest('[]'::jsonb));
 if not h.native then
   perform cargo_split.read_sections(p.id,h.source_hash,'archive');
 end if;
 -- The split writer enforces an immutable archive prefix.
 for r in select ordinal,entry from cargo_split.archive where project=p.id and ordinal>count_entries order by ordinal loop
   count_entries:=count_entries+1;
   if r.ordinal<>count_entries then raise exception 'Backup archive gap'; end if;
   insert into cargo_vault.entries values(p.id,r.ordinal,r.entry);
   acc:=sha256(acc||cargo_split.digest(r.entry));
 end loop;
 if count_entries<>h.archive_count or (h.native and acc<>h.archive_hash)
 then raise exception 'Backup chain mismatch'; end if;
 if prior.metadata=meta and prior.plan=fingerprint and prior.n=count_entries then return prior.seq; end if;
 insert into cargo_vault.plans values(p.id,fingerprint,body_plan) on conflict do nothing;
 if not exists(select from cargo_vault.plans v where v.project=p.id and v.digest=fingerprint and v.body=body_plan)
 then raise exception 'Backup write mismatch'; end if;
 insert into cargo_vault.snapshots(project,metadata,plan,n,chain,seal)
 values(p.id,meta,fingerprint,count_entries,acc,sha256(cargo_split.digest(meta)||fingerprint||int4send(count_entries)||acc))
 returning seq into result;
 return result;
end $$;

create function cargo_vault.checked(snapshot_id bigint) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
 s cargo_vault.snapshots%rowtype; b jsonb; a jsonb; r record; i int:=0; acc bytea:=cargo_split.digest('[]'::jsonb);
begin
 select * into strict s from cargo_vault.snapshots where seq=snapshot_id;
 select body into strict b from cargo_vault.plans where project=s.project and digest=s.plan;
 for r in select ordinal,body from cargo_vault.entries where project=s.project and ordinal<=s.n order by ordinal loop
   i:=i+1;
   if r.ordinal<>i then raise exception 'Backup gap'; end if;
   acc:=sha256(acc||cargo_split.digest(r.body));
 end loop;
 if i<>s.n or acc<>s.chain or cargo_split.digest(b)<>s.plan or s.metadata->>'id' is distinct from s.project::text
 or sha256(cargo_split.digest(s.metadata)||s.plan||int4send(i)||acc)<>s.seal then
   raise exception 'Backup verification failed';
 end if;
 select coalesce(jsonb_agg(body order by ordinal),'[]') into a from cargo_vault.entries where project=s.project and ordinal<=s.n;
 return jsonb_build_object('payload',b,'archive',a);
end $$;

-- Operator-only recovery. Owner comes from the sealed metadata and cannot be
-- supplied by the caller. Never replace a list or re-grant a viewer.
create function cargo_vault.restore_copy(snapshot_id bigint, copy_name text) returns uuid
language plpgsql security invoker set search_path='' as $$
declare
 doc jsonb:=cargo_vault.checked(snapshot_id); m jsonb; ticket uuid:=gen_random_uuid();
 marker jsonb:=jsonb_build_object('version',1,'pmc',null,'aircraft',null,'storageFormat','cargo-split-ref','token',ticket);
 destination uuid;
begin
 select metadata into strict m from cargo_vault.snapshots where seq=snapshot_id;
 if trim(copy_name)=m->>'name' or copy_name is null then raise invalid_parameter_value; end if;
 insert into cargo_split.handoff(token,project,plan,additions)
   values(ticket,null,doc->'payload',doc->'archive');
 insert into public.cargo_projects(user_id,site_owner_id,name,payload)
   values((m->>'user')::uuid,m->>'owner',trim(copy_name),marker) returning id into destination;
 if cargo_split.read_sections(destination,cargo_split.digest(marker),'edit') is distinct from doc
 then raise exception 'Recovery readback mismatch'; end if;
 return destination;
end $$;

create function cargo_vault.after_save() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_relid<>'public.cargo_projects'::regclass or tg_op not in ('INSERT','UPDATE') then raise insufficient_privilege; end if;
 perform cargo_vault.capture(new);
 return new;
end $$;
revoke all on all functions in schema cargo_vault from public,anon,authenticated,service_role;
-- Alphabetically after cargo_split_on_save. Registration and initial copies
-- are committed together so no write can be missed during activation.
create trigger cargo_vault_after_save after insert or update of payload,name,site_owner_id,user_id
 on public.cargo_projects for each row execute function cargo_vault.after_save();
do $seed$
declare p public.cargo_projects%rowtype; k bigint;
begin
 for p in select * from public.cargo_projects order by id loop
   k:=cargo_vault.capture(p);
   if cargo_vault.checked(k) is distinct from cargo_split.read_sections(p.id,cargo_split.digest(p.payload),'edit')
   then raise exception 'Initial backup mismatch'; end if;
 end loop;
end $seed$;
