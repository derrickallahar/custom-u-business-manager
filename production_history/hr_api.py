"""Authenticated HR actions. Server/DB timestamps and private admin alerts."""
from datetime import datetime,timezone
from flask import request,jsonify,make_response
from workspace_codec import parse,encrypt,passphrase_bytes,MAX_BYTES
from hr_rules import shift_totals,validate_hr
from attendance_rules import weekly_attendance
import device_access
import threading
from contextlib import contextmanager

def install(app,provider,session,enabled,root,failure):
    backup_lock=threading.Lock()
    @contextmanager
    def backup_slot():
        if not backup_lock.acquire(blocking=False):raise failure("BACKUP_BUSY",429)
        try:yield
        finally:backup_lock.release()
    def rpc(payload):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        lieu=payload.get('op') in ('lieu_month','earn_lieu','use_lieu','cancel_lieu')
        override=payload.get('op')=='leave_override'
        if (lieu or override) and me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        endpoint='/rest/v1/rpc/custom_u_record_lieu_173' if lieu else '/rest/v1/rpc/custom_u_hr_115'
        if override:endpoint='/rest/v1/rpc/custom_u_admin_time_off_override'
        result=parse(provider.call(endpoint,rec['token'],{'payload':payload},limit=4*1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if 'error' in result:raise failure(result['error'],403 if result['error']=='ACCESS_DENIED' else 409)
        after=provider.access(rec['token'])
        if after.get('user_id')!=me.get('user_id') or after.get('role')!=me.get('role'):raise failure('ACCESS_DENIED',403)
        return result
    @app.get('/hr')
    def hr_page():return app.response_class((root/'static/hr.html').read_bytes(),mimetype='text/html')
    @app.get('/hr.js')
    def hr_script():return app.response_class((root/'static/hr.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/hr')
    def hr_view():
        result=rpc({'op':'view','from':request.args.get('from',''),'to':request.args.get('to','')})
        for row in result['records']:
            if row['kind']=='shift':row['totals']=shift_totals(row['data'],result['now'])
        result['weekly_attendance']=weekly_attendance(result['records'],result['user_id'],result['admin'],request.args.get('from',''),request.args.get('to',''))
        value=device_access.digest()
        result['current_device_id']=next((r['id'] for r in result['records'] if r['kind']=='device' and r['data']['digest']==value),None)
        result['mobile']=device_access.mobile()
        if result['admin']:result['approval_browser_prepared']=bool(value)
        return jsonify(result)
    @app.get('/api/hr/lieu')
    def hr_lieu_month():
        return jsonify(rpc({'op':'lieu_month','employee_id':request.args.get('employee',''),'day':request.args.get('day','')}))
    @app.get('/api/hr/clock')
    def hr_clock():
        # Own attendance only; the shared sidebar never downloads other HR records.
        return jsonify(rpc({'op':'clock_view'}))
    @app.get('/api/hr/timesheet.csv')
    def hr_timesheet():
        import csv,io,json
        result=rpc({'op':'view','from':request.args.get('from',''),'to':request.args.get('to','')})
        names={p['id']:p['email'] for p in result['people']};out=io.StringIO(newline='');writer=csv.writer(out)
        writer.writerow(['Employee','Date','Counted work minutes','Included early work minutes','Reported early work minutes','Unresolved early minutes (not yet classified as work)','Minutes above 8 hours (review indicator, not pay)','State','Manager review status','Payroll handoff status','Outside selected period','Original punches','Separate correction','Early time report and review','Entry source'])
        def safe(value):
            value=str(value)
            return "'"+value if value.lstrip().startswith(('=','+','-','@')) else value
        for row in sorted(result['records'],key=lambda r:(r['data'].get('day',''),r.get('employee_id') or '')):
            if row['kind']!='shift':continue
            if request.args.get('employee') and row['employee_id']!=request.args['employee']:continue
            d=row['data'];totals=shift_totals(d,result['now'])
            outside=not(request.args.get('from','')<=d['day']<=request.args.get('to',''))
            writer.writerow([safe(names.get(row['employee_id'],row['employee_id'])),d['day'],totals['worked_minutes'],totals['included_early_minutes'],totals['reported_early_minutes'],totals['unresolved_early_minutes'],totals['above_eight_hours_minutes'],d['state'],totals['early_review_status'],totals['payroll_review'],outside,safe(json.dumps(d['intervals'])),safe(json.dumps(d['correction'])),safe(json.dumps(d.get('early_report'))),'Administrator-entered missed day' if d.get('manual_entry') else 'Clock punches'])
        response=make_response(out.getvalue().encode('utf-8-sig'));response.headers['Content-Type']='text/csv; charset=utf-8';response.headers['Content-Disposition']='attachment; filename="CustomU_Time_Records.csv"';return response
    @app.get('/api/hr/time-off-credits.csv')
    def hr_time_off_credits():
        import csv,io,json
        result=rpc({'op':'view','from':request.args.get('from',''),'to':request.args.get('to','')})
        names={p['id']:p['email'] for p in result['people']};out=io.StringIO(newline='');writer=csv.writer(out)
        writer.writerow(['Employee','Date','Time-off credit status','Time-off credit minutes','Review note','Purpose'])
        def safe(v):
            v=str(v);return "'"+v if v.lstrip().startswith(('=','+','-','@')) else v
        for r in result['records']:
            if r['kind']!='shift' or not r['data'].get('lieu'):continue
            if request.args.get('employee') and r['employee_id']!=request.args['employee']:continue
            c=r['data']['lieu'];writer.writerow([safe(names.get(r['employee_id'],r['employee_id'])),r['data']['day'],c['status'],c['minutes'] if c['status']=='approved' else 0,safe(c['note']),'Time-off bank only; does not reduce worked time or replace legally required overtime pay'])
        response=make_response(out.getvalue().encode('utf-8-sig'));response.headers['Content-Type']='text/csv; charset=utf-8';response.headers['Content-Disposition']='attachment; filename="CustomU_Time_Off_Credits.csv"';return response
    @app.get('/api/hr/audit/<ident>')
    def hr_audit(ident):return jsonify(rpc({'op':'audit','id':ident}))
    @app.post('/api/hr/action')
    def hr_action():
        request.max_content_length=64000;p=request.get_json()
        if not isinstance(p,dict) or p.get('op') in ('device_save','device_check','view','clock_view','audit','lieu_month'):raise failure('INVALID_REQUEST',400)
        # Human correction fields are interpreted in the shop's timezone, not the browser's.
        if p.get('op') in ('shift_correct','shift_add'):
            from zoneinfo import ZoneInfo
            for field in ('start','end'):
                try:
                    raw=p[field]
                    if not isinstance(raw,str) or len(raw)!=16:raise ValueError()
                    dt=datetime.strptime(raw,'%Y-%m-%dT%H:%M')
                    p[field]=dt.replace(tzinfo=ZoneInfo('America/Nassau')).isoformat()
                except (ValueError,KeyError,TypeError):raise failure('INVALID_HR_DATA',400) from None
        if p.get('op')=='early_work_report':
            from zoneinfo import ZoneInfo
            try:
                spans=p['intervals']
                if not isinstance(spans,list) or len(spans)>20:raise ValueError()
                for pair in spans:
                    if not isinstance(pair,dict) or set(pair)!={'in','out'}:raise ValueError()
                    for field in ('in','out'):
                        if not isinstance(pair[field],str) or len(pair[field])!=16:raise ValueError()
                        pair[field]=datetime.strptime(pair[field],'%Y-%m-%dT%H:%M').replace(tzinfo=ZoneInfo('America/Nassau')).isoformat()
            except (ValueError,KeyError,TypeError):raise failure('INVALID_HR_DATA',400) from None
        result=rpc(p)
        kind={'leave_request':'time_off','early_request':'early_start'}.get(p['op'])
        if kind and (kick:=app.extensions.get('admin_alert_kick')):
            kick(kind,(result.get('data') or {}).get('id'))
        return jsonify(result)
    @app.post('/api/hr/device/prepare')
    def hr_device_prepare():
        _,me=session()
        if me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        if request.get_json()!={}:raise failure('INVALID_REQUEST',400)
        if device_access.mobile():raise failure('DESKTOP_REQUIRED',403)
        # Read-only HR requests never create or replace a browser ID.
        response=jsonify(prepared=True)
        device_access.retain_cookie(response,provision=True)
        return response
    @app.post('/api/hr/device')
    def hr_device():
        request.max_content_length=4096;p=request.get_json();_,me=session()
        if me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        if not isinstance(p,dict) or set(p)!={'request_id','name','active','version','id','mobile'} or type(p['mobile']) is not bool:raise failure('INVALID_REQUEST',400)
        if p['id']:
            view=rpc({'op':'view','from':datetime.now().strftime('%Y-%m-01'),'to':datetime.now().strftime('%Y-%m-%d')})
            row=next((r for r in view['records'] if r['kind']=='device' and r['id']==p['id']),None)
            if row is None:raise failure('NOT_FOUND',404)
            dg=row['data']['digest']
        else:
            if device_access.mobile(p['mobile']):raise failure('DESKTOP_REQUIRED',403)
            dg=device_access.digest()
            if not dg:raise failure('DEVICE_COOKIE_REQUIRED',409)
        if p['active'] is True and dg!=device_access.digest():raise failure('APPROVE_ON_COMPUTER',409)
        if p['active'] is True and device_access.mobile(p['mobile']):raise failure('DESKTOP_REQUIRED',403)
        return jsonify(rpc({'op':'device_save','request_id':p['request_id'],'digest':dg,'name':p['name'],'active':p['active'],'version':p['version']}))
    @app.post('/api/hr/backup')
    def hr_backup():
        request.max_content_length=4096
        rec,me=session();p=request.get_json()
        if me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        if not isinstance(p,dict) or set(p)!={'passphrase'}:raise failure('INVALID_REQUEST',400)
        try:passphrase_bytes(p['passphrase'])
        except ValueError:raise failure('PASSPHRASE_LENGTH',400) from None
        with backup_slot():
            raw=provider.call('/rest/v1/rpc/custom_u_hr_snapshot_115',rec['token'],{},limit=MAX_BYTES)
            obj=parse(raw)
            if 'error' in obj:raise failure('ACCESS_DENIED',403)
            training=parse(provider.call('/rest/v1/rpc/custom_u_training_127',rec['token'],{'payload':{'op':'backup'}},limit=MAX_BYTES))
            if not isinstance(training,dict) or 'error' in training:raise failure('HR_BACKUP_VALIDATION_FAILED',409)
            obj['training_127']=training
            import os
            if os.getenv('CUSTOMU_ONBOARDING_ENABLED','1')=='1':
                onboarding=parse(provider.call('/rest/v1/rpc/custom_u_onboarding_144',rec['token'],{'payload':{'op':'backup'}},limit=MAX_BYTES))
                if not isinstance(onboarding,dict) or 'error' in onboarding:raise failure('HR_BACKUP_VALIDATION_FAILED',409)
                obj['onboarding_144']=onboarding
            try:validate_hr(obj)
            except (ValueError,KeyError,TypeError):raise failure('HR_BACKUP_VALIDATION_FAILED',409) from None
            if provider.access(rec['token']).get('role')!='admin':raise failure('ACCESS_DENIED',403)
            from json import dumps
            obj.update(format='custom-u-hr-snapshot-115',exported_at=datetime.now(timezone.utc).isoformat())
            blob=encrypt(dumps(obj,ensure_ascii=False).encode(),p['passphrase']);response=make_response(blob);response.headers['Content-Type']='application/octet-stream';response.headers['Content-Disposition']='attachment; filename="CustomU_HR_115_'+datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')+'.cuhr"';return response
