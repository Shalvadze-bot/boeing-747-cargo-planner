-- Run as one transaction. Register new rows before scanning existing ones.
-- The original record remains readable until the first incremental save.
set local lock_timeout = '3s';

create function cargo_pilot.enroll_list() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_relid <> 'public.cargo_projects'::regclass or tg_op <> 'INSERT' then
    raise insufficient_privilege;
  end if;
  insert into cargo_pilot.targets(project, enabled)
    values (new.id, true) on conflict (project) do nothing;
  return new;
end;
$$;
revoke all on function cargo_pilot.enroll_list() from public, anon, authenticated, service_role;

create trigger cargo_enroll_list after insert on public.cargo_projects
  for each row execute function cargo_pilot.enroll_list();

-- Preserve the pilot's revision number, receipts and saved data.
insert into cargo_pilot.targets(project, enabled)
  select id, true from public.cargo_projects
  on conflict (project) do update set enabled = true where not cargo_pilot.targets.enabled;
