"""Onboarding backup checks and an empty-target recovery script. No payroll data."""
import copy,json,re
from datetime import date,datetime

def need(ok):
    if not ok:raise ValueError('INVALID_ONBOARDING_BACKUP')
def uid(s):need(isinstance(s,str) and re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',s))
def stamp(s):need(isinstance(s,str) and datetime.fromisoformat(s.replace('Z','+00:00')).tzinfo is not None)
def normalize_task(t):
    return dict(kind='task',required=True,answer='',archived=False,revision_of=None,signed_off_by=None,signed_off_at=None,**{k:v for k,v in t.items() if k not in {'kind','required','answer','archived','revision_of','signed_off_by','signed_off_at'}})|{k:t[k] for k in ['kind','required','answer','archived','revision_of','signed_off_by','signed_off_at'] if k in t}
def validate_onboarding(obj):
    if 'onboarding_144' not in obj:return
    b=obj['onboarding_144'];need(isinstance(b,dict) and set(b)=={'format','managers','scopes','templates','plans','tasks','audit','requests'} and b['format']=='onboarding-144')
    for k,v in b.items():
        if k!='format':need(isinstance(v,list) and len(v)<=200000)
    people={p['id'] for p in obj['hr_people']}
    templates={};plans={};tasks={};managers=set()
    for t in b['templates']:
        uid(t['id']);need(t['id'] not in templates and isinstance(t['data'],dict) and isinstance(t['data']['tasks'],list) and isinstance(t['data']['title'],str) and type(t['version']) is int and t['version']>0);templates[t['id']]=t
    for p in b['plans']:
        uid(p['id']);need(p['id'] not in plans and p['template_id'] in templates and p['employee_id'] in people and p['created_by'] in people and type(p['version']) is int and p['version']>0 and isinstance(p['template_snapshot'],dict));date.fromisoformat(p['start_date']);stamp(p['created_at']);plans[p['id']]=p
    for t in b['tasks']:
        uid(t['id']);need(t['id'] not in tasks and t['plan_id'] in plans and t['owner_id'] in people and t['updated_by'] in people and t['status'] in ('todo','ready','done') and t['kind'] in ('task','question','checklist') and t['audience'] in ('employee','management'))
        need(type(t['required']) is bool and type(t['archived']) is bool and type(t['version']) is int and t['version']>0 and isinstance(t['answer'],str) and len(t['answer'])<=10000 and isinstance(t['blocker_note'],str) and len(t['blocker_note'])<=1000)
        if t['audience']=='employee':need(t['owner_id']==plans[t['plan_id']]['employee_id'])
        if t['reviewer_id'] is not None:need(t['reviewer_id'] in people and t['reviewer_id']!=plans[t['plan_id']]['employee_id'])
        if t['signed_off_by'] is not None:need(t['signed_off_by']==t['reviewer_id'] and t['status']=='done');stamp(t['signed_off_at'])
        else:need(t['signed_off_at'] is None)
        date.fromisoformat(t['due_date']);stamp(t['updated_at']);tasks[t['id']]=t
    for t in tasks.values():
        if t['revision_of'] is not None:need(t['revision_of'] in tasks and tasks[t['revision_of']]['plan_id']==t['plan_id'] and tasks[t['revision_of']]['audience']==t['audience'])
    latest={};seen=set()
    for a in sorted(b['audit'],key=lambda x:x['id']):
        need(type(a['id']) is int and a['id']>0 and a['id'] not in seen and a['actor_id'] in people and isinstance(a['after_record'],dict));seen.add(a['id']);stamp(a['happened_at']);need(isinstance(a.get('reason',''),str))
        if a['task_id'] is not None:
            ident=a['task_id'];need(ident in tasks and a['plan_id']==tasks[ident]['plan_id'])
            before=normalize_task(a['before_record']) if a['before_record'] is not None else None;after=normalize_task(a['after_record'])
            need(latest.get(ident)==before and after['id']==ident and after['version']==(before['version']+1 if before else 1))
            if before:need(after['plan_id']==before['plan_id'] and after['audience']==before['audience'])
            latest[ident]=after
    need(latest==tasks)
    for m in b['managers']:need(m['manager_id'] in people and m['manager_id'] not in managers and type(m['active']) is bool);managers.add(m['manager_id'])
    scopes=set()
    for s in b['scopes']:
        pair=(s['manager_id'],s['employee_id']);need(pair not in scopes and pair[0] in managers and pair[1] in people);scopes.add(pair)
    requests=set()
    for r in b['requests']:
        key=(r['actor_id'],r['request_id']);need(key not in requests and key[0] in people and r['payload']['request_id']==key[1] and isinstance(r['result'],dict));uid(key[1]);stamp(r['created_at']);requests.add(key)

def recovery_sql(obj):
    """Generate only onboarding SQL. Requires existing schema and matching auth users.

    Refuses nonempty onboarding targets. Does not execute SQL or change HR/payroll.
    """
    validate_onboarding(obj);b=obj['onboarding_144'];names={'managers':'onboarding_managers_143','scopes':'onboarding_scopes_143','templates':'onboarding_templates_143','plans':'onboarding_plans_143','tasks':'onboarding_tasks_143','audit':'onboarding_audit_143','requests':'onboarding_requests_143'}
    sql=["BEGIN;", "SET LOCAL lock_timeout='5s';", "DO $$ BEGIN IF EXISTS(SELECT 1 FROM custom_u_production.onboarding_plans_143) OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_audit_143) OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_requests_143) OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_managers_143) OR EXISTS(SELECT 1 FROM custom_u_production.onboarding_templates_143 WHERE id<>'14300000-0000-4000-8000-000000000001' OR version<>1 OR created_by IS NOT NULL) THEN RAISE EXCEPTION 'EMPTY_ONBOARDING_TARGET_REQUIRED';END IF;END $$;", "DELETE FROM custom_u_production.onboarding_templates_143 WHERE id='14300000-0000-4000-8000-000000000001';"]
    for key,table in names.items():
        rows=copy.deepcopy(b[key])
        if not rows:continue
        if key=='tasks':
            # FK references can point to any original revision; insert as one statement.
            rows.sort(key=lambda t:(t['revision_of'] is not None,t['id']))
        literal=json.dumps(rows,ensure_ascii=False).replace("'","''")
        override=' OVERRIDING SYSTEM VALUE' if key=='audit' else ''
        sql.append(f"INSERT INTO custom_u_production.{table}{override} SELECT * FROM jsonb_populate_recordset(NULL::custom_u_production.{table},'{literal}'::jsonb);")
    sql.append("SELECT setval(pg_get_serial_sequence('custom_u_production.onboarding_audit_143','id'),greatest(1,coalesce((SELECT max(id) FROM custom_u_production.onboarding_audit_143),0)),EXISTS(SELECT 1 FROM custom_u_production.onboarding_audit_143));")
    sql.append('COMMIT;');return '\n'.join(sql)
