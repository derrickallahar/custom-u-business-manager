"""Private job routes. SQL repeats access, approval, deposit and version checks."""
from flask import request,jsonify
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

    def intake_rpc(payload):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not allowed(me,'jobs',{'op':'get'}):raise failure('ACCESS_DENIED',403)
        result=parse(provider.call('/rest/v1/rpc/custom_u_intake_166',rec['token'],{'payload':payload},limit=1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if result.get('error'):
            code=result['error']
            raise failure(code,{'ACCESS_DENIED':403,'NOT_FOUND':404,'VERSION_CONFLICT':409}.get(code,400))
        after=provider.access(rec['token'])
        if after.get('user_id')!=me.get('user_id') or not allowed(after,'jobs',{'op':'get'}):raise failure('ACCESS_DENIED',403)
        response=jsonify(result)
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
        if not isinstance(body,dict) or body.get('op') not in ('save','submit','route','needs_info','accept','complete','cancel','link_job'):
            raise failure('INVALID_REQUEST',400)
        return intake_rpc(body)

