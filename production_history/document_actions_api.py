"""Saved customer corrections and administrator-only recoverable deletion."""
import json
from flask import request,jsonify
from staff_access import can

def install(app,provider,session,enabled,root,failure):
    def gate(kind,admin=False):
        rec,me=session();area={'quote':'quotes','invoice':'invoices'}.get(kind)
        if not enabled or not area or not can(me,area+'.view') or admin and me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        return rec,me
    def call(p):
        rec,me=gate(p.get('kind'),p.get('op') in ('delete','restore','trash'))
        result=json.loads(provider.call('/rest/v1/rpc/custom_u_document_action_142',rec['token'],{'p':p},limit=1100000))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE',503)
        if result.get('error'):raise failure(result['error'],403 if result['error']=='ACCESS_DENIED' else 404 if result['error']=='NOT_FOUND' else 409)
        gate(p.get('kind'),p.get('op') in ('delete','restore','trash'))
        return result
    @app.get('/document-actions.js')
    def document_actions_script():return app.response_class((root/'static/document-actions.js').read_bytes(),mimetype='text/javascript')
    @app.get('/deleted-documents')
    def deleted_documents_page():return app.response_class((root/'static/deleted-documents.html').read_bytes(),mimetype='text/html')
    @app.get('/deleted-documents.js')
    def deleted_documents_script():return app.response_class((root/'static/deleted-documents.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/document-actions')
    def document_action_read():
        p=request.args.to_dict();op=p.get('op')
        if op not in ('inspect','customers','customer','trash'):raise failure('INVALID_REQUEST',400)
        return jsonify(call(p))
    @app.post('/api/document-actions')
    def document_action_write():
        request.max_content_length=16000;p=request.get_json()
        if not isinstance(p,dict) or p.get('op') not in ('change_customer','delete','restore'):raise failure('INVALID_REQUEST',400)
        if p.get('confirm') is not True:raise failure('CONFIRM_REQUIRED',400)
        return jsonify(call(p))
