-- The installed 11b seed is pinned. Apply the same defaults as new imports
-- without needing the apf2 extract or touching species data or designer views.
DO $$
BEGIN
  PERFORM set_config('electric.syncing', 'true', true);
  UPDATE place_levels pl SET order_by = defaults.order_by
  FROM (VALUES
    ('0195a101-0000-7000-8000-000000000002'::uuid, '0195a101-0000-7000-8000-000000000001'::uuid, 'data:nr,data:name'),
    ('0195a101-0000-7000-8000-000000000003', '0195a101-0000-7000-8000-000000000001', 'data:nr,data:flurname'),
    ('0195a101-0000-7000-8000-000000000102', '0195a101-0000-7000-8000-000000000101', 'data:nr,data:name'),
    ('0195a101-0000-7000-8000-000000000103', '0195a101-0000-7000-8000-000000000101', 'data:nr,data:flurname')
  ) AS defaults(id, project_id, order_by)
  JOIN projects p USING (project_id)
  WHERE pl.place_level_id = defaults.id AND pl.project_id = defaults.project_id AND pl.order_by IS NULL
    AND (p.places_order_by IS NULL OR p.places_order_by = 'nr,name,flurname');

  UPDATE table_views v SET order_by = 'column:source_year,column:source_date'
  FROM (VALUES
    ('686125ea-696b-7fb5-8d80-261ed8dfd0b6'::uuid, '0195a101-0000-7000-8000-000000000001'::uuid),
    ('a6532ab3-f7ce-7537-8dcc-2fe2ec396d03', '0195a101-0000-7000-8000-000000000001'),
    ('4c6d5ab9-a1cc-7dcd-85ab-49a93f755adc', '0195a101-0000-7000-8000-000000000101'),
    ('1b0bd329-debf-7e94-8618-b38fa9f1b137', '0195a101-0000-7000-8000-000000000101')
  ) AS defaults(id, project_id)
  WHERE v.table_view_id = defaults.id AND v.project_id = defaults.project_id
    AND v.table_name = 'checks' AND v.order_by IS NULL;

  -- apf2's order of its dated lists, which a project imported from it keeps
  -- (backend/db/apfloraRowOrder.mjs; the generator writes the same into the
  -- project rows it makes). Only where nothing is designed: a designer's
  -- order stays. On an existing database apply 08_rowOrder.sql first
  UPDATE projects SET
    checks_order_by = coalesce(checks_order_by, 'column:source_year,column:source_date'),
    actions_order_by = coalesce(actions_order_by, 'column:date'),
    goals_order_by = coalesce(goals_order_by, 'column:year'),
    goal_reports_order_by = coalesce(goal_reports_order_by, 'column:year'),
    check_reports_order_by = coalesce(check_reports_order_by, 'column:year'),
    action_reports_order_by = coalesce(action_reports_order_by, 'column:year'),
    subproject_reports_order_by = coalesce(subproject_reports_order_by, 'column:year'),
    project_reports_order_by = coalesce(project_reports_order_by, 'column:year'),
    observations_order_by = coalesce(observations_order_by, 'datum DESC,autor ASC')
  WHERE project_id IN ('0195a101-0000-7000-8000-000000000001'::uuid, '0195a101-0000-7000-8000-000000000101'::uuid);
END $$;
