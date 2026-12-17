-- Additive, reversible AUTH registry; original cargo records never updated.
begin;
create schema cargo_auth_private;
revoke all on schema cargo_auth_private from public, anon, authenticated;
create table cargo_auth_private.members (
 email text primary key check (email=lower(trim(email))),
 auth_id uuid unique references auth.users(id) on delete restrict,
 site_owner text not null unique,
 role text not null check (role in ('admin','subscriber')),
 enabled boolean not null default true,
 created_at timestamptz not null default now()
);
alter table cargo_auth_private.members enable row level security;
revoke all on cargo_auth_private.members from public,anon,authenticated;
-- Resolve the known owners from the audited baseline, never rewrite ownership.
do $$
declare a text; b text;
begin
 select min(site_owner_id) into a from public.cargo_projects where left(md5(site_owner_id),8)='4b5e510c';
 select min(site_owner_id) into b from public.cargo_projects where left(md5(site_owner_id),8)='1e0ed8a9';
 if a is null or b is null or a=b or
 (select count(*) from public.cargo_projects where site_owner_id=a)<>8 or
 (select count(*) from public.cargo_projects where site_owner_id=b)<>3 or
 (select count(*) from public.cargo_projects)<>11 then
 raise exception 'Baseline mismatch'; end if;
 insert into cargo_auth_private.members(email,site_owner,role) values
 (current_setting('cargo.primary_admin_email'),a,'admin'),(current_setting('cargo.secondary_admin_email'),b,'admin');
end $$;
-- Definer needed only for private registry access. Requires BOTH authenticated
-- user and existing worker secret; no email/owner/role accepted from client.
create function public.cargo_auth_session(worker_token text, action text default 'session', target_email text default null, target_enabled boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u auth.users%rowtype; m cargo_auth_private.members%rowtype;
begin
 if auth.uid() is null or worker_token is null or not exists (
 select 1 from cargo_sites_private.worker_credential where token_digest=extensions.digest(worker_token,'sha256'))
 then raise insufficient_privilege; end if;
 select * into u from auth.users where id=auth.uid() and email_confirmed_at is not null and email is not null
 and coalesce(is_anonymous,false)=false;
 if u.id is null then raise insufficient_privilege; end if;
 select * into m from cargo_auth_private.members where email=lower(u.email) and enabled
 and (auth_id is null or auth_id=u.id) for update;
 if m.email is null then raise insufficient_privilege; end if;
 if m.auth_id is null then
 update cargo_auth_private.members set auth_id=u.id where email=m.email returning * into m;
 end if;
 if action='session' then
 return jsonb_build_object('id',u.id,'email',m.email,'owner',m.site_owner,'role',m.role);
 end if;
 if m.role<>'admin' then raise insufficient_privilege; end if;
 if action='members' then
 return coalesce((select jsonb_agg(jsonb_build_object('email',email,'role',role,'enabled',enabled,'linked',auth_id is not null) order by email) from cargo_auth_private.members),'[]'::jsonb);
 elsif action='subscriber' then
 if target_email is null or lower(trim(target_email)) !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' or length(target_email)>254 or target_enabled is null then
 raise invalid_parameter_value; end if;
 insert into cargo_auth_private.members(email,site_owner,role,enabled)
 values(lower(trim(target_email)),'supabase:'||gen_random_uuid()::text,'subscriber',target_enabled)
 on conflict (email) do update set enabled=excluded.enabled where cargo_auth_private.members.role='subscriber';
 if not found then raise insufficient_privilege; end if;
 return jsonb_build_object('ok',true);
 end if;
 raise invalid_parameter_value;
end $$;
revoke all on function public.cargo_auth_session(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.cargo_auth_session(text,text,text,boolean) to authenticated;
commit;
