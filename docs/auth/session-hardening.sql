begin;
-- Only the already verified pre-existing owner link is bound now.
update cargo_auth_private.members m set auth_id=l.legacy_user
from cargo_sites_private.account_links l join auth.users u on u.id=l.legacy_user
where m.site_owner=l.site_owner and lower(u.email)=m.email and u.email_confirmed_at is not null;
-- Unlinked administrator stays pending until independent email verification is tested.
update cargo_auth_private.members set enabled=false where role='admin' and auth_id is null;
create schema cargo_auth_api_private;
revoke all on schema cargo_auth_api_private from public,anon,authenticated;
grant usage on schema cargo_auth_api_private to authenticated;
alter function public.cargo_auth_session(text,text,text,boolean) set schema cargo_auth_api_private;
create function public.cargo_auth_session(worker_token text, action text default 'session', target_email text default null, target_enabled boolean default true)
returns jsonb language sql security invoker set search_path='' as $$
 select cargo_auth_api_private.cargo_auth_session($1,$2,$3,$4)
$$;
revoke all on function public.cargo_auth_session(text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.cargo_auth_session(text,text,text,boolean) to authenticated;
-- Require a still-existing session. Revoked sessions cannot continue to use a JWT.
do $$
declare body text;
begin
 select pg_get_functiondef('cargo_auth_api_private.cargo_auth_session(text,text,text,boolean)'::regprocedure) into body;
 if position('if auth.uid() is null or worker_token is null' in body)=0 then raise exception 'Unexpected function source'; end if;
 body:=replace(body,'if auth.uid() is null or worker_token is null','if auth.uid() is null or not exists (select 1 from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>''session_id'' and (s.not_after is null or s.not_after>now())) or worker_token is null');
 execute body;
end $$;
commit;
