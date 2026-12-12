-- Aggregate check for a mixed population. Never unpack a reference as a plan.
with records as materialized (
  select h.project, h.native, p.payload->>'storageFormat' as format, h.archive_count,
    case when not h.native then cargo_split.unpack(p.payload) end as original,
    cargo_split.read_sections(p.id,cargo_split.digest(p.payload),'edit') as restored
  from public.cargo_projects p left join cargo_split.heads h on h.project=p.id
)
select count(*) as total, count(project) as covered,
  count(*) filter(where native and format='cargo-split-ref') as refs,
  count(*) filter(where not native and original=restored) as original_matches,
  count(*) filter(where restored#>'{payload,version}'='1'::jsonb and
    jsonb_array_length(restored->'archive')=archive_count) as integrity_checks,
  count(*) filter(where not native and original#>'{payload,aircraft,locked}' is not distinct from
      restored#>'{payload,aircraft,locked}' and original#>'{payload,aircraft,plan}' is not distinct from
      restored#>'{payload,aircraft,plan}') as original_slot_checks,
  (select count(*) from cargo_split.handoff) as pending,
  (select count(*) from cargo_split.archive) as archive_rows,
  (select bool_and(not has_schema_privilege(r,'cargo_split','usage') and
     not has_function_privilege(r,'public.cargo_sites_pilot_request(text,text,text,text,text,uuid,text,jsonb,timestamptz,text)','execute'))
     from unnest(array['anon','authenticated']) r) as private_storage
from records;
