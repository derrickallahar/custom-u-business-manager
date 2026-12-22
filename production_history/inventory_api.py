"""Barcode stock records and immutable movements using the existing staff session."""
from flask import request, jsonify
from staff_access import can
from workspace_codec import parse
import re

UUID = re.compile(r'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')

def install(app, provider, session, enabled, root, failure):
    def permitted(me, payload):
        if not can(me, 'inventory.view'):
            return False
        if payload.get('op') == 'create':
            # Full stock access allows new, active items. Edits and counts stay separate.
            return (me.get('role') == 'admin' or
                    (payload.get('active') is True and can(me, 'inventory.receive')
                     and can(me, 'inventory.issue')))
        if payload.get('op') == 'save' or payload.get('kind') == 'count':
            return me.get('role') == 'admin'
        if payload.get('op') == 'move':
            return can(me, 'inventory.' + payload.get('kind', ''))
        return True

    def rpc(payload):
        rec, me = session()
        if not enabled:
            raise failure('CUSTOMERS_NOT_ENABLED', 409)
        if not permitted(me, payload):
            raise failure('ACCESS_DENIED', 403)
        endpoint = ('custom_u_inventory_opening' if payload.get('op') == 'create'
                    else 'custom_u_inventory_122')
        result = parse(provider.call('/rest/v1/rpc/' + endpoint, rec['token'], {'payload': payload}, limit=2*1024*1024))
        if not isinstance(result, dict):
            raise failure('INVALID_PROVIDER_RESPONSE', 503)
        if 'error' in result:
            code = result['error']
            raise failure(code, {'ACCESS_DENIED':403, 'NOT_FOUND':404, 'VERSION_CONFLICT':409, 'ID_CONFLICT':409, 'INSUFFICIENT_STOCK':409}.get(code, 400))
        if not permitted(provider.access(rec['token']), payload):
            raise failure('ACCESS_DENIED', 403)
        return result

    @app.get('/inventory')
    @app.get('/inventory/new')
    @app.get('/inventory/<uuid:ident>')
    def inventory_page(ident=None):
        return app.response_class((root/'static/inventory.html').read_bytes(), mimetype='text/html')

    @app.get('/inventory.js')
    def inventory_script():
        return app.response_class((root/'static/inventory.js').read_bytes(), mimetype='text/javascript')

    @app.get('/api/inventory')
    def inventory_list():
        return jsonify(rpc({'op':'list','mode':request.args.get('mode','test'),'q':request.args.get('q',''),'state':request.args.get('state','active'),'page':request.args.get('page','1')}))

    @app.get('/api/inventory/<uuid:ident>')
    def inventory_detail(ident):
        return jsonify(rpc({'op':'get','id':str(ident),'page':request.args.get('page','1')}))

    @app.get('/api/inventory/movements/<uuid:ident>')
    def inventory_movement(ident):
        return jsonify(rpc({'op':'movement','id':str(ident)}))

    @app.post('/api/inventory/save')
    def inventory_save():
        request.max_content_length=10000
        body=request.get_json()
        if isinstance(body, dict) and body.get('op') == 'create':
            if (set(body) != {'op','id','is_test','active','data','opening_quantity'}
                    or not isinstance(body['id'], str) or not UUID.fullmatch(body['id'])
                    or type(body['is_test']) is not bool or type(body['active']) is not bool
                    or not isinstance(body['data'], dict)
                    or not isinstance(body['opening_quantity'], str)
                    or not re.fullmatch(r'(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?', body['opening_quantity'])):
                raise failure('INVALID_REQUEST', 400)
            return jsonify(rpc(body))
        if not isinstance(body,dict) or set(body)!={'op','id','version','is_test','active','data'} or body.get('op')!='save' or type(body.get('version')) is not int or type(body.get('is_test')) is not bool or type(body.get('active')) is not bool:
            raise failure('INVALID_REQUEST',400)
        return jsonify(rpc(body))

    @app.post('/api/inventory/move')
    def inventory_move():
        request.max_content_length=10000
        body=request.get_json()
        if not isinstance(body,dict) or set(body)!={'op','id','request_id','version','kind','quantity','reference','reason','confirm'} or body.get('op')!='move' or body.get('kind') not in ('receive','issue','count') or body.get('confirm') is not True or type(body.get('version')) is not int or any(not isinstance(body.get(k),str) for k in ('id','request_id','quantity','reference','reason')):
            raise failure('INVALID_REQUEST',400)
        return jsonify(rpc(body))

    @app.get('/api/inventory/<uuid:ident>/labels.pdf')
    def inventory_labels(ident):
        from inventory_labels import render
        raw_copies=request.args.get('copies','1')
        layout=request.args.get('layout','label')
        if len(raw_copies)>3 or not raw_copies.isascii() or not raw_copies.isdigit() or not 1<=int(raw_copies)<=100 or layout not in ('label','sheet'):
            raise failure('INVALID_LABEL_REQUEST',400)
        row=rpc({'op':'get','id':str(ident),'page':'1'})['data']
        blob=render(row,int(raw_copies),layout)
        # Recheck access after generating the document as well.
        rec,me=session()
        if not can(me,'inventory.view'):raise failure('ACCESS_DENIED',403)
        response=app.response_class(blob,mimetype='application/pdf')
        response.headers['Content-Disposition']='attachment; filename="CustomU_Stock_'+row['barcode']+'.pdf"'
        return response
