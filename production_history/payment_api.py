"""Authorized manual payment records, printable receipts, and automatic client email."""
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from staff_access import allowed
from flask import request,jsonify
from workspace_codec import parse
from payment_print import render_receipt
from email_delivery import Resend, Settings, address, identifier
from payment_receipt_mail import ENDPOINT, Runner

def install(app,provider,session,enabled,root,failure):
    try:settings=Settings()
    except ValueError:settings=None
    app.extensions['payment_receipt_transport']=Resend(settings.api_key) if settings and settings.ready else None
    pool=ThreadPoolExecutor(max_workers=2,thread_name_prefix='payment-receipt')
    capacity=BoundedSemaphore(24)
    sdk=Runner(provider,settings,None)

    def discover_address(invoice):
        snap=invoice.get('quote_snapshot') or {}
        c=snap.get('contact_snapshot') or {}
        contact=c.get('email')
        try:return address(contact if isinstance(contact,str) and contact.strip() else (snap.get('customer_snapshot') or {}).get('email'))
        except ValueError:return None

    def dispatch(payment_id=None,invoice_id=None):
        try:
            transport=app.extensions.get('payment_receipt_transport')
            if transport is not None:Runner(provider,settings,transport).dispatch(payment_id,invoice_id)
        except Exception:app.logger.warning('Payment receipt dispatch could not finish')
        finally:capacity.release()

    def kick(**values):
        if not capacity.acquire(blocking=False):return
        try:pool.submit(dispatch,**values)
        except RuntimeError:capacity.release()

    def gate(payload=None):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not allowed(me,'payments',payload):raise failure('ACCESS_DENIED',403)
        return rec
    def rpc(payload):
        rec=gate(payload);op=payload['op']
        endpoint='/rest/v1/rpc/custom_u_payments_099'
        command=payload
        if sdk.live() and op in ('record','invoice'):
            endpoint=ENDPOINT
            if op=='record':
                _,actor=session()
                command=sdk.signed(payload,actor['user_id'])
        r=parse(provider.call(endpoint,rec['token'],{'payload':command},limit=2*1024*1024))
        # This explicit error is before the payment RPC ran. Never fall back
        # after an ambiguous connection failure or a possibly committed write.
        if endpoint==ENDPOINT and op=='record' and isinstance(r,dict) and r.get('error')=='RECEIPT_AUTH_REQUIRED':
            r=parse(provider.call('/rest/v1/rpc/custom_u_payments_099',rec['token'],{'payload':payload},limit=2*1024*1024))
        if not isinstance(r,dict):raise failure('INVALID_PROVIDER_RESPONSE')
        if 'error' in r:raise failure(r['error'],{'ACCESS_DENIED':403,'NOT_FOUND':404,'BALANCE_CHANGED':409,'ID_CONFLICT':409,'ALREADY_REVERSED':409,'FINALISED_INVOICE_REQUIRED':409,'RECEIPT_AUTH_REQUIRED':503}.get(r['error'],400))
        me=provider.access(rec['token'])
        if not allowed(me,'payments',payload):raise failure('ACCESS_DENIED',403)
        return r
    @app.get('/payments')
    def payment_page():return app.response_class((root/'static/payments.html').read_bytes(),mimetype='text/html')
    @app.get('/payments.js')
    def payment_script():return app.response_class((root/'static/payments.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/payments')
    def payment_listing():return jsonify(rpc({'op':'list','q':request.args.get('q',''),'page':request.args.get('page','1')}))
    @app.get('/api/payments/invoice/<ident>')
    def payment_invoice(ident):
        r=rpc({'op':'invoice','invoice_id':ident})
        live=sdk.live() and r['invoice'].get('is_test') is False
        r['receipt_email_available']=live
        r['receipt_email_to']=discover_address(r['invoice']) if live else None
        if live and 'queued' in r.get('receipt_email_states',{}).values():kick(invoice_id=identifier(ident))
        return jsonify(r)
    @app.post('/api/payments/save')
    def payment_save():
        gate();request.max_content_length=16384;body=request.get_json()
        if not isinstance(body,dict) or body.get('op') not in ('record','reverse'):raise failure('INVALID_REQUEST',400)
        result=rpc(body)
        if body['op']=='record' and result.get('receipt_email_state')=='queued':kick(payment_id=identifier(result['payment']['id']))
        elif body['op']=='record' and 'receipt_email_state' not in result:
            result['receipt_email_state']='test' if result['payment']['is_test'] else 'unavailable'
        return jsonify(result)
    @app.get('/payments/<ident>/print')
    def payment_printable(ident):
        r=rpc({'op':'receipt','id':ident});return app.response_class(render_receipt(r['invoice'],r['payment']),mimetype='text/html')
