"""Onboarding routes. No notifications, file uploads or payroll integration."""
from flask import request,jsonify,abort
from workspace_codec import parse
READ={'home','plan','access','reviewers','preview'}
WRITE={'template_save','template_active','assign','task_update','access_save','task_add','task_edit','task_archive','task_reorder'}
def install(app,provider,session,enabled,root,failure):
    def rpc(p):
        if not enabled:abort(404)
        rec,me=session()
        result=parse(provider.call('/rest/v1/rpc/custom_u_onboarding_144',rec['token'],{'payload':p},limit=4*1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE',503)
        if result.get('error'):raise failure(result['error'],403 if result['error']=='ACCESS_DENIED' else 404 if result['error']=='NOT_FOUND' else 409)
        after=provider.access(rec['token'])
        if after.get('user_id')!=me.get('user_id') or after.get('role')!=me.get('role'):raise failure('ACCESS_DENIED',403)
        return result
    @app.get('/hr/onboarding')
    def onboarding_page():
        if not enabled:abort(404)
        return app.response_class((root/'static/onboarding.html').read_bytes(),mimetype='text/html')
    @app.get('/onboarding.js')
    def onboarding_script():
        if not enabled:abort(404)
        return app.response_class((root/'static/onboarding.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/onboarding')
    def onboarding_read():
        p=request.args.to_dict()
        if p.get('op') not in READ:raise failure('INVALID_REQUEST',400)
        return jsonify(rpc(p))
    @app.post('/api/onboarding/action')
    def onboarding_write():
        if not enabled:abort(404)
        session();request.max_content_length=180000;p=request.get_json()
        if not isinstance(p,dict) or p.get('op') not in WRITE:raise failure('INVALID_REQUEST',400)
        return jsonify(rpc(p))
