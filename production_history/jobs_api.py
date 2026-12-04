"""Private job routes. SQL repeats access, approval, deposit and version checks."""
import base64, io, re
from flask import request,jsonify,send_file
from staff_access import allowed
from workspace_codec import parse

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

    def intake_rpc(payload, attachments=False):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not allowed(me,'jobs',{'op':'get'}):raise failure('ACCESS_DENIED',403)
        endpoint='custom_u_intake_attachments_166' if attachments else 'custom_u_intake_166'
        result=parse(provider.call('/rest/v1/rpc/'+endpoint,rec['token'],{'payload':payload},limit=8*1024*1024 if attachments else 1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if result.get('error'):
            code=result['error']
            raise failure(code,{'ACCESS_DENIED':403,'NOT_FOUND':404,'VERSION_CONFLICT':409}.get(code,400))
        after=provider.access(rec['token'])
        if after.get('user_id')!=me.get('user_id') or not allowed(after,'jobs',{'op':'get'}):raise failure('ACCESS_DENIED',403)
        if attachments and payload['op']=='download':
            filename=result.get('name','')
            if not isinstance(filename,str) or not filename or re.search(r'[\x00-\x1f/\\]',filename):
                raise failure('INVALID_PROVIDER_RESPONSE')
            try: raw=base64.b64decode(result['content'].replace('\n',''),validate=True)
            except (KeyError, ValueError, AttributeError): raise failure('INVALID_PROVIDER_RESPONSE')
            if not 1<=len(raw)<=5*1024*1024:raise failure('INVALID_PROVIDER_RESPONSE')
            response=send_file(io.BytesIO(raw),mimetype='application/octet-stream',as_attachment=True,download_name=filename,max_age=0)
            response.headers['X-Content-Type-Options']='nosniff'
        else:response=jsonify(result)
        response.headers['Cache-Control']='private, no-store'
        return response

    @app.get('/jobs/requests')
    def request_intake_page():
        return app.response_class((root/'static/intake_requests.html').read_bytes(),mimetype='text/html')

    @app.get('/intake-requests.js')
    def request_intake_script():
        return app.response_class((root/'static/intake_requests.js').read_bytes(),mimetype='text/javascript')

    @app.get('/api/jobs/requests')
    def request_intake_read():
        return intake_rpc({'op':'list'})

    @app.get('/api/jobs/requests/<uuid:ident>')
    def request_intake_detail(ident):
        return intake_rpc({'op':'get','id':str(ident)})

    @app.post('/api/jobs/requests')
    def request_intake_action():
        request.max_content_length=28000
        body=request.get_json()
        if not isinstance(body,dict) or body.get('op') not in ('save','submit','route','needs_info','accept','complete','cancel','link_job','reopen'):
            raise failure('INVALID_REQUEST',400)
        return intake_rpc(body)


    @app.get('/api/jobs/requests/<uuid:ident>/attachments')
    def intake_attachments_list(ident):
        return intake_rpc({'op':'list','id':str(ident)},attachments=True)

    @app.get('/api/jobs/requests/<uuid:ident>/attachments/<uuid:attachment_id>')
    def intake_attachments_download(ident,attachment_id):
        return intake_rpc({'op':'download','id':str(ident),'attachment_id':str(attachment_id)},attachments=True)

    @app.post('/api/jobs/requests/<uuid:ident>/attachments')
    def intake_attachments_add(ident):
        _,me=session()
        if not enabled or not allowed(me,'jobs',{'op':'get'}):raise failure('ACCESS_DENIED',403)
        request.max_content_length=5*1024*1024+65536
        if request.mimetype=='multipart/form-data':
            f=request.files.get('file')
            if f is None or len(request.files)!=1 or len(request.files.getlist('file'))!=1 or set(request.form)!={'attachment_id'}:
                raise failure('INVALID_ATTACHMENT',400)
            nm=f.filename or ''
            if not 1<=len(nm)<=160 or re.search(r'[\x00-\x1f/\\]',nm):
                raise failure('INVALID_ATTACHMENT',400)
            raw=f.stream.read(5*1024*1024+1)
            if not 1<=len(raw)<=5*1024*1024:raise failure('ATTACHMENT_TOO_LARGE',413)
            payload={'op':'add_file','attachment_id':request.form['attachment_id'],'name':nm,'content':base64.b64encode(raw).decode('ascii')}
        elif request.is_json:
            request.max_content_length=4000
            body=request.get_json()
            if not isinstance(body,dict) or set(body)!={'attachment_id','name','url'}:
                raise failure('INVALID_ATTACHMENT',400)
            payload={'op':'add_link',**body}
        else:raise failure('INVALID_ATTACHMENT',400)
        return intake_rpc({**payload,'id':str(ident)},attachments=True)
