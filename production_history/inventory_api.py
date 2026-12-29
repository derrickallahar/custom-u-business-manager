"""Barcode stock records and immutable movements using the existing staff session."""
from flask import request, jsonify
from staff_access import can
from workspace_codec import parse
import re

UUID = re.compile(r'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$')

def valid_shade(value):
    return value is None or (isinstance(value,str) and re.fullmatch(r'#[a-fA-F0-9]{6}',value) is not None)


def install(app, provider, session, enabled, root, failure):
    from inventory_sales import install as install_sales_lookup
    install_sales_lookup(app, provider, session, enabled, failure)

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

    def stocktake(payload, owner=None):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        def allowed(user):
            if not can(user,'inventory.view'):return False
            if payload['op'] in ('unlink','edit'):return user.get('role')=='admin'
            if payload['op'] in ('catalogue','prepare') and not can(user,'products.view'):return False
            return payload['op'] in ('list','get','labels','detail') or (can(user,'inventory.receive') and can(user,'inventory.issue'))
        if not allowed(me) or not me.get('user_id') or (owner and me['user_id']!=owner):
            raise failure('ACCESS_DENIED',403)
        if payload.get('mode') not in ('test','live'):raise failure('INVALID_REQUEST',400)
        endpoint={'detail':'custom_u_stock_colours_190','create':'custom_u_stock_shades_191',
                  'shade':'custom_u_stock_shades_191'}.get(payload['op'],'custom_u_stocktake_188')
        result=parse(provider.call('/rest/v1/rpc/'+endpoint,rec['token'],{'payload':payload},limit=4*1024*1024))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if 'error' in result:
            code=result['error']
            raise failure(code,{'ACCESS_DENIED':403,'NOT_FOUND':404,'CODE_IN_USE':409,
                               'VERSION_CONFLICT':409,'ID_CONFLICT':409,'ALREADY_COUNTED':409,
                               'SHADE_CONFLICT':409,'DUPLICATE_COLOUR':409,'GROUP_CHANGED':409,'GROUP_EXISTS':409}.get(code,400))
        after=provider.access(rec['token'])
        if after.get('user_id')!=me['user_id'] or not allowed(after):raise failure('ACCESS_DENIED',403)
        return result

    @app.get('/barcode-input.js')
    def barcode_input_script():
        return app.response_class((root/'static/barcode-input.js').read_bytes(),mimetype='text/javascript')

    @app.get('/sales-scanner.js')
    def sales_scanner_script():
        return app.response_class((root/'static/sales-scanner.js').read_bytes(),mimetype='text/javascript')

    @app.get('/colour-wheel.js')
    def stock_wheel_script():
        return app.response_class((root/'static/colour-wheel.js').read_bytes(),mimetype='text/javascript')

    @app.post('/api/inventory/colours/shade')
    def stock_shade():
        request.max_content_length=1024
        body=request.get_json()
        if (not isinstance(body,dict) or set(body)!={'mode','id','hex','previous'}
                or not isinstance(body['id'],str) or not UUID.fullmatch(body['id'])):
            raise failure('INVALID_REQUEST',400)
        if not valid_shade(body['hex']) or not valid_shade(body['previous']):
            raise failure('INVALID_SHADE',400)
        return jsonify(stocktake({'op':'shade',**body}))

    @app.get('/stock-colours.js')
    def stock_colours_script():
        return app.response_class((root/'static/stock-colours.js').read_bytes(),mimetype='text/javascript')

    @app.post('/api/inventory/colours')
    def stock_colours():
        request.max_content_length=32000
        body=request.get_json()
        fields={'request_id','mode','source_id','version','template','base_variant','rows','confirm'}
        if (not isinstance(body,dict) or set(body)!=fields or body['confirm'] is not True
            or not isinstance(body['request_id'],str) or not UUID.fullmatch(body['request_id'])
            or not isinstance(body['base_variant'],str) or len(body['base_variant'])>120
            or not isinstance(body['rows'],list) or not 1<=len(body['rows'])<=24):
            raise failure('INVALID_REQUEST',400)
        if body['source_id'] is None:
            if body['version'] is not None or not isinstance(body['template'],dict):
                raise failure('INVALID_REQUEST',400)
        elif (not isinstance(body['source_id'],str) or not UUID.fullmatch(body['source_id'])
              or type(body['version']) is not int or body['version']<0 or body['template'] is not None):
            raise failure('INVALID_REQUEST',400)
        for row in body['rows']:
            if (not isinstance(row,dict) or set(row)-{'hex'}!={'colour','quantity','location'}
                or not all(isinstance(row[k],str) for k in ('colour','quantity','location')) or not row['colour'].strip()
                or len(row['colour'])>60 or len(row['location'])>120):
                raise failure('INVALID_COLOUR',400)
            if not valid_shade(row.get('hex')):
                raise failure('INVALID_SHADE',400)
            if not re.fullmatch(r'(0|[1-9][0-9]{0,8})([.][0-9]{1,3})?',row['quantity']):
                raise failure('INVALID_OPENING',400)
        result=stocktake({'op':'create',**body})
        ids=result.get('created_ids')
        if (not isinstance(ids,list) or len(ids)!=len(body['rows'])
                or not all(isinstance(i,str) and UUID.fullmatch(i) for i in ids) or len(set(ids))!=len(ids)):
            raise failure('INVALID_PROVIDER_RESPONSE')
        return jsonify(result)

    @app.get('/stock-catalogue.js')
    def stock_catalogue_script():
        return app.response_class((root/'static/stock_catalogue.js').read_bytes(),mimetype='text/javascript')

    @app.get('/api/inventory/catalogue')
    def stock_catalogue():
        return jsonify(stocktake({'op':'catalogue','mode':request.args.get('mode')}))

    @app.post('/api/inventory/stocktake')
    def stocktake_action():
        request.max_content_length=8000
        body=request.get_json()
        fields={'prepare':{'product_id','variant','kind','unit'},'opening':{'id','quantity','location','version'},
                'edit':{'id','version','active','data'},
                'link':{'id','code'},'unlink':{'id','code'}}
        op=body.get('op') if isinstance(body,dict) else None
        if (not isinstance(op,str) or op not in fields or body.get('confirm') is not True or
                set(body)!=fields[op]|{'op','mode','confirm'} or
                any(not isinstance(body[k],str) for k in fields[op]-{'version','data','active'}) or
                ('version' in body and type(body['version']) is not int) or
                (op=='edit' and (type(body['active']) is not bool or not isinstance(body['data'],dict))) or
                not UUID.fullmatch(body.get('product_id') or body.get('id') or '')):
            raise failure('INVALID_REQUEST',400)
        return jsonify(stocktake(body))

    @app.post('/api/inventory/labels.pdf')
    def stocktake_labels():
        from inventory_labels import render_batch
        request.max_content_length=8000
        body=request.get_json()
        if (not isinstance(body,dict) or set(body)!={'mode','ids'} or not isinstance(body['ids'],list)
                or not 1<=len(body['ids'])<=100 or any(not isinstance(k,str) or not UUID.fullmatch(k) for k in body['ids'])
                or len(body['ids'])!=len(set(body['ids']))):
            raise failure('INVALID_LABEL_REQUEST',400)
        _,me=session()
        items=stocktake({'op':'labels',**body},me['user_id'])['data']
        if ([i['id'] for i in items]!=body['ids'] or any(i['is_test']!=(body['mode']=='test') for i in items)):
            raise failure('INVALID_PROVIDER_RESPONSE')
        blob=render_batch(items)
        _,after=session()
        if after.get('user_id')!=me['user_id'] or not can(after,'inventory.view'):raise failure('ACCESS_DENIED',403)
        result=app.response_class(blob,mimetype='application/pdf')
        result.headers['Content-Disposition']='attachment; filename="Stock-'+body['mode']+'-labels.pdf"'
        result.headers['Cache-Control']='private, no-store'
        return result

    def stock_detail(ident,page):
        if request.args.get('stocktake')=='1':
            return stocktake({'op':'detail','mode':request.args.get('mode'),'id':str(ident),'page':page})
        return rpc({'op':'get','id':str(ident),'page':page})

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
        query=stocktake if request.args.get('stocktake')=='1' else rpc
        return jsonify(query({'op':'list','mode':request.args.get('mode','test'),'q':request.args.get('q',''),'state':request.args.get('state','active'),'page':request.args.get('page','1')}))

    @app.get('/api/inventory/<uuid:ident>')
    def inventory_detail(ident):
        return jsonify(stock_detail(ident,request.args.get('page','1')))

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
        row=stock_detail(ident,'1')['data']
        blob=render(row,int(raw_copies),layout)
        # Recheck access after generating the document as well.
        rec,me=session()
        if not can(me,'inventory.view'):raise failure('ACCESS_DENIED',403)
        response=app.response_class(blob,mimetype='application/pdf')
        response.headers['Content-Disposition']='attachment; filename="CustomU_Stock_'+row['barcode']+'.pdf"'
        return response
