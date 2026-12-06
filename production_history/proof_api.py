"""Private proof editor, deterministic PDFs, and explicit reviewed email sends."""
import base64,hashlib,json,threading,time,uuid
from flask import request,jsonify,make_response
from email_delivery import Settings,Resend,canonical,identifier,checked_pdf,address,reply_route,clean
from staff_access import can
from product_images import encode_image,MAX_INPUT
from proof_data import validate_data
from email_signature import current_sender,footer
from proof_pdf import render_proof
from proof_email import INTRO,ENDING,proof_email_parts
from proof_response_api import signature,review_link
from email_templates import proof_email_defaults

def install(app,provider,session,enabled,root,failure,origin):
    try:config=Settings()
    except ValueError:config=None
    app.extensions['proof_email_transport']=Resend(config.api_key) if config and config.ready else None
    lock=app.extensions.get('catalogue_memory_lock',threading.Lock())
    def gate(cap='products.view'):
        rec,me=session()
        if not enabled or not all(can(me,k) for k in ('products.view','customers.view',cap)):raise failure('ACCESS_DENIED',403)
        return rec,me
    def rpc(p,cap='products.view',signed=False):
        rec,me=gate(cap);body=p
        if signed:
            if not config or not config.secret:raise failure('PROOF_CONFIGURATION_REQUIRED',409)
            message=canonical({'payload':p,'actor_id':me['user_id'],'expires':int(time.time())+90})
            body={'op':'signed','message':message,'signature':signature(config,'proof-staff',message)}
        d=json.loads(provider.call('/rest/v1/rpc/custom_u_proof_staff_135',rec['token'],{'p':body},limit=6500000))
        if not isinstance(d,dict):raise failure('INVALID_PROVIDER_RESPONSE',503)
        if d.get('error'):raise failure(d['error'],403 if d['error']=='ACCESS_DENIED' else 409)
        after=provider.access(rec['token'])
        if after.get('user_id')!=me['user_id'] or not all(can(after,k) for k in ('products.view','customers.view',cap)):raise failure('ACCESS_DENIED',403)
        return d
    def body(limit):
        request.max_content_length=limit;value=request.get_json()
        if not isinstance(value,dict):raise failure('INVALID_REQUEST',400)
        return value
    def pdf(row,images):
        try:
            raw=render_proof(row,images)
            packet={'pdf_base64':base64.b64encode(raw).decode(),'pdf_sha256':hashlib.sha256(raw).hexdigest(),'pdf_filename':'CustomU_'+row['number']+'_r'+str(row['version'])+'.pdf'}
            checked_pdf(packet);return packet
        except (ValueError,KeyError,TypeError):raise failure('PROOF_PDF_INVALID_OR_TOO_LARGE',409) from None
    @app.get('/proofs')
    def proofs_page():return app.response_class((root/'static/proofs.html').read_bytes(),mimetype='text/html')
    @app.get('/proofs.js')
    def proofs_script():return app.response_class((root/'static/proofs.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/proofs')
    def proof_list():return jsonify(rpc({'op':'list','q':request.args.get('q',''),'page':request.args.get('page','1')}))
    @app.get('/api/proofs/<ident>')
    def proof_get(ident):
        d=rpc({'op':'get','id':ident,'version':request.args.get('version') or None})
        return jsonify(**d,email_defaults=proof_email_defaults(d['data']))
    @app.post('/api/proofs/image')
    def proof_image():
        gate('products.edit');b=body(17000000)
        if set(b)!={'content_base64'} or not isinstance(b['content_base64'],str) or len(b['content_base64'])>16000000:raise failure('INVALID_IMAGE',400)
        if not lock.acquire(blocking=False):raise failure('PROOF_BUSY',429)
        try:
            try:raw=base64.b64decode(b['content_base64'],validate=True);image=encode_image(raw)
            except (ValueError,TypeError):raise failure('INVALID_IMAGE',400) from None
            gate('products.edit');return jsonify(image=image)
        finally:lock.release()
    @app.post('/api/proofs/save')
    def proof_save():
        _,me=gate('products.edit');b=body(6200000)
        if set(b)!={'id','version','customer_id','data','images'}:raise failure('INVALID_REQUEST',400)
        if not lock.acquire(blocking=False):raise failure('PROOF_BUSY',429)
        try:
            try:
                identifier(b['id']);identifier(b['customer_id'])
                if type(b['version']) is not int or not 0<=b['version']<1000000:raise ValueError()
                b['data'],b['images']=validate_data(b['data'],b['images'])
            except (ValueError,TypeError,KeyError):raise failure('INVALID_PROOF',400) from None
            return jsonify(rpc({'op':'save',**b},'products.edit',True))
        finally:lock.release()
    @app.get('/api/proofs/<ident>/pdf')
    def proof_download(ident):
        if not lock.acquire(blocking=False):raise failure('PROOF_BUSY',429)
        try:
            d=rpc({'op':'get','id':ident,'version':request.args.get('version') or None});packet=pdf(d['data'],d['images']);response=make_response(checked_pdf(packet));response.headers['Content-Type']='application/pdf';response.headers['Content-Disposition']=('attachment' if request.args.get('download')=='1' else 'inline')+'; filename="'+packet['pdf_filename']+'"';return response
        finally:lock.release()
    def ready():
        if not config or not config.ready:raise failure('EMAIL_NOT_CONFIGURED',409)
    def packet_for(fields):
        rec,me=gate('products.send');sender=current_sender(provider,rec,me,failure)
        d=rpc({'op':'get','id':fields['id']},'products.send');row=d['data']
        if row['version']!=fields['version']:raise failure('VERSION_CONFLICT',409)
        packet={**pdf(row,d['images']),'kind':'proof','id':fields['email_id'],'document_id':row['id'],'document_version':row['version'],'document_number':row['number'],
            'recipient':config.test_to if config.test_mode else address(fields['recipient']),'sender':config.sender,'reply_to':reply_route(sender['email'],config.reply_to,fields.get('copy_admin_reply',False)),'subject':('[TEST] ' if config.test_mode else '')+clean(fields['subject'],180,True),'test_delivery':config.test_mode,
            'message':clean(fields['message'],2800)+INTRO+review_link(config,origin,fields['email_id'])+ENDING+footer(sender)}
        return packet
    @app.post('/api/proofs/email-preview')
    def proof_email_preview():
        rec,me=gate('products.send');ready();fields=body(8192)
        if set(fields)-{'copy_admin_reply'}!={'id','version','recipient','subject','message'}:raise failure('INVALID_REQUEST',400)
        if not lock.acquire(blocking=False):raise failure('PROOF_BUSY',429)
        try:
            try:
                if type(fields.get('copy_admin_reply',False)) is not bool:raise ValueError()
                identifier(fields['id']);fields['recipient']=address(fields['recipient']);fields['email_id']=str(uuid.uuid4());packet=packet_for(fields)
            except (ValueError,TypeError,KeyError):raise failure('EMAIL_FIELDS_INVALID',400) from None
            token=config.review({'purpose':'proof135','fields':fields,'packet_sha256':hashlib.sha256(canonical(packet).encode()).hexdigest()},rec['token'])
            return jsonify(review_token=token,packet=packet,email_preview=proof_email_parts(packet))
        finally:lock.release()
    @app.post('/api/proofs/email-send')
    def proof_email_send():
        rec,me=gate('products.send');ready();b=body(24000)
        if set(b)!={'review_token','confirm'} or b['confirm'] is not True:raise failure('EMAIL_CONFIRM_REQUIRED',400)
        if not lock.acquire(blocking=False):raise failure('PROOF_BUSY',429)
        try:
            try:review=config.read_review(b['review_token'],rec['token'])
            except ValueError:raise failure('EMAIL_REVIEW_EXPIRED',409) from None
            if review.get('purpose')!='proof135':raise failure('EMAIL_REVIEW_EXPIRED',409)
            fields=review['fields'];packet=packet_for(fields)
            if hashlib.sha256(canonical(packet).encode()).hexdigest()!=review['packet_sha256']:raise failure('EMAIL_REVIEW_CHANGED',409)
            claimed=rpc({'op':'claim_mail','id':fields['id'],'version':fields['version'],'email_id':fields['email_id'],'packet':packet},'products.send',True)['data']
            # Read back exact bytes and fields before external transmission. A lost claim response never sends.
            if any(claimed.get(k)!=v for k,v in packet.items()):raise failure('EMAIL_SAVED_CHECK_FAILED',409)
            checked_pdf(claimed);state,pid,code=app.extensions['proof_email_transport'].send(claimed)
            result=rpc({'op':'settle_mail','id':fields['id'],'email_id':fields['email_id'],'state':state,'provider_id':pid,'error_code':code},'products.send',True)
            if not result.get('ok'):raise failure('EMAIL_HISTORY_UNCONFIRMED',409)
            return jsonify(state=state,provider_id=pid,error_code=code,test_delivery=config.test_mode)
        finally:lock.release()
