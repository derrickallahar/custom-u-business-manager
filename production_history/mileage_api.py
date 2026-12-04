"""Authenticated mileage claims, mediated through existing sessions and gateway."""
import base64
import binascii
import json
from flask import request, jsonify, make_response
from mileage_photo import pair

OPS = frozenset({'available','home','list','vehicle','price','submit','get','review','cash','cash_paid','cancel'})
PAY_OPS = frozenset({'routes','link','unlink'})

def install(app, provider, session, enabled, root, failure):
    def account(mode):
        if not enabled or mode not in {'test','live'}:
            raise failure('NOT_FOUND',404)
        return session()

    def call(mode, data):
        rec, user = account(mode)
        if data.get('op') in PAY_OPS and (user.get('role')!='admin' or mode!='live'):
            raise failure('ACCESS_DENIED',403)
        from device_access import digest
        rpc='custom_u_mileage_payroll_168' if data.get('op') in PAY_OPS else 'custom_u_mileage_claims_168'
        answer=json.loads(provider.call('/rest/v1/rpc/'+rpc,rec['token'],
          {'payload':{**data,'mode':mode,'device_digest':digest()}},limit=2000000))
        if not isinstance(answer,dict):
            raise failure('INVALID_PROVIDER_RESPONSE',503)
        _, after = account(mode)
        if any(after.get(k)!=user.get(k) for k in ('user_id','role')):
            raise failure('ACCESS_DENIED',403)
        if answer.get('error'):
            code=answer['error']
            status=403 if code in ('ACCESS_DENIED','APPROVED_COMPUTER_REQUIRED','INDEPENDENT_ADMIN_REQUIRED') else 404 if code in ('NOT_FOUND','MILEAGE_DISABLED') else 409
            raise failure(code,status)
        return answer

    @app.get('/hr/mileage/<mode>')
    def mileage_page(mode):
        account(mode)
        return app.response_class((root/'static/mileage.html').read_bytes(),mimetype='text/html')

    @app.get('/mileage-nav-168.js')
    def mileage_nav_script():
        return app.response_class((root/'static/mileage_nav.js').read_bytes(),mimetype='text/javascript')

    @app.get('/mileage-168.js')
    def mileage_script():
        return app.response_class((root/'static/mileage.js').read_bytes(),mimetype='text/javascript')

    @app.post('/api/hr/mileage/<mode>')
    def mileage_action(mode):
        account(mode)
        request.max_content_length=14100000
        p=request.get_json()
        if not isinstance(p,dict) or not isinstance(p.get('op'),str) or p['op'] not in OPS | PAY_OPS or {'mode','device_digest'} & p.keys():
            raise failure('INVALID_MILEAGE_INPUT',400)
        if p['op']=='submit':
            try:
                p1,p2=pair(p.get('opening_photo'),p.get('closing_photo'))
            except (ValueError,TypeError):
                raise failure('USE_TWO_DIFFERENT_READABLE_PHOTOS',400) from None
            p={**p,'opening_photo':base64.b64encode(p1.data).decode('ascii'),'closing_photo':base64.b64encode(p2.data).decode('ascii')}
        elif request.content_length is None or request.content_length>4096:
            raise failure('INVALID_MILEAGE_INPUT',400)
        return jsonify(call(mode,p))

    @app.get('/api/hr/mileage/<mode>/<uuid:ident>/<int:revision>/<slot>.jpg')
    def mileage_image(mode,ident,revision,slot):
        if slot not in {'opening','closing'}:
            raise failure('NOT_FOUND',404)
        answer=call(mode,{'op':'image','id':str(ident),'revision':revision,'slot':slot})
        try:
            raw=base64.b64decode(''.join(answer['jpeg'].split()),validate=True)
        except (KeyError,TypeError,AttributeError,ValueError,binascii.Error):
            raise failure('INVALID_MILEAGE_IMAGE',503) from None
        if not raw.startswith(b'\xff\xd8\xff') or len(raw)>1200000:
            raise failure('INVALID_MILEAGE_IMAGE',503)
        r=make_response(raw)
        r.headers.update({'Content-Type':'image/jpeg','Content-Disposition':'inline; filename="odometer-'+slot+'.jpg"',
                         'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})
        return r
