"""Routes for the production priority queue. The database enforces job and reviewer access."""
from flask import jsonify, request
from staff_access import can
from queue_kpis import proof_due
from workspace_codec import parse


def install(app,provider,session,enabled,root,failure):
    def access():
        rec,me=session()
        if not enabled:
            raise failure('CUSTOMERS_NOT_ENABLED',409)
        return rec,me

    def checked(rec,me,value):
        after=provider.access(rec['token'])
        if not after or any(me.get(k)!=after.get(k) for k in ('user_id','role','permissions')):
            raise failure('ACCESS_DENIED',403)
        return jsonify(value)

    def rpc(rec,p):
        raw=provider.call('/rest/v1/rpc/custom_u_queue_184',rec['token'],{'p':p},limit=4*1024*1024)
        result=parse(raw)
        if not isinstance(result,dict):
            raise failure('INVALID_PROVIDER_RESPONSE',502)
        if result.get('error'):
            code=result['error']
            raise failure(code,{'ACCESS_DENIED':403,'NOT_FOUND':404,'VERSION_CONFLICT':409,
                                'JOB_LOCKED':409,'INVALID_TRANSITION':409}.get(code,400))
        return result

    def body():
        p=request.get_json()
        if not isinstance(p,dict) or type(p.get('is_test')) is not bool or not isinstance(p.get('op'),str):
            raise failure('INVALID_REQUEST',400)
        return p

    def asset(name,mime):
        def serve():
            return app.response_class((root/'static'/name).read_bytes(),mimetype=mime)
        return serve

    area='priority'
    for ext,mime in (('.html','text/html'),('.js','text/javascript'),('.css','text/css')):
        app.add_url_rule('/'+area+('' if ext=='.html' else ext),area+'_'+ext[1:],asset(area+ext,mime))

    @app.post('/api/priority')
    def priority_api():
        rec,me=access()
        p=body()
        if not can(me,'jobs.view') or (p['op'] in ('plan','rank') and me['role']!='admin'):
            raise failure('ACCESS_DENIED',403)
        if p['op'] not in ('list','history','plan','rank','start','hold','resume','proof','handoff','note','sign','reject'):
            raise failure('INVALID_REQUEST',400)
        value=rpc(rec,p)
        if p['op']=='list':
            closures=value.pop('closures',[])
            for job in value.get('data',[]):
                pauses=job.pop('pauses',[])
                if job.get('complexity') in ('simple','moderate','complex') and job.get('ready_at'):
                    job['proof_due_at']=proof_due(job['ready_at'],job['complexity'],closures,pauses=pauses)
        return checked(rec,me,value)
