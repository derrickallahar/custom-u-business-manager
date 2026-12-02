-- Adds a small self-service intake RPC. Existing profile and audit policies are unchanged.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE FUNCTION custom_u_production.first_sign_in_150(payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='5s' AS $$
DECLARE
 u uuid:=auth.uid(); who jsonb; op text:=payload->>'op'; t timestamptz;
 base jsonb; original custom_u_production.team_records_116%ROWTYPE;
 person custom_u_production.team_records_116%ROWTYPE;
 receipt custom_u_production.team_requests_116%ROWTYPE;
 identifiers text[]:=ARRAY['nib_number','drivers_license_number','passport_number'];
 contact text[]:=ARRAY['emergency_name','emergency_relationship','emergency_phone'];
 personal text[]:=ARRAY['birth_date','emergency_name','emergency_relationship','emergency_phone'];
 allowed text[]; needs_submission boolean; contact_conflict boolean:=false;
 k text; dt text; phone text; rid uuid; norm jsonb; saved jsonb; original_data jsonb;
 profile_data jsonb; next_profile jsonb; result jsonb:='{"submitted":true}'::jsonb;
BEGIN
 IF u IS NULL THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 IF jsonb_typeof(payload) IS DISTINCT FROM 'object' OR octet_length(payload::text)>4096 OR coalesce(op,'') NOT IN ('status','submit_first_sign_in') THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
 PERFORM 1 FROM custom_u_production.staff_members WHERE user_id=u FOR SHARE;
 PERFORM 1 FROM custom_u_production.staff_access_102 WHERE user_id=u FOR SHARE;
 who:=custom_u_production.session_access_102();
 IF who->>'user_id' IS DISTINCT FROM u::text OR coalesce(who->>'role','') NOT IN ('admin','sales','office','production') THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
 PERFORM pg_advisory_xact_lock(115,115);
 SELECT * INTO original FROM custom_u_production.team_records_116 WHERE kind='intake' AND employee_id=u;
 SELECT * INTO person FROM custom_u_production.team_records_116 WHERE kind='profile' AND employee_id=u;
 -- A completed legacy intake is not a completed 150 submission, even if HR
 -- filled all details in the employee file. Keep the full original in audit.
 needs_submission:=NOT (coalesce(original.data,'{}') ? 'personal_details_submitted_at');
 IF op='status' THEN
  IF payload-ARRAY['op']<>'{}' THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
  base:=custom_u_production.team_attention_139(payload);
  IF base->>'user_id' IS DISTINCT FROM u::text OR base ? 'error' THEN RETURN jsonb_build_object('error','ACCESS_DENIED');END IF;
  RETURN base||jsonb_build_object('onboarding_required',needs_submission,'identifiers_required',needs_submission,'previous_intake',original.id IS NOT NULL);
 END IF;
 IF coalesce(payload->>'request_id','')!~'^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' THEN
  RETURN jsonb_build_object('error','INVALID_TEAM_DATA');
 END IF;
 rid:=(payload->>'request_id')::uuid;
 -- Keep the idempotency receipt without duplicating submitted personal fields.
 norm:=jsonb_build_object('op',op,'sha256',encode(sha256(convert_to(payload::text,'UTF8')),'hex'));
 SELECT * INTO receipt FROM custom_u_production.team_requests_116 WHERE actor_id=u AND request_id=rid;
 IF FOUND THEN
  IF receipt.payload=norm THEN RETURN receipt.result;END IF;
  RETURN jsonb_build_object('error','REQUEST_CONFLICT');
 END IF;
 IF NOT needs_submission THEN RETURN jsonb_build_object('error','FIRST_SIGN_IN_ALREADY_SUBMITTED');END IF;
 allowed:=ARRAY['op','request_id']||personal||identifiers;
 IF payload-allowed<>'{}' OR NOT (payload ?& allowed) THEN RETURN jsonb_build_object('error','INVALID_TEAM_DATA');END IF;
 t:=custom_u_production.hr_now_115();
 saved:='{}';
 dt:=custom_u_production.hr_text_115(payload->'birth_date',10,true);
 IF dt!~'^(19|20|21)[0-9]{2}-[0-9]{2}-[0-9]{2}$' OR dt::date>(t AT TIME ZONE 'America/Nassau')::date THEN
  RETURN jsonb_build_object('error','INVALID_BIRTH_DATE');
 END IF;
 saved:=saved||jsonb_build_object('birth_date',dt);
 FOREACH k IN ARRAY contact LOOP
  saved:=saved||jsonb_build_object(k,custom_u_production.hr_text_115(payload->k,CASE WHEN k='emergency_phone' THEN 60 ELSE 254 END,true));
 END LOOP;
 phone:=regexp_replace(saved->>'emergency_phone','[^0-9]','','g');
 IF length(phone)<7 THEN RETURN jsonb_build_object('error','INVALID_EMERGENCY_PHONE');END IF;
 original_data:=coalesce(original.data,'{}'::jsonb);
 FOREACH k IN ARRAY identifiers LOOP
  saved:=saved||jsonb_build_object(k,custom_u_production.hr_text_115(payload->k,60));
 END LOOP;
 IF saved->>'nib_number'='' AND saved->>'drivers_license_number'='' AND saved->>'passport_number'='' THEN
  RETURN jsonb_build_object('error','IDENTIFICATION_REQUIRED');
 END IF;
 -- An omitted optional ID must not erase a previously submitted number.
 FOREACH k IN ARRAY identifiers LOOP
  IF saved->>k='' AND nullif(btrim(original_data->>k),'') IS NOT NULL THEN saved:=saved-k;END IF;
 END LOOP;
 profile_data:=person.data;
 IF profile_data IS NULL THEN
  SELECT jsonb_object_agg(f,''::text) INTO profile_data FROM unnest(ARRAY['full_name','birth_date','nib_number','drivers_license_number','passport_number','phone','personal_email','address','emergency_name','emergency_relationship','emergency_phone','job_title','department','start_date','end_date','notes']) f;
 END IF;
 next_profile:=profile_data;
 FOREACH k IN ARRAY ARRAY['birth_date']||identifiers LOOP
  IF saved ? k AND nullif(btrim(next_profile->>k),'') IS NULL THEN next_profile:=next_profile||jsonb_build_object(k,saved->k);END IF;
 END LOOP;
 -- Do not build a contact from fragments belonging to different people.
 FOREACH k IN ARRAY contact LOOP
  IF nullif(btrim(profile_data->>k),'') IS NOT NULL
   AND (CASE WHEN k='emergency_phone' THEN regexp_replace(profile_data->>k,'[^0-9]','','g') ELSE lower(btrim(profile_data->>k)) END)
       IS DISTINCT FROM (CASE WHEN k='emergency_phone' THEN phone ELSE lower(btrim(saved->>k)) END) THEN contact_conflict:=true;END IF;
 END LOOP;
 IF NOT contact_conflict THEN
  FOREACH k IN ARRAY contact LOOP
   IF nullif(btrim(next_profile->>k),'') IS NULL THEN next_profile:=next_profile||jsonb_build_object(k,saved->k);END IF;
  END LOOP;
 END IF;
 PERFORM custom_u_production.team_put_116(coalesce(original.id,gen_random_uuid()),'intake',u,
  original_data||saved||jsonb_build_object('personal_details_submitted_at',t,'emergency_contact_needs_review',contact_conflict),u,t);
 IF person.id IS NULL OR next_profile IS DISTINCT FROM person.data THEN
  PERFORM custom_u_production.team_put_116(coalesce(person.id,gen_random_uuid()),'profile',u,next_profile,u,t);
 END IF;
 INSERT INTO custom_u_production.team_requests_116(actor_id,request_id,payload,result,created_at) VALUES(u,rid,norm,result,t);
 IF custom_u_production.team_budget_116()>65000000 THEN RAISE EXCEPTION 'TEAM_STORAGE_LIMIT';END IF;
 RETURN result;
EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
 RETURN jsonb_build_object('error','INVALID_BIRTH_DATE');
WHEN invalid_parameter_value OR invalid_text_representation OR check_violation OR unique_violation THEN
 RETURN jsonb_build_object('error','INVALID_TEAM_DATA');
WHEN raise_exception THEN
 IF SQLERRM IN ('INVALID_TEAM_DATA','INVALID_HR_DATA','TEAM_STORAGE_LIMIT') THEN
  RETURN jsonb_build_object('error',CASE WHEN SQLERRM='TEAM_STORAGE_LIMIT' THEN SQLERRM ELSE 'INVALID_TEAM_DATA' END);
 END IF;
 RAISE;
END $$;
REVOKE ALL ON FUNCTION custom_u_production.first_sign_in_150(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION custom_u_production.first_sign_in_150(jsonb) TO authenticated;
CREATE FUNCTION public.custom_u_first_sign_in_150(payload jsonb) RETURNS jsonb
 LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT custom_u_production.first_sign_in_150(payload); $$;
REVOKE ALL ON FUNCTION public.custom_u_first_sign_in_150(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.custom_u_first_sign_in_150(jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
