-- Read-only acceptance check. Run with migration-owner permissions.
-- Compare every project, including all empty lists, without returning identifiers.
with records as materialized (
  select p.id, h.project, h.source_hash=cargo_split.digest(p.payload) as current_source,
    cargo_split.unpack(p.payload) as original,
    case when h.project is not null then
      cargo_split.read_sections(p.id,cargo_split.digest(p.payload),'edit') end as restored,
    h.archive_count
  from public.cargo_projects p left join cargo_split.heads h on p.id=h.project
)
select count(*) as total, count(project) as migrated,
  count(*) filter(where current_source and restored=original) as matched,
  count(*) filter(where (restored#>'{payload,aircraft,plan}') is not distinct from
    (original#>'{payload,aircraft,plan}')) as slot_checks,
  count(*) filter(where (restored#>'{payload,aircraft,locked}') is not distinct from
    (original#>'{payload,aircraft,locked}')) as lock_checks,
  count(*) filter(where (restored#>'{payload,optimizationHistory}') is not distinct from
    (original#>'{payload,optimizationHistory}')) as history_checks,
  count(*) filter(where restored->'archive'=original->'archive' and
    archive_count=jsonb_array_length(original->'archive')) as archive_checks,
  (select count(*) from cargo_split.plan_parts where section='root' and
    field='optimizationHistory' and item not in ('null'::jsonb,'{}'::jsonb)) as embedded_history,
  (select count(*) from cargo_split.history) as history_rows,
  (select count(*) from cargo_split.archive) as archive_rows,
  (select bool_and(not has_schema_privilege(r,'cargo_split','usage') and
    not has_function_privilege(r,'public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text)','execute'))
    from unnest(array['anon','authenticated']) r) as private_storage
from records;
