"""Explicit review then send. Persist a single attempt before any provider call."""
import base64,hashlib,uuid,re
from flask import request,jsonify,make_response
from reportlab.platypus.doctemplate import LayoutError
from staff_access import can
from workspace_codec import parse
from email_delivery import Settings,Resend,recipient_lists,reply_route,clean,identifier,checked_pdf,canonical,MAX_PDF
from document_pdf import render_document
from catalogue_pdf import render_catalogue
from email_signature import current_sender,footer,split_signature,email_parts
from email_templates import document_defaults,verified_invoice_revision

AREAS={'quote':'quotes','invoice':'invoices','catalogue':'products'}
def key_check(value,pattern):
    if not value:return 'MISSING'
    if value!=value.strip():return 'EXTRA_WHITESPACE'
    return 'FORMAT_OK' if re.fullmatch(pattern,value) else 'INVALID_FORMAT'

def local_setup(config):
    # Only fixed labels leave the server: no values, fragments, hashes or lengths.
    if config is None:return 'EMAIL_SETTINGS_INVALID',{'resend_key':'NOT_CHECKED','signing_key':'NOT_CHECKED','database':'NOT_CHECKED'}
    checks={'resend_key':key_check(config.api_key,r're_[A-Za-z0-9_-]{10,200}'),'signing_key':key_check(config.secret,r'[a-f0-9]{64}'),'database':'NOT_CHECKED'}
    for key,prefix in [('resend_key','EMAIL_API_KEY_'),('signing_key','EMAIL_SIGNING_KEY_')]:
        if checks[key]!='FORMAT_OK':return prefix+checks[key],checks
    return 'EMAIL_DATABASE_NOT_CHECKED',checks

SETUP_FAILURES={'EMAIL_SERVER_AUTH_REQUIRED':'EMAIL_SETUP_SIGNATURE_REJECTED',
    'PROVIDER_UNAVAILABLE':'EMAIL_DATABASE_UNREACHABLE',
    'PROVIDER_REQUEST_FAILED':'EMAIL_DATABASE_REQUEST_FAILED',
    'SIGN_IN_OR_ACCESS_REJECTED':'EMAIL_DATABASE_ACCESS_REJECTED',
    'PLEASE_WAIT_AND_TRY_AGAIN':'EMAIL_DATABASE_BUSY'}
def permitted(me,kind,write=False):
    area=AREAS.get(kind) if isinstance(kind,str) else None
    return bool(area and can(me,area+'.view') and (kind!='catalogue' or can(me,'customers.view')) and (not write or can(me,area+'.send')))

def install(app,provider,session,enabled,root,failure):
    try:config=Settings()
    except ValueError:config=None
    transport=Resend(config.api_key) if config and config.ready else None
    app.extensions['email_transport']=transport
    memory_lock=app.extensions['catalogue_memory_lock']
    def gate(kind,write=False):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not permitted(me,kind,write):raise failure('ACCESS_DENIED',403)
        return rec,me
    def checked(rec,kind,write=False):
        me=provider.access(rec['token'])
        if not permitted(me,kind,write):raise failure('ACCESS_DENIED',403)
        return me
    def call(rec,payload,signed=False,me=None):
        if signed:
            if not config or not config.ready:raise failure('EMAIL_NOT_CONFIGURED',409)
            payload=config.signed_rpc(payload,(me or provider.access(rec['token'])).get('user_id',''))
        result=parse(provider.call('/rest/v1/rpc/custom_u_email_159',rec['token'],{'payload':payload},limit=2200000))
        if not isinstance(result,dict):raise failure('EMAIL_RECORD_UNCERTAIN',503)
        if result.get('error'):raise failure(result['error'],403 if result['error']=='ACCESS_DENIED' else 404 if result['error']=='NOT_FOUND' else 409)
        return result
    def source(rec,kind,ident,pdf=False):
        endpoint={'quote':'custom_u_quotes_097','invoice':'custom_u_invoices_114','catalogue':'custom_u_client_catalogues_108'}[kind]
        result=parse(provider.call('/rest/v1/rpc/'+endpoint,rec['token'],{'payload':{'op':'document' if kind=='catalogue' and pdf else 'get','id':ident}},limit=9000000))
        if not isinstance(result,dict) or not isinstance(result.get('data'),dict):raise failure(result.get('error','INVALID_PROVIDER_RESPONSE') if isinstance(result,dict) else 'INVALID_PROVIDER_RESPONSE',409)
        r=result['data'];checked(rec,kind,pdf)
        ready=r.get('active') is True if kind=='catalogue' else r.get('status')=='issued'
        if pdf and not ready:raise failure('EMAIL_DOCUMENT_NOT_READY',409)
        summary=result.get('payment_summary') if kind=='invoice' else None
        if not pdf:return r,ready,None,summary
        try:raw=render_catalogue(r,result['assets']) if kind=='catalogue' else render_document(kind,r,result['payment_summary']) if kind=='invoice' else render_document(kind,r,customer_review=True)
        except (ValueError,KeyError,TypeError,LayoutError):raise failure('EMAIL_PDF_INVALID',409) from None
        if len(raw)>MAX_PDF:raise failure('EMAIL_PDF_TOO_LARGE',409)
        return r,ready,raw,summary
    def values():
        request.max_content_length=24000
        data=request.get_json()
        if not isinstance(data,dict):raise failure('INVALID_REQUEST',400)
        return data
    def valid(fn,*args):
        try:return fn(*args)
        except ValueError as exc:raise failure(str(exc),400) from None
    def output(row):return {k:v for k,v in row.items() if k!='pdf_base64'}
    @app.get('/email')
    def email_page():return app.response_class((root/'static/email.html').read_bytes(),mimetype='text/html')
    @app.get('/email.js')
    def email_script():return app.response_class((root/'static/email.js').read_bytes(),mimetype='text/javascript')
    @app.get('/email-signature.js')
    def email_signature_script():return app.response_class((root/'static/email-signature.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/email/context')
    def email_context():
        kind=request.args.get('kind');ident=valid(identifier,request.args.get('id'));rec,me=gate(kind)
        r,ready,_,summary=source(rec,kind,ident)
        q=r.get('quote_snapshot',r);contact=q.get('contact_snapshot') or {};buyer=q.get('customer_snapshot') or {}
        test=bool(not config or config.test_mode or kind=='invoice' and r.get('is_test'))
        number=r.get('number',r.get('title','Catalogue'))
        setup_code,setup_checks=local_setup(config)
        configured=False
        if config and config.ready:
            try:
                identifier(me.get('user_id',''))
            except ValueError:setup_code='EMAIL_SETUP_SESSION_INVALID'
            else:
                try:
                    configured=call(rec,{'op':'health'},True,me).get('ready') is True
                    setup_code='EMAIL_SETUP_READY' if configured else 'EMAIL_DATABASE_RESPONSE_INVALID'
                except failure as exc:
                    if exc.code in ('ACCESS_DENIED','LOGIN_REQUIRED'):raise
                    setup_code=SETUP_FAILURES.get(exc.code,'EMAIL_DATABASE_CHECK_FAILED')
                except (ValueError,TypeError,KeyError):setup_code='EMAIL_DATABASE_RESPONSE_INVALID'
            setup_checks['database']=setup_code
        checked(rec,kind)
        recipient=(config.test_to if config else '') if test else contact.get('email') or buyer.get('email') or ''
        return jsonify(build='159',setup_code=setup_code,setup_checks=setup_checks,kind=kind,id=ident,number=number,version=r['version'],ready=ready,send_allowed=permitted(me,kind,True),configured=configured,test_delivery=test,
          recipient=recipient,sender=config.sender if config else '',reply_to=me.get('email',''),admin_reply_to=config.reply_to if config else '',
          **document_defaults(kind,r,summary,number,recipient,test),test_recipient=config.test_to if config else '')
    @app.get('/api/email/history')
    def email_history():
        kind=request.args.get('kind');rec,_=gate(kind);ident=valid(identifier,request.args.get('id'))
        result=call(rec,{'op':'list','kind':kind,'document_id':ident});checked(rec,kind);return jsonify(result)
    @app.get('/api/email/<ident>/pdf')
    def email_pdf(ident):
        rec,_=session();valid(identifier,ident)
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        row=call(rec,{'op':'get','id':ident})['data'];checked(rec,row['kind']);raw=valid(checked_pdf,row)
        r=make_response(raw);r.headers['Content-Type']='application/pdf';r.headers['Content-Disposition']='inline; filename="'+row['pdf_filename']+'"';return r
    @app.post('/api/email/preview')
    def email_preview():
        data=values()
        keys=set(data)-{'copy_admin_reply','invoice_source_revision'}
        legacy=keys=={'kind','id','recipient','subject','message'}
        if not legacy and keys!={'kind','id','to_recipients','cc_recipients','subject','message'}:raise failure('INVALID_REQUEST',400)
        kind=data['kind'];rec,me=gate(kind,True)
        expected=data.get('invoice_source_revision')
        if 'invoice_source_revision' in data and (kind!='invoice' or not isinstance(expected,dict) or set(expected)!={'document_version','ledger_version'}
                or any(type(v) is not int or v<0 for v in expected.values())):raise failure('INVALID_REQUEST',400)
        if not config or not config.ready:raise failure('EMAIL_NOT_CONFIGURED',409)
        ident=valid(identifier,data['id']);to,cc=valid(recipient_lists,[data['recipient']] if legacy else data['to_recipients'],[] if legacy else data['cc_recipients']);subject=valid(clean,data['subject'],160,True);message=valid(clean,data['message'],2800)
        call(rec,{'op':'health'},True,me)
        if not memory_lock.acquire(False):raise failure('EMAIL_PREVIEW_BUSY',429)
        try:r,_,raw,summary=source(rec,kind,ident,True)
        finally:memory_lock.release()
        if expected is not None and expected!=verified_invoice_revision(r,summary):raise failure('EMAIL_INVOICE_PAYMENT_CHANGED',409)
        test=config.test_mode or kind=='invoice' and r.get('is_test',False)
        if test and (to!=[config.test_to] or cc):raise failure('EMAIL_TEST_RECIPIENT_ONLY',409)
        email_id=str(uuid.uuid4())
        if kind=='quote':
            from quote_response_api import review_link
            message+='\n\nReview this quote and approve, request changes or decline:\n'+review_link(config,app.config['CUSTOMU_PUBLIC_ORIGIN'],email_id)+'\n\nPlease submit your response on that page. Simply opening the link does not approve the quote.'
        if test:
            if not subject.startswith('TEST - '):subject='TEST - '+subject
            message='TEST DELIVERY - for internal checking only.\n\n'+message
        sender=current_sender(provider,rec,me,failure)
        route=valid(reply_route,sender['email'],config.reply_to,data.get('copy_admin_reply',False))
        message+=footer(sender)
        subject=valid(clean,subject,160,True);number=r.get('number',r.get('title','Catalogue'))
        packet={'id':email_id,'kind':kind,'document_id':ident,'document_version':r['version'],'document_number':number,'recipient':to[0],'to_recipients':to,'cc_recipients':cc,'subject':subject,'message':message,'sender':config.sender,'reply_to':route,'test_delivery':bool(test),'pdf_sha256':hashlib.sha256(raw).hexdigest(),'pdf_filename':'CustomU_'+kind+'_'+ident+'.pdf'}
        checked(rec,kind,True)
        return jsonify(review_token=config.review(packet,rec['token']),pdf_base64=base64.b64encode(raw).decode(),data=packet,email_preview=email_parts(packet))
    @app.post('/api/email/send')
    def email_send():
        data=values()
        if set(data)!={'review_token','confirm'} or data['confirm'] is not True:raise failure('EMAIL_CONFIRM_REQUIRED',400)
        rec,_=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if not config or not config.ready:raise failure('EMAIL_NOT_CONFIGURED',409)
        packet=valid(config.read_review,data['review_token'],rec['token']);kind=packet['kind'];me=checked(rec,kind,True)
        if packet['sender']!=config.sender:raise failure('EMAIL_REVIEW_EXPIRED',409)
        if not all(k in packet for k in ('to_recipients','cc_recipients')):raise failure('EMAIL_REVIEW_EXPIRED',409)
        # A repeated browser request returns recorded state, even after the source
        # was archived; it must never initiate a second provider call.
        history=call(rec,{'op':'list','kind':kind,'document_id':packet['document_id']})['data']
        for old in history:
            if old['id']==packet['id']:
                checked(rec,kind,True);return jsonify(data=old,existing=True)
        sender=current_sender(provider,rec,me,failure)
        if split_signature(packet['message'])[1]!=sender or packet['reply_to'] not in (
                reply_route(sender['email'],config.reply_to),reply_route(sender['email'],config.reply_to,True)):
            raise failure('EMAIL_REVIEW_EXPIRED',409)
        if not memory_lock.acquire(False):raise failure('EMAIL_PREVIEW_BUSY',429)
        try:r,_,raw,_=source(rec,kind,packet['document_id'],True)
        finally:memory_lock.release()
        test=bool(config.test_mode or kind=='invoice' and r.get('is_test',False))
        if test!=packet['test_delivery'] or test and (packet.get('to_recipients')!=[config.test_to] or packet.get('cc_recipients')):raise failure('EMAIL_REVIEW_EXPIRED',409)
        if r['version']!=packet['document_version'] or hashlib.sha256(raw).hexdigest()!=packet['pdf_sha256']:raise failure('EMAIL_DOCUMENT_CHANGED',409)
        claim={k:v for k,v in packet.items() if k not in ('session','expires')};claim.update(op='claim',pdf_base64=base64.b64encode(raw).decode())
        result=call(rec,claim,True,me)
        if result.get('send_now') is not True:checked(rec,kind,True);return jsonify(data=result['data'],existing=True)
        # Read back committed frozen data before calling Resend. An ambiguous DB
        # result stops here. Subsequent requests only display the persisted state.
        row=call(rec,{'op':'get','id':packet['id']})['data']
        if any(row.get(k)!=v for k,v in claim.items() if k!='op') or row.get('state')!='attempted':raise failure('EMAIL_RECORD_UNCERTAIN',503)
        checked(rec,kind,True)
        state,provider_id,code=app.extensions['email_transport'].send(row)
        try:
            final=call(rec,{'op':'settle','id':row['id'],'state':state,'provider_id':provider_id,'error_code':code},True)
            checked(rec,kind,True);return jsonify(data=final['data'],existing=False)
        except failure as exc:
            if exc.status in (401,403):raise
            raise failure('EMAIL_RECORD_UNCERTAIN',503) from None
