-- Read-only audit. Compare the latest verified copy to each active project.
with latest as (
 select p.id,p.name,p.user_id,p.site_owner_id,p.payload,b.seq,b.metadata
 from public.cargo_projects p left join lateral (
   select seq,metadata from cargo_vault.snapshots where project=p.id order by seq desc limit 1
 ) b on true
)
select count(*) as total, count(seq) as covered,
 count(*) filter(where seq is not null and
   metadata->>'owner' is not distinct from site_owner_id and
   metadata->>'user' is not distinct from user_id::text and
   metadata->>'name'=name and
   cargo_vault.checked(seq)=cargo_split.read_sections(id,cargo_split.digest(payload),'edit')) as matching,
 (select count(*) from cargo_vault.snapshots) as revisions,
 (select count(*) from cargo_vault.entries) as archived,
 (select count(*) from cargo_upload.parts) as staged,
 (select bool_and(not has_schema_privilege(r,'cargo_vault','usage')
    and not has_function_privilege(r,'cargo_vault.restore_copy(bigint,text)','execute'))
    from unnest(array['anon','authenticated','service_role']) r) as private_restore,
 (select bool_and(not has_function_privilege(r,'public.cargo_upload_part(text,text,uuid,jsonb)','execute'))
    from unnest(array['anon','authenticated']) r) as private_upload
from latest;
