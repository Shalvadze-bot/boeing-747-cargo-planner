begin isolation level repeatable read;
create schema cargo_auth_v69_checkpoint;
revoke all on schema cargo_auth_v69_checkpoint from public,anon,authenticated;
do $$
declare t record; copy_name text; n bigint; c bigint;
begin
 for t in select table_schema,table_name from information_schema.tables
 where (table_schema='public' and table_name='cargo_projects')
 or table_schema in ('cargo_split','cargo_pilot','cargo_vault')
 or (table_schema='cargo_sites_private' and table_name in ('account_links','project_viewers','project_presence','profile_display_name_aliases'))
 loop
 copy_name:= t.table_schema||'_'||t.table_name;
 execute format('create table cargo_auth_v69_checkpoint.%I as select * from %I.%I',copy_name,t.table_schema,t.table_name);
 execute format('alter table cargo_auth_v69_checkpoint.%I enable row level security',copy_name);
 execute format('revoke all on cargo_auth_v69_checkpoint.%I from public,anon,authenticated',copy_name);
 execute format('select count(*) from %I.%I',t.table_schema,t.table_name) into n;
 execute format('select count(*) from cargo_auth_v69_checkpoint.%I',copy_name) into c;
 if n<>c then raise exception 'Checkpoint count mismatch'; end if;
 end loop;
 if (select count(*) from cargo_auth_v69_checkpoint.public_cargo_projects)<>11 then raise exception 'Baseline mismatch'; end if;
end $$;
commit;
