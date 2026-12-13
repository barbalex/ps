-- Move the prototype message table and historical decision comments into
-- each record's JSONB discussion before dropping the prototype table.
DROP FUNCTION IF EXISTS ps_validation.record_comment() CASCADE;

DO $$
DECLARE
  t text;
  k text;
  history_name text;
  sources text;
BEGIN
  FOREACH t IN ARRAY ARRAY['places','checks','actions','check_reports','action_reports',
    'observations','goals','goal_reports','subproject_reports'] LOOP
    k := CASE t WHEN 'places' THEN 'place_id' WHEN 'checks' THEN 'check_id'
      WHEN 'actions' THEN 'action_id' WHEN 'check_reports' THEN 'place_check_report_id'
      WHEN 'action_reports' THEN 'place_action_report_id' WHEN 'observations' THEN 'observation_id'
      WHEN 'goals' THEN 'goal_id' WHEN 'goal_reports' THEN 'goal_report_id'
      ELSE 'subproject_report_id' END;
    history_name := t || '_history';

    sources := '';
    IF to_regclass('public.validation_messages') IS NOT NULL THEN
      sources := format(
        'SELECT validation_message_id, row_id, body, kind, author, created_at, 0 AS priority
         FROM public.validation_messages WHERE table_name = %L',
        t);
    END IF;
    IF to_regclass(format('public.%I', t)) IS NOT NULL THEN
      sources := sources || CASE WHEN sources = '' THEN '' ELSE ' UNION ALL ' END || format(
        'SELECT (entry.message->>''validation_message_id'')::uuid AS validation_message_id,
          r.%I AS row_id, entry.message->>''body'' AS body, entry.message->>''kind'' AS kind,
          entry.message->>''author'' AS author,
          (entry.message->>''created_at'')::timestamptz AS created_at, -1 AS priority
          FROM public.%I r CROSS JOIN LATERAL
            jsonb_array_elements(r.validation_discussion) AS entry(message)',
        k, t);
      sources := sources || CASE WHEN sources = '' THEN '' ELSE ' UNION ALL ' END || format(
        'SELECT md5(jsonb_build_array(%L, r.%I, r.validation_comment,
          r.validation_by, r.validation_at)::text)::uuid AS validation_message_id,
          r.%I AS row_id, r.validation_comment AS body, ''comment'' AS kind,
          r.validation_by AS author, coalesce(r.validation_at, r.created_at) AS created_at,
          1 AS priority
          FROM public.%I r WHERE NULLIF(btrim(r.validation_comment), '''') IS NOT NULL',
        t, k, k, t);
    END IF;
    IF to_regclass(format('public.%I', history_name)) IS NOT NULL THEN
      sources := sources || CASE WHEN sources = '' THEN '' ELSE ' UNION ALL ' END || format(
        'SELECT md5(jsonb_build_array(%L, r.%I, r.validation_comment,
          r.validation_by, r.validation_at)::text)::uuid AS validation_message_id,
          r.%I AS row_id, r.validation_comment AS body, ''comment'' AS kind,
          r.validation_by AS author, coalesce(r.validation_at, r.created_at) AS created_at,
          1 AS priority
          FROM public.%I r WHERE NULLIF(btrim(r.validation_comment), '''') IS NOT NULL',
        t, k, k, history_name);
    END IF;

    EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', t);
    EXECUTE format($migrate$
      WITH candidates AS (%2$s),
      messages AS (
        SELECT DISTINCT ON (validation_message_id)
          validation_message_id, row_id, body, kind, author, created_at
        FROM candidates
        ORDER BY validation_message_id, priority
      ),
      threads AS (
        SELECT row_id, jsonb_agg(jsonb_build_object(
          'validation_message_id', validation_message_id,
          'body', body,
          'kind', kind,
          'author', author,
          'created_at', created_at
        ) ORDER BY created_at, validation_message_id) AS discussion
        FROM messages
        GROUP BY row_id
      )
      UPDATE public.%1$I r
      SET validation_discussion = threads.discussion
      FROM threads
      WHERE r.%3$I = threads.row_id
        AND r.validation_discussion IS DISTINCT FROM threads.discussion;
    $migrate$, t, sources, k);
    EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', t);
  END LOOP;
END
$$;

DROP TABLE IF EXISTS public.validation_messages CASCADE;
DROP TABLE IF EXISTS ps_validation.migrations;
DROP FUNCTION IF EXISTS ps_validation.record_key(text);

CREATE OR REPLACE FUNCTION ps_validation.reply(
  p_table text, p_id uuid, p_message_id uuid, p_body text,
  p_resubmit boolean, p_decision jsonb, p_base jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp AS $$
DECLARE
  k text := CASE p_table WHEN 'places' THEN 'place_id' WHEN 'checks' THEN 'check_id'
    WHEN 'actions' THEN 'action_id' WHEN 'check_reports' THEN 'place_check_report_id'
    WHEN 'action_reports' THEN 'place_action_report_id' WHEN 'observations' THEN 'observation_id'
    WHEN 'goals' THEN 'goal_id' WHEN 'goal_reports' THEN 'goal_report_id'
    WHEN 'subproject_reports' THEN 'subproject_report_id' END;
  uid uuid := get_jwt_user_id();
  email text;
  parent record;
  existing_message jsonb;
  message jsonb;
  can_review boolean;
  can_write boolean;
  subproject uuid;
  place uuid;
  import_id uuid;
  current_decision jsonb;
  previous_message_id text;
  row_count integer;
BEGIN
  IF k IS NULL OR uid IS NULL OR NOT user_reads_validation_record(p_table, p_id) THEN
    RAISE EXCEPTION 'You may not reply to this record' USING ERRCODE = '42501';
  END IF;
  IF p_message_id IS NULL OR NULLIF(btrim(p_body), '') IS NULL OR p_resubmit IS NULL THEN
    RAISE EXCEPTION 'A reply is required' USING ERRCODE = '22023';
  END IF;
  SELECT u.email INTO email FROM users u WHERE user_id = uid;
  EXECUTE format('SELECT validation_state, validation_comment, validation_by,
      validation_at, validation_discussion
    FROM public.%I WHERE %I = $1 FOR UPDATE', p_table, k) INTO parent USING p_id;
  GET DIAGNOSTICS row_count = ROW_COUNT;
  IF row_count = 0 THEN
    RAISE EXCEPTION 'The record no longer exists' USING ERRCODE = '42501';
  END IF;

  SELECT v.value INTO existing_message
  FROM jsonb_array_elements(parent.validation_discussion) AS v(value)
  WHERE v.value->>'validation_message_id' = p_message_id::text;
  IF FOUND THEN
    IF existing_message->>'author' = email
      AND existing_message->>'body' = btrim(p_body)
      AND existing_message->>'kind' = (CASE WHEN p_resubmit THEN 'resubmitted' ELSE 'reply' END) THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'This message identifier is already in use' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT FROM ps_validation.records WHERE table_name = p_table AND row_id = p_id) THEN
    RAISE EXCEPTION 'Validation is disabled for this record' USING ERRCODE = '42501';
  END IF;

  IF p_table = 'observations' THEN
    SELECT observation_import_id, place_id INTO import_id, place FROM observations WHERE observation_id = p_id;
    can_review := user_can_validate_observation(import_id);
    can_write := user_can_write_observation(import_id, place);
  ELSIF p_table IN ('goals', 'goal_reports', 'subproject_reports') THEN
    IF p_table = 'goal_reports' THEN
      SELECT g.subproject_id INTO subproject FROM goal_reports r JOIN goals g USING (goal_id)
      WHERE r.goal_report_id = p_id;
    ELSE
      EXECUTE format('SELECT subproject_id FROM public.%I WHERE %I=$1', p_table, k)
        INTO subproject USING p_id;
    END IF;
    can_review := user_can_validate_subproject(subproject);
    can_write := user_can_write_subproject(subproject, uid);
  ELSE
    EXECUTE format('SELECT place_id FROM public.%I WHERE %I=$1', p_table, k)
      INTO place USING p_id;
    can_review := user_can_validate_place(place);
    IF p_table = 'places' THEN
      SELECT user_can_write_place_row(subproject_id, parent_id) INTO can_write
      FROM places WHERE place_id = p_id;
    ELSE
      can_write := user_can_write_place(place, uid);
    END IF;
  END IF;
  IF NOT coalesce(can_review OR can_write, false) THEN
    RAISE EXCEPTION 'A writer or validator may reply' USING ERRCODE = '42501';
  END IF;
  IF p_resubmit AND NOT coalesce(can_write, false) THEN
    RAISE EXCEPTION 'Only a writer may resubmit this record' USING ERRCODE = '42501';
  END IF;

  IF p_resubmit THEN
    current_decision := jsonb_build_object('validation_state', parent.validation_state,
      'validation_comment', parent.validation_comment, 'validation_by', parent.validation_by,
      'validation_at', parent.validation_at);
    IF parent.validation_state IS DISTINCT FROM 'returned'
      OR p_decision IS DISTINCT FROM current_decision
      OR jsonb_typeof(p_base) IS DISTINCT FROM 'object'
      OR ps_validation.changed_since(p_table, p_id, p_base, email) THEN
      RAISE EXCEPTION 'This record or its review changed after you read it'
        USING ERRCODE = 'PSV01', DETAIL = current_decision::text;
    END IF;
  END IF;

  message := jsonb_build_object(
    'validation_message_id', p_message_id,
    'body', btrim(p_body),
    'kind', CASE WHEN p_resubmit THEN 'resubmitted' ELSE 'reply' END,
    'author', email,
    'created_at', clock_timestamp());
  previous_message_id := current_setting('ps.validation_message_id', true);
  PERFORM set_config('ps.validation_message_id', p_message_id::text, true);
  IF p_resubmit THEN
    EXECUTE format('UPDATE public.%I
      SET validation_discussion = validation_discussion || jsonb_build_array($2),
          validation_state = ''to_validate'', updated_by = $3
      WHERE %I = $1', p_table, k) USING p_id, message, email;
  ELSE
    EXECUTE format('UPDATE public.%I
      SET validation_discussion = validation_discussion || jsonb_build_array($2),
          updated_by = $3
      WHERE %I = $1', p_table, k) USING p_id, message, email;
  END IF;
  PERFORM set_config('ps.validation_message_id', coalesce(previous_message_id, ''), true);
END
$$;

REVOKE ALL ON FUNCTION ps_validation.reply(text,uuid,uuid,text,boolean,jsonb,jsonb)
  FROM PUBLIC, web_anon;
GRANT USAGE ON SCHEMA ps_validation TO app_user;
GRANT EXECUTE ON FUNCTION ps_validation.reply(text,uuid,uuid,text,boolean,jsonb,jsonb)
  TO app_user;
