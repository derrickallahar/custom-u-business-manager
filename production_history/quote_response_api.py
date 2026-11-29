"""Customer quote responses and role-directed alerts. No customer staff session is required."""
import hashlib,hmac,json,re,time,threading
from urllib import request as http,error
from flask import request,jsonify
from email_delivery import Settings,Resend,canonical,identifier,checked_pdf,address
from staff_access import can

LABELS={'approved':'Customer approved','changes_requested':'Changes requested','declined':'Customer declined'}

def signature(config,purpose,text):
    return hmac.new(bytes.fromhex(config.secret),(purpose+'133\n'+text).encode(),hashlib.sha256).hexdigest()

def review_link(config,origin,email_id):
    identifier(email_id)
    return origin+'/quote-review#'+email_id+'.'+signature(config,'quote-link',email_id)

class AlertTransport:
    def __init__(self,config,origin):self.config=config;self.origin=origin;self.opener=Resend(config.api_key).opener
    def send(self,row):
        recipients=sorted({address(r['email']) for r in row['recipients']})
        if not recipients:return ('rejected',None,'NO_ALERT_RECIPIENT')
        text=('Quote '+row['number']+' · revision '+str(row['quote_version'])+'\n'+LABELS[row['decision']]+'\nResponded by: '+row['respondent_name']+'\nDate: '+row['responded_at']+'\n\n'+row['comments']+'\n\nOpen in Business Manager: '+self.origin+'/quotes?id='+row['quote_id'])
        body={'from':self.config.sender,'to':recipients,'reply_to':self.config.reply_to,'subject':'Custom U quote '+row['number']+': '+LABELS[row['decision']],'text':text}
        req=http.Request('https://api.resend.com/emails',data=canonical(body).encode(),headers={'Authorization':'Bearer '+self.config.api_key,'Content-Type':'application/json','Idempotency-Key':'customu-quote-response133/'+row['id'],'User-Agent':'CustomU/133'},method='POST')
        try:
            with self.opener.open(req,timeout=15) as response:
                raw=response.read(16385)
                if len(raw)>16384:return ('uncertain',None,'EMAIL_RESPONSE_INVALID')
                value=json.loads(raw)
                if not isinstance(value,dict) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}',str(value.get('id',''))):return ('uncertain',None,'EMAIL_RESPONSE_INVALID')
                return ('accepted',value['id'],None)
        except error.HTTPError as exc:
            status=exc.code;exc.close();return ('rejected' if status in (400,401,403,404,413,422,429) else 'uncertain',None,'EMAIL_PROVIDER_HTTP_'+str(status))
        except (error.URLError,TimeoutError,OSError,ValueError):return ('uncertain',None,'EMAIL_PROVIDER_UNCERTAIN')

def install(app,provider,session,enabled,root,failure,origin):
    try:config=Settings()
    except ValueError:config=None
    app.extensions['quote_alert_transport']=AlertTransport(config,origin) if config and config.ready else None
    lock=threading.Lock();attempts={}
    def service(p):
        if not enabled or not config or not config.ready:raise failure('REVIEW_UNAVAILABLE',409)
        message=canonical({**p,'expires':int(time.time())+90})
        result=json.loads(provider.call('/rest/v1/rpc/custom_u_quote_customer_133',None,{'envelope':{'message':message,'signature':signature(config,'quote-rpc',message)}},limit=2200000))
        if not isinstance(result,dict):raise failure('REVIEW_UNAVAILABLE',503)
        if result.get('error'):raise failure(result['error'],409)
        return result
    def staff(p):
        rec,me=session()
        if not enabled:raise failure('CUSTOMERS_NOT_ENABLED',409)
        if p.get('op') in ('managers','manager_save'):
            if me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        elif not can(me,'quotes.view'):raise failure('ACCESS_DENIED',403)
        result=json.loads(provider.call('/rest/v1/rpc/custom_u_quote_staff_133',rec['token'],{'p':p},limit=1000000))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE',503)
        if result.get('error'):raise failure(result['error'],403 if result['error']=='ACCESS_DENIED' else 409)
        after=provider.access(rec['token'])
        if after.get('user_id')!=me.get('user_id') or (p.get('op') in ('managers','manager_save') and after.get('role')!='admin') or (p.get('op') not in ('managers','manager_save') and not can(after,'quotes.view')):raise failure('ACCESS_DENIED',403)
        return result
    def dispatch(ident):
        # A committed outbox claim precedes the provider call; uncertain attempts never auto-resend.
        try:
            row=service({'op':'claim_alert','id':ident}).get('data')
            if row:
                state,pid,code=app.extensions['quote_alert_transport'].send(row)
                service({'op':'settle_alert','id':ident,'state':state,'provider_id':pid,'error_code':code})
        except (failure,ValueError,TypeError,KeyError,OSError):pass # response and in-app alert are already durable
    def public_input(op):
        request.max_content_length=16384
        p=request.get_json()
        keys={'token'} if op=='view' else {'token','decision','respondent_name','comments','confirm'}
        if not isinstance(p,dict) or set(p)!=keys:raise failure('INVALID_RESPONSE',400)
        token=p.pop('token')
        if not config or not config.ready or not isinstance(token,str) or not re.fullmatch(r'[a-f0-9-]{36}\.[a-f0-9]{64}',token):raise failure('REVIEW_UNAVAILABLE',404)
        ident,sig=token.split('.')
        try:identifier(ident)
        except ValueError:raise failure('REVIEW_UNAVAILABLE',404) from None
        if not hmac.compare_digest(sig,signature(config,'quote-link',ident)):raise failure('REVIEW_UNAVAILABLE',404)
        now=time.monotonic();key=hashlib.sha256((token+':'+op).encode()).hexdigest()
        with lock:
            for k in [k for k,v in attempts.items() if v[0]<now-60]:attempts.pop(k)
            start,count=attempts.get(key,(now,0))
            if count>=(20 if op=='view' else 6) or len(attempts)>10000:raise failure('PLEASE_WAIT_AND_TRY_AGAIN',429)
            attempts[key]=(start,count+1)
        return {'op':op,'email_id':ident,**p}
    @app.get('/quote-review')
    def customer_quote_review():return app.response_class((root/'static/quote-review.html').read_bytes(),mimetype='text/html')
    @app.get('/quote-review.js')
    def customer_quote_script():return app.response_class((root/'static/quote-review.js').read_bytes(),mimetype='text/javascript')
    @app.post('/api/quote-review/view')
    def customer_quote_view():
        result=service(public_input('view'))
        try:checked_pdf(result['data'])
        except (ValueError,TypeError,KeyError):raise failure('REVIEW_UNAVAILABLE',409) from None
        return jsonify(result)
    @app.post('/api/quote-review/respond')
    def customer_quote_respond():
        result=service(public_input('respond'));dispatch(result['id']);return jsonify(result)
    @app.get('/quote-responses')
    def quote_response_page():return app.response_class((root/'static/quote-responses.html').read_bytes(),mimetype='text/html')
    @app.get('/quote-responses.js')
    def quote_response_script():return app.response_class((root/'static/quote-responses.js').read_bytes(),mimetype='text/javascript')
    @app.get('/quote-response-alerts.js')
    def quote_response_alert_script():return app.response_class((root/'static/quote-response-alerts.js').read_bytes(),mimetype='text/javascript')
    @app.get('/quote-managers.js')
    def quote_manager_script():return app.response_class((root/'static/quote-managers.js').read_bytes(),mimetype='text/javascript')
    @app.get('/api/quote-responses')
    def quote_response_read():
        op=request.args.get('op','notifications')
        if op not in ('notifications','status','statuses','managers'):raise failure('INVALID_REQUEST',400)
        p={'op':op}
        if op=='status':p['id']=request.args.get('id','')
        if op=='statuses':p['ids']=request.args.get('ids','').split(',')
        result=staff(p)
        if op=='notifications':
            pending=next((r for r in result['data'] if r.get('email_state')=='pending'),None)
            if pending:dispatch(pending['id'])
        return jsonify(result)
    @app.post('/api/quote-responses/action')
    def quote_response_action():
        session();request.max_content_length=8192;p=request.get_json()
        if not isinstance(p,dict) or p.get('op') not in ('read','manager_save'):raise failure('INVALID_REQUEST',400)
        return jsonify(staff(p))
