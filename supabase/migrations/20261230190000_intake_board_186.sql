-- The production board reads active requests directly. No job copies,
-- changes to workflow stages, or dependency on the 100 most recent drafts.
CREATE OR REPLACE FUNCTION custom_u_production.intake_board_186(p jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path='' SET lock_timeout='5s' SET statement_timeout='10s' AS $$
DECLARE
 uid uuid:=auth.uid(); me jsonb; editor boolean; v_test boolean;
 term text; wanted_kind text; pg integer; page_size CONSTANT integer:=12;
BEGIN
 IF uid IS NULL OR custom_u_production.jobs_access_103('{"op":"get"}'::jsonb) IS NOT TRUE THEN
  RETURN jsonb_build_object('error','ACCESS_DENIED');
 END IF;
 me:=custom_u_production.session_access_102();
 IF me IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED'); END IF;
 editor:=coalesce(me->>'role'='admin',false) OR coalesce(custom_u_production.can_102('jobs.edit'),false);
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR octet_length(p::text)>4096 THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END IF;
 IF p-ARRAY['mode','q','kind','page']<>'{}'::jsonb
    OR (p ? 'mode' AND coalesce(p->>'mode','') NOT IN ('live','test'))
    OR (p ? 'kind' AND coalesce(p->>'kind','invalid') NOT IN ('','work_order','event_order','graphic_request'))
    OR (p ? 'q' AND (jsonb_typeof(p->'q')<>'string' OR length(p->>'q')>200))
    OR (p ? 'page' AND coalesce(p->>'page','') !~ '^[1-9][0-9]{0,3}$') THEN
  RETURN jsonb_build_object('error','INVALID_REQUEST');
 END IF;
 v_test:=coalesce(p->>'mode','test')='test';
 IF NOT v_test AND custom_u_production.intake_live_available_167() IS NOT TRUE THEN
  RETURN jsonb_build_object('error','LIVE_INTAKE_DISABLED');
 END IF;
 term:=lower(btrim(coalesce(p->>'q','')));
 wanted_kind:=coalesce(p->>'kind','');
 pg:=coalesce(p->>'page','1')::integer;
 RETURN (
  WITH visible AS (
   SELECT r.id,r.serial,r.kind,r.status,r.assignee,r.teammates,
     r.details->>'title' AS title,r.details->>'client' AS client,
     r.details->>'due_date' AS due_date,r.details->>'priority' AS priority,
     (SELECT nullif(left(btrim(t.data->>'full_name'),160),'')
        FROM custom_u_production.team_records_116 t
       WHERE t.employee_id=r.assignee AND t.kind='profile'
         AND strpos(t.data->>'full_name','@')=0 LIMIT 1) AS owner_label,
     j.id AS job_id,j.number AS job_number
   FROM custom_u_production.intake_requests_166 r
   LEFT JOIN custom_u_production.jobs_103 j ON j.id=r.job_id AND j.is_test=r.is_test
   WHERE r.is_test=v_test AND r.status IN ('submitted','needs_info','accepted')
     AND (editor OR r.requester=uid OR r.assignee=uid OR uid=ANY(r.teammates))
     AND (wanted_kind='' OR r.kind=wanted_kind)
  ), filtered AS (
   SELECT v.*,CASE v.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END AS rank_key
   FROM visible v
   WHERE term='' OR strpos(lower(concat_ws(' ','#'||v.serial,v.client,v.title,v.status,
     CASE WHEN v.status='needs_info' THEN 'Needs information' END,v.priority,v.kind,CASE v.kind
      WHEN 'work_order' THEN 'Production work order'
      WHEN 'event_order' THEN 'Event work order'
      WHEN 'graphic_request' THEN 'Graphic request' END,
     v.owner_label,v.job_number)),term)>0
  ), page_rows AS (
   SELECT * FROM filtered ORDER BY rank_key,nullif(due_date,'') NULLS LAST,serial DESC
   LIMIT page_size OFFSET (pg-1)*page_size
  )
  SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),'page',pg,'page_size',page_size,
    'data',coalesce(jsonb_agg(to_jsonb(x)-'rank_key' ORDER BY x.rank_key,nullif(x.due_date,'') NULLS LAST,x.serial DESC),'[]'::jsonb))
  FROM page_rows x
 );
END $$;

CREATE OR REPLACE FUNCTION public.custom_u_intake_board_186(payload jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
 SELECT custom_u_production.intake_board_186(payload)
$$;
REVOKE ALL ON FUNCTION public.custom_u_intake_board_186(jsonb),custom_u_production.intake_board_186(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_intake_board_186(jsonb),custom_u_production.intake_board_186(jsonb) TO authenticated;
