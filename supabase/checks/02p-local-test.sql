-- Isolated PostgreSQL acceptance test. Roll back all generated fixtures.
begin;
do $test$
declare
 pid uuid; copy_id uuid; seq_id bigint; before_doc jsonb; plan jsonb; bad boolean:=false;
begin
 plan:='{"version":1,"aircraft":{"plan":{"M09":"PAL-02"},"locked":["M09","M12"]},"pmc":null,"recovery":[]}';
 insert into public.cargo_projects(name,site_owner_id,payload)
 values ('02-P fixture','fixture-'||gen_random_uuid()::text,plan) returning id into pid;
 select seq into strict seq_id from cargo_vault.snapshots where project=pid;
 before_doc:=cargo_vault.checked(seq_id);
 update public.cargo_projects set name='renamed' where id=pid;
 if (select count(*) from cargo_vault.snapshots where project=pid)<>2 or
    (select count(*) from cargo_vault.plans where project=pid)<>1 then raise exception 'rename failed'; end if;
 copy_id:=cargo_vault.restore_copy(seq_id,'separate fixture');
 if copy_id=pid or cargo_vault.checked((select seq from cargo_vault.snapshots where project=copy_id))<>before_doc
 or (select payload from public.cargo_projects where id=pid)<>plan
 or exists(select from cargo_sites_private.project_viewers where project_id=copy_id)
 then raise exception 'copy failed'; end if;
 begin
   update cargo_vault.plans set body='{}' where project=pid;
   perform cargo_vault.restore_copy(seq_id,'must not restore');
 exception when raise_exception then
   bad:=sqlerrm='Backup verification failed';
 end;
 if not bad then raise exception 'damaged backup accepted'; end if;
 delete from public.cargo_projects where id=pid;
 if cargo_vault.checked(seq_id)<>before_doc then raise exception 'cascade damaged copy'; end if;
end $test$;
rollback;
