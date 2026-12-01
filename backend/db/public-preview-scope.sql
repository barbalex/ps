-- Production only. Block mixed imports (including history-only imports).
-- The subproject id is apflora_example's Abies alba: the example project
-- derives its row ids from apf2's (backend/db/generate_apflora_example_sql.mjs,
-- derivedId('apf2', '017d3472-d75d-735d-8197-b6db29e70db3')). The migrated
-- project keeps apf2's ids and needs no allowlist: roles alone keep it private.
ALTER TABLE public.subprojects ADD CONSTRAINT public_apflora_abies_only CHECK (
  project_id <> '0195a101-0000-7000-8000-000000000001' OR subproject_id = '69bffb2f-5431-758a-8014-c43b930cb552'
);
ALTER TABLE public.subprojects_history ADD CONSTRAINT public_apflora_history_abies_only CHECK (
  project_id <> '0195a101-0000-7000-8000-000000000001' OR subproject_id = '69bffb2f-5431-758a-8014-c43b930cb552'
);
