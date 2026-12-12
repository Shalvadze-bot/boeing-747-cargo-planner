-- Emergency reversal only after the V53 worker is serving all requests.
-- This never restores a stale backup over a newer project. The private copy
-- stays protected for investigation and must be resynced before reactivation.
begin;
set local lock_timeout='3s';
lock table public.cargo_projects in share row exclusive mode;
do $$
begin
  if to_regclass('cargo_split.handoff') is not null then
    raise exception '02-L installed. Keep split readers and roll back the Worker only.';
  end if;
  if exists(select from public.cargo_projects p left join cargo_split.heads h on h.project=p.id
    where h.source_hash is distinct from cargo_split.digest(p.payload)) then
    raise exception 'Verify compatibility copy before detaching';
  end if;
end $$;
drop trigger cargo_split_on_save on public.cargo_projects;
drop function public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text);
alter function cargo_pilot.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text)
  set schema public;
revoke usage on schema cargo_split from service_role;
commit;
