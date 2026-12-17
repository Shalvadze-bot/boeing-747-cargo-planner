-- V71 additive OTP enrollment. No cargo ownership or plan rows are changed.
begin;
alter table cargo_auth_private.members add column otp_pending boolean not null default false;
update cargo_auth_private.members set otp_pending=true
where email=current_setting('cargo.secondary_admin_email') and role='admin' and not enabled and auth_id is null
and (select count(*) from public.cargo_projects p where p.site_owner_id=members.site_owner)=3;
create table cargo_auth_private.otp_challenges(
 email text primary key references cargo_auth_private.members(email) on delete cascade,
 challenge uuid not null unique,
 sent_at timestamptz not null,
 expires_at timestamptz not null,
 attempts integer not null default 0 check(attempts between 0 and 5),
 consumed boolean not null default false
);
create table cargo_auth_private.otp_sessions(
 session_id uuid primary key,
 auth_id uuid not null references auth.users(id) on delete cascade,
 issued_at timestamptz not null default now(),
 expires_at timestamptz not null
);
alter table cargo_auth_private.otp_challenges enable row level security;
alter table cargo_auth_private.otp_sessions enable row level security;
revoke all on cargo_auth_private.otp_challenges,cargo_auth_private.otp_sessions from public,anon,authenticated;
-- Separate non-exposed namespace: only the worker-secret protected guard is
-- callable by the anonymous REST wrapper; the session RPC requires auth.uid.
create schema cargo_otp_api_private;
revoke all on schema cargo_otp_api_private from public,anon,authenticated;
grant usage on schema cargo_otp_api_private to anon,authenticated;
create function cargo_otp_api_private.guard(worker_token text, action text, target_email text, challenge_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare address text:=lower(trim(target_email)); stamp timestamptz:=clock_timestamp();
begin
 if worker_token is null or not exists(select 1 from cargo_sites_private.worker_credential where token_digest=extensions.digest(worker_token,'sha256')) then raise insufficient_privilege; end if;
 if challenge_id is null or address is null or length(address)>254 then return false; end if;
 if not exists(select 1 from cargo_auth_private.members where email=address and (enabled or otp_pending)) then return false; end if;
 if action='begin' then
   insert into cargo_auth_private.otp_challenges as c(email,challenge,sent_at,expires_at)
   values(address,challenge_id,stamp,stamp+interval '10 minutes')
   on conflict(email) do update set challenge=excluded.challenge,sent_at=excluded.sent_at,expires_at=excluded.expires_at,attempts=0,consumed=false
   where c.sent_at<=stamp-interval '60 seconds';
   return found;
 elsif action='attempt' then
   update cargo_auth_private.otp_challenges set attempts=attempts+1 where email=address and challenge=challenge_id and expires_at>stamp and not consumed and attempts<5;
   return found;
 end if;
 return false;
end $$;
revoke all on function cargo_otp_api_private.guard(text,text,text,uuid) from public,anon,authenticated;
grant execute on function cargo_otp_api_private.guard(text,text,text,uuid) to anon,authenticated;
create function public.cargo_auth_otp_guard(worker_token text, action text, target_email text, challenge_id uuid)
returns boolean language sql security invoker set search_path='' as $$ select cargo_otp_api_private.guard($1,$2,$3,$4) $$;
revoke all on function public.cargo_auth_otp_guard(text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.cargo_auth_otp_guard(text,text,text,uuid) to anon,authenticated;
create function cargo_otp_api_private.session(worker_token text, action text, target_email text, target_enabled boolean, challenge_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u auth.users%rowtype; m cargo_auth_private.members%rowtype; sid uuid;
begin
 if auth.uid() is null or worker_token is null or not exists(select 1 from cargo_sites_private.worker_credential where token_digest=extensions.digest(worker_token,'sha256')) then raise insufficient_privilege; end if;
 select s.id into sid from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now());
 if sid is null then raise insufficient_privilege; end if;
 select * into u from auth.users where id=auth.uid() and email_confirmed_at is not null and email is not null and not coalesce(is_anonymous,false);
 if u.id is null then raise insufficient_privilege; end if;
 if action='complete' then
   -- Only the trusted worker calls this after Supabase verifies the actual code.
   select * into m from cargo_auth_private.members where email=lower(u.email) and (enabled or otp_pending) and (auth_id is null or auth_id=u.id) for update;
   if m.email is null then raise insufficient_privilege; end if;
   update cargo_auth_private.otp_challenges set consumed=true where email=m.email and challenge=challenge_id and not consumed and attempts between 1 and 5 and expires_at>clock_timestamp();
   if not found then raise insufficient_privilege; end if;
   update cargo_auth_private.members set auth_id=u.id,enabled=true,otp_pending=false where email=m.email;
   insert into cargo_auth_private.otp_sessions(session_id,auth_id,expires_at) values(sid,u.id,now()+interval '1 hour');
   delete from cargo_auth_private.otp_sessions where auth_id=u.id and expires_at<=now();
   return cargo_auth_api_private.cargo_auth_session(worker_token,'session',null,true);
 end if;
 if not exists(select 1 from cargo_auth_private.otp_sessions where session_id=sid and auth_id=u.id and expires_at>now()) then raise insufficient_privilege; end if;
 if action not in ('session','members','subscriber') then raise insufficient_privilege; end if;
 return cargo_auth_api_private.cargo_auth_session(worker_token,action,target_email,target_enabled);
end $$;
revoke all on function cargo_otp_api_private.session(text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function cargo_otp_api_private.session(text,text,text,boolean,uuid) to authenticated;
create function public.cargo_auth_otp_session(worker_token text,action text default 'session',target_email text default null,target_enabled boolean default true,challenge_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$ select cargo_otp_api_private.session($1,$2,$3,$4,$5) $$;
revoke all on function public.cargo_auth_otp_session(text,text,text,boolean,uuid) from public,anon,authenticated;
grant execute on function public.cargo_auth_otp_session(text,text,text,boolean,uuid) to authenticated;
commit;
