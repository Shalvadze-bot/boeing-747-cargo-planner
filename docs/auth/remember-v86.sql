-- V86: keep existing sessions and the default OTP lifetime unchanged.
alter table cargo_auth_private.otp_sessions add column remembered boolean not null default false;
CREATE OR REPLACE FUNCTION cargo_otp_api_private.session(worker_token text, action text, target_email text, target_enabled boolean, challenge_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u auth.users%rowtype; m cargo_auth_private.members%rowtype; sid uuid;
begin
 if auth.uid() is null or worker_token is null or not exists(select 1 from cargo_sites_private.worker_credential where token_digest=extensions.digest(worker_token,'sha256')) then raise insufficient_privilege; end if;
 select s.id into sid from auth.sessions s where s.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now());
 if sid is null then raise insufficient_privilege; end if;
 select * into u from auth.users where id=auth.uid() and email_confirmed_at is not null and email is not null and not coalesce(is_anonymous,false);
 if u.id is null then raise insufficient_privilege; end if;
 if action in ('complete','complete_remember') then
   -- Only the trusted worker calls this after Supabase verifies the actual code.
   select * into m from cargo_auth_private.members where email=lower(u.email) and (enabled or otp_pending) and (auth_id is null or auth_id=u.id) for update;
   if m.email is null then raise insufficient_privilege; end if;
   update cargo_auth_private.otp_challenges set consumed=true where email=m.email and challenge=challenge_id and not consumed and attempts between 1 and 5 and expires_at>clock_timestamp();
   if not found then raise insufficient_privilege; end if;
   update cargo_auth_private.members set auth_id=u.id,enabled=true,otp_pending=false where email=m.email;
   insert into cargo_auth_private.otp_sessions(session_id,auth_id,expires_at,remembered)
   values(sid,u.id,now()+case when action='complete_remember' then interval '365 days' else interval '1 hour' end,action='complete_remember');
   delete from cargo_auth_private.otp_sessions where auth_id=u.id and expires_at<=now();
   return cargo_auth_api_private.cargo_auth_session(worker_token,'session',null,true);
 end if;
 if not exists(select 1 from cargo_auth_private.otp_sessions where session_id=sid and auth_id=u.id and expires_at>now()) then raise insufficient_privilege; end if;
 if action='logout' then
   delete from cargo_auth_private.otp_sessions where session_id=sid and auth_id=u.id;
   return jsonb_build_object('ok',true);
 end if;
 if action='renew' then
   -- A new JWT cannot turn a normal login into a remembered session.
   perform 1 from cargo_auth_private.members where auth_id=u.id and email=lower(u.email) and enabled for update;
   if not found then raise insufficient_privilege; end if;
   update cargo_auth_private.otp_sessions set expires_at=now()+interval '365 days'
     where session_id=sid and auth_id=u.id and remembered and expires_at>now();
   if not found then raise insufficient_privilege; end if;
   return cargo_auth_api_private.cargo_auth_session(worker_token,'session',null,true);
 end if;
 if action='subscriber' and target_enabled=false then
   -- Only the existing admin RPC may change membership.
   perform cargo_auth_api_private.cargo_auth_session(worker_token,action,target_email,target_enabled);
   delete from cargo_auth_private.otp_sessions where auth_id in
     (select auth_id from cargo_auth_private.members where email=lower(trim(target_email)) and not enabled and role='subscriber');
   return jsonb_build_object('ok',true);
 end if;
 if action not in ('session','members','subscriber') then raise insufficient_privilege; end if;
 return cargo_auth_api_private.cargo_auth_session(worker_token,action,target_email,target_enabled);
end $function$;
