"""Private job routes. SQL repeats access, approval, deposit and version checks."""
import base64, hashlib, io, re
from flask import request,jsonify,send_file
from staff_access import allowed, can
from workspace_codec import parse
from intake_file_rules import valid as valid_live_attachment

def install(app,provider,session,enabled,root,failure):
    def rpc(payload):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not allowed(me,'jobs',payload):raise failure('ACCESS_DENIED',403)
        result=parse(provider.call('/rest/v1/rpc/custom_u_jobs_103',rec['token'],{'payload':payload},limit=2*1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if 'error' in result:raise failure(result['error'],{'ACCESS_DENIED':403,'NOT_FOUND':404,'VERSION_CONFLICT':409,'JOB_LOCKED':409,'INVALID_TRANSITION':409}.get(result['error'],400))
        if not allowed(provider.access(rec['token']),'jobs',payload):raise failure('ACCESS_DENIED',403)
        return jsonify(result)
    @app.get('/jobs')
    def jobs_page():return app.response_class((root/'static/jobs.html').read_bytes(),mimetype='text/html')
    @app.get('/jobs.js')
    def jobs_script():return app.response_class((root/'static/jobs.js').read_bytes(),mimetype='text/javascript')
    def query(op):
        mode=request.args.get('mode','test')
        if mode not in ('test','live'):raise failure('INVALID_REQUEST',400)
        return {'op':op,'q':request.args.get('q',''),'page':request.args.get('page','1'),'status':request.args.get('status',''),'is_test':mode=='test'}
    @app.get('/api/jobs')
    def jobs_list():return rpc(query('list'))
    @app.get('/api/jobs/sources')
    def jobs_sources():return rpc(query('sources'))
    @app.get('/api/jobs/<ident>')
    def job_detail(ident):return rpc({'op':'get','id':ident})
    @app.post('/api/jobs/save')
    def job_save():
        request.max_content_length=16000;body=request.get_json()
        if not isinstance(body,dict) or body.get('op') not in ('create','save','transition','reopen'):raise failure('INVALID_REQUEST',400)
        return rpc(body)

    def pickup_rpc(payload):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        op=payload.get('op')
        scope={'op':'get'} if op=='get' else {'op':'transition','status':'completed'} if op=='collect' else {'op':'save'}
        if not allowed(me,'jobs',scope):raise failure('ACCESS_DENIED',403)
        result=parse(provider.call('/rest/v1/rpc/custom_u_pickup_161',rec['token'],{'payload':payload},limit=12000))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if result.get('error'):
            code=result['error'];raise failure(code,403 if code=='ACCESS_DENIED' else 404 if code=='NOT_FOUND' else 409)
        if not allowed(provider.access(rec['token']),'jobs',scope):raise failure('ACCESS_DENIED',403)
        return jsonify(result)

    @app.get('/api/jobs/<uuid:ident>/pickup')
    def pickup_get(ident):
        return pickup_rpc({'op':'get','id':str(ident)})

    @app.post('/api/jobs/<uuid:ident>/pickup')
    def pickup_change(ident):
        request.max_content_length=4000
        body=request.get_json()
        if not isinstance(body,dict) or set(body)-{'op','recipient','note','confirm'} or body.get('op') not in ('configure','remove','collect'):
            raise failure('INVALID_REQUEST',400)
        return pickup_rpc({**body,'id':str(ident)})

    def intake_mode():
        mode=request.args.get('mode','test')
        if mode not in ('test','live'):raise failure('INVALID_REQUEST',400)
        return mode

    def intake_gate():
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not allowed(me,'jobs',{'op':'get'}):raise failure('ACCESS_DENIED',403)
        return rec,me

    def intake_check(rec,me):
        after=provider.access(rec['token'])
        if after.get('user_id')!=me.get('user_id') or after.get('role')!=me.get('role') or not allowed(after,'jobs',{'op':'get'}):
            raise failure('ACCESS_DENIED',403)

    def intake_rpc(payload, rec, me, *, object_store=False, board=False):
        endpoint=('custom_u_intake_board_186' if board else
                  'custom_u_intake_objects_167' if object_store else 'custom_u_intake_166')
        result=parse(provider.call('/rest/v1/rpc/'+endpoint,rec['token'],{'payload':{**payload,'mode':intake_mode()}},limit=1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if result.get('error'):
            code=result['error']
            raise failure(code,{'ACCESS_DENIED':403,'NOT_FOUND':404,'VERSION_CONFLICT':409,'LIVE_INTAKE_DISABLED':409}.get(code,400))
        intake_check(rec,me)
        return result

    def intake_json(result):
        response=jsonify(result);response.headers['Cache-Control']='private, no-store';return response

    def intake_blob_manifest(ident,attachment_id,f):
        b='custom-u-intake-'+intake_mode()+'-167'
        path=str(ident)+'/'+str(attachment_id)
        if not isinstance(f,dict) or f.get('bucket')!=b or f.get('object_path')!=path or f.get('request_id')!=str(ident) or f.get('id')!=str(attachment_id):
            raise failure('INVALID_PROVIDER_RESPONSE')
        return b,path

    def intake_verify(raw,f):
        if len(raw)!=f.get('size_bytes') or hashlib.sha256(raw).hexdigest()!=f.get('sha256'):
            raise failure('FILE_INTEGRITY_FAILED',409)

    @app.get('/jobs/requests')
    def request_intake_page():
        return app.response_class((root/'static/intake_requests.html').read_bytes(),mimetype='text/html')

    @app.get('/intake-requests.js')
    def request_intake_script():
        return app.response_class((root/'static/intake_requests.js').read_bytes(),mimetype='text/javascript')

    @app.get('/api/jobs/requests')
    def request_intake_read():
        return intake_json(intake_rpc({'op':'list'},*intake_gate()))

    @app.get('/api/jobs/requests/mine')
    def request_intake_mine():
        return intake_json(intake_rpc({'op':'mine'},*intake_gate()))

    @app.get('/api/jobs/requests/board')
    def request_intake_board():
        rec,me=intake_gate()
        q=request.args.get('q','').strip()
        kind=request.args.get('kind','')
        page=request.args.get('page','1')
        if len(q)>200 or kind not in ('','work_order','event_order','graphic_request') or not re.fullmatch('[1-9][0-9]{0,3}',page):
            raise failure('INVALID_REQUEST',400)
        return intake_json(intake_rpc({'q':q,'kind':kind,'page':int(page)},rec,me,board=True))

    @app.get('/api/jobs/requests/<uuid:ident>')
    def request_intake_detail(ident):
        return intake_json(intake_rpc({'op':'get','id':str(ident)},*intake_gate()))

    @app.post('/api/jobs/requests')
    def request_intake_action():
        request.max_content_length=28000
        body=request.get_json()
        if not isinstance(body,dict) or 'mode' in body or body.get('op') not in ('save','submit','route','needs_info','accept','complete','cancel','link_job','reopen'):
            raise failure('INVALID_REQUEST',400)
        return intake_json(intake_rpc(body,*intake_gate()))

    @app.get('/api/jobs/requests/<uuid:ident>/attachments')
    def intake_attachments_list(ident):
        return intake_json(intake_rpc({'op':'list','id':str(ident)},*intake_gate(),object_store=True))

    @app.get('/api/jobs/requests/<uuid:ident>/attachments/<uuid:attachment_id>')
    def intake_attachments_download(ident,attachment_id):
        rec,me=intake_gate()
        payload={'op':'download','id':str(ident),'attachment_id':str(attachment_id)}
        f=intake_rpc(payload,rec,me,object_store=True).get('data')
        bucket,path=intake_blob_manifest(ident,attachment_id,f)
        raw=provider.artwork_blob(path,rec['token'],bucket=bucket)
        intake_verify(raw,f)
        again=intake_rpc(payload,rec,me,object_store=True).get('data')
        if f!=again:raise failure('ACCESS_DENIED',403)
        nm=f.get('name','')
        if not isinstance(nm,str) or not 1<=len(nm)<=160 or re.search(r'[\x00-\x1f/\\]',nm):raise failure('INVALID_PROVIDER_RESPONSE')
        if not valid_live_attachment(nm,raw):raise failure('INVALID_ATTACHMENT_CONTENT',409)
        response=send_file(io.BytesIO(raw),mimetype='application/octet-stream',as_attachment=True,download_name=nm,max_age=0)
        response.headers['X-Content-Type-Options']='nosniff';response.headers['Cache-Control']='private, no-store'
        return response

    @app.post('/api/jobs/requests/<uuid:ident>/attachments')
    def intake_attachments_add(ident):
        rec,me=intake_gate()
        request.max_content_length=7000000
        if not request.is_json:raise failure('INVALID_ATTACHMENT',400)
        body=request.get_json()
        if not isinstance(body,dict):raise failure('INVALID_ATTACHMENT',400)
        if set(body)=={'attachment_id','name','url'}:
            payload={'op':'add_link',**body,'id':str(ident)}
            return intake_json(intake_rpc(payload,rec,me,object_store=True))
        if set(body)!={'attachment_id','name','content'}:raise failure('INVALID_ATTACHMENT',400)
        nm=body['name'];encoded=body['content'];attachment_id=body['attachment_id']
        if not isinstance(nm,str) or not 1<=len(nm)<=160 or re.search(r'[\x00-\x1f/\\]',nm):raise failure('INVALID_ATTACHMENT',400)
        if not isinstance(attachment_id,str) or not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}',attachment_id):
            raise failure('INVALID_ATTACHMENT',400)
        if not isinstance(encoded,str) or not 1<=len(encoded)<=6990508:raise failure('ATTACHMENT_TOO_LARGE',413)
        try: raw=base64.b64decode(encoded,validate=True)
        except (ValueError,TypeError):raise failure('INVALID_ATTACHMENT',400)
        if not 1<=len(raw)<=5*1024*1024:raise failure('ATTACHMENT_TOO_LARGE',413)
        if not valid_live_attachment(nm,raw):raise failure('INVALID_ATTACHMENT_CONTENT',400)
        key={'id':str(ident),'attachment_id':attachment_id}
        f=intake_rpc({'op':'reserve',**key,'name':nm,'size':len(raw),'sha256':hashlib.sha256(raw).hexdigest()},rec,me,object_store=True).get('data')
        bucket,path=intake_blob_manifest(ident,attachment_id,f)
        upload_error=None
        if f.get('state')!='stored':
            try:provider.artwork_blob(path,rec['token'],raw,bucket=bucket)
            except failure as e:
                if e.code not in ('ARTWORK_OBJECT_EXISTS','ARTWORK_UPLOAD_UNCERTAIN','PROVIDER_UNAVAILABLE'):raise
                upload_error=e
        try:saved=provider.artwork_blob(path,rec['token'],bucket=bucket)
        except failure:
            if upload_error:raise upload_error from None
            raise
        intake_verify(saved,f)
        return intake_json(intake_rpc({'op':'store',**key},rec,me,object_store=True))

    @app.post('/api/jobs/workflow')
    def workflow_162():
        rec, me = session()
        if not enabled:
            raise failure('CUSTOMERS_NOT_ENABLED', 409)
        request.max_content_length = 8000
        body = request.get_json()
        if not isinstance(body, dict):
            raise failure('INVALID_REQUEST', 400)
        op = body.get('op')
        if op not in ('capabilities', 'sources', 'create', 'attach', 'advance', 'approve_start', 'approve_early', 'reopen', 'mine', 'profit', 'costs', 'save_costs', 'material', 'materials','refresh_invoice','cost_archive'):
            raise failure('INVALID_REQUEST', 400)
        def workflow_access(user):
            if not allowed(user,'jobs',{'op':'get'}):
                return False
            if op in ('refresh_invoice','cost_archive','costs','profit','save_costs','approve_early','reopen'):
                return user.get('role')=='admin'
            if op=='materials':return can(user,'inventory.view')
            if op=='material':return all(can(user,x) for x in ('inventory.view','inventory.issue','jobs.progress'))
            if op=='create' and not can(user,'jobs.create'):return False
            if op=='attach' and not can(user,'jobs.edit'):return False
            if op in ('create','attach','sources'):
                cap={'invoice':'invoices.view','quote':'quotes.view','customer':'customers.view'}.get(str(body.get('kind')))
                if cap and not can(user,cap):return False
                if body.get('customer_id') and not can(user,'customers.view'):return False
            return True
        if not workflow_access(me):
            raise failure('ACCESS_DENIED', 403)
        result = parse(provider.call('/rest/v1/rpc/custom_u_production_workflow_162', rec['token'],
                                     {'p': body}, limit=2*1024*1024))
        if not isinstance(result, dict):
            raise failure('INVALID_PROVIDER_RESPONSE')
        if result.get('error'):
            code = result['error']
            raise failure(code, 403 if code == 'ACCESS_DENIED' else 409)
        if not workflow_access(provider.access(rec['token'])):
            raise failure('ACCESS_DENIED', 403)
        return jsonify(result)
