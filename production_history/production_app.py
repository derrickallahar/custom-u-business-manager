"""Private history, administrator CRM, saved quotes, invoices and manual payment records."""
import hashlib, hmac, json, os, re, secrets, threading, time
from staff_access import KEYS
from pathlib import Path
from urllib import request as http, error
from urllib.parse import urlsplit, quote, quote_from_bytes
from flask import Flask, request, jsonify, make_response, redirect
from werkzeug.exceptions import HTTPException

PROJECT='https://ldzugsrflgrlxmntbqtc.supabase.co'
BUCKET='custom-u-history'
COOKIE='__Host-customu_history_091'
ROOT=Path(__file__).resolve().parent

class Failure(Exception):
    def __init__(self,code,status=503):self.code=code;self.status=status

class NoRedirect(http.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

class Supabase:
    def __init__(self,key):
        if not re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]+',key):raise ValueError('PRODUCTION_PUBLISHABLE_KEY_REQUIRED')
        self.key=key
        self.opener=http.build_opener(NoRedirect())
    def call(self,path,token=None,body=None,limit=100000):
        headers={'apikey':self.key,'Content-Type':'application/json'}
        if token:headers['Authorization']='Bearer '+token
        if path.startswith('/rest/v1/'):
            from admin_controls import gateway_headers
            headers.update(gateway_headers())
        req=http.Request(PROJECT+path,headers=headers,data=None if body is None else json.dumps(body).encode(),method='GET' if body is None else 'POST')
        try:
            with self.opener.open(req,timeout=12) as r:
                data=r.read(limit+1)
                if len(data)>limit:raise Failure('RESPONSE_TOO_LARGE')
                return data
        except error.HTTPError as e:
            status=e.code
            if path in ('/rest/v1/rpc/custom_u_production_workflow_162','/rest/v1/rpc/custom_u_jobs_103') and status == 400:
                try:
                    err=json.loads(e.read(8192))
                except (ValueError, OSError):
                    err={}
                if isinstance(err,dict) and err.get('message') in ('QUEUE_CHECKS_REQUIRED','QUEUE_ON_HOLD','QUEUE_HANDOFF_REQUIRED'):
                    e.close()
                    raise Failure(err['message'],409) from None
            e.close()
            if status==429:raise Failure('PLEASE_WAIT_AND_TRY_AGAIN',429) from None
            if status in (400,401,403):raise Failure('SIGN_IN_OR_ACCESS_REJECTED',401) from None
            raise Failure('PROVIDER_REQUEST_FAILED') from None
        except (error.URLError,TimeoutError):raise Failure('PROVIDER_UNAVAILABLE') from None
    def artwork_blob(self,path,token,data=None,*,bucket='custom-u-artwork-104'):
        if bucket not in ('custom-u-artwork-104','custom-u-intake-test-167','custom-u-intake-live-167'):raise Failure('INVALID_FILE_PATH',400)
        if not re.fullmatch(r'[0-9a-f-]{36}/[0-9a-f-]{36}',path):raise Failure('INVALID_FILE_PATH',400)
        headers={'apikey':self.key,'Authorization':'Bearer '+token,'Cache-Control':'no-store'}
        from admin_controls import gateway_headers
        headers.update(gateway_headers())
        if data is None:headers['Accept']='application/octet-stream'
        else:headers.update({'Content-Type':'application/octet-stream','x-upsert':'false'})
        endpoint='/storage/v1/object/'+('authenticated/' if data is None else '')+bucket+'/'+path
        req=http.Request(PROJECT+endpoint,headers=headers,data=data,method='GET' if data is None else 'POST')
        try:
            with self.opener.open(req,timeout=30) as r:
                raw=r.read(6000001 if data is None else 100001)
                if len(raw)>(6000000 if data is None else 100000):raise Failure('RESPONSE_TOO_LARGE')
                return raw
        except error.HTTPError as e:
            status=e.code;detail={}
            try:
                raw=e.read(16385)
                if len(raw)<=16384:
                    parsed=json.loads(raw)
                    if isinstance(parsed,dict):detail=parsed
            except (ValueError,UnicodeError,OSError):pass
            finally:e.close()
            # Never expose raw provider messages, URLs, headers or credentials.
            # Older Storage versions use 'error'; current versions use 'code'.
            code=detail.get('code') or detail.get('error')
            if data is not None:
                if code in ('KeyAlreadyExists','ResourceAlreadyExists','Duplicate'):
                    raise Failure('ARTWORK_OBJECT_EXISTS',409) from None
                if code in ('AccessDenied','Unauthorized') or status==403:
                    raise Failure('ARTWORK_UPLOAD_ACCESS_DENIED',409) from None
                if code in ('InvalidJWT','InvalidToken','ExpiredToken') or status==401:
                    raise Failure('ARTWORK_STORAGE_AUTH_REJECTED',409) from None
                if code in ('NoSuchBucket','BucketNotFound'):
                    raise Failure('ARTWORK_BUCKET_MISSING',409) from None
                if code=='InvalidMimeType':raise Failure('ARTWORK_STORAGE_TYPE_REJECTED',409) from None
                if code=='EntityTooLarge' or status==413:raise Failure('FILE_SIZE_LIMIT',400) from None
                if status==429:raise Failure('PLEASE_WAIT_AND_TRY_AGAIN',429) from None
                if 500<=status<=599:raise Failure('ARTWORK_UPLOAD_UNCERTAIN',503) from None
                raise Failure('ARTWORK_UPLOAD_HTTP_'+str(status),409) from None
            if status in (403,404) and gateway_headers():
                return self.signed_artwork_read(path,token,gateway_headers(),bucket=bucket)
            # Preserve a bounded, allowlisted read failure category and HTTP status.
            # The provider's raw error message may contain private object paths.
            read_codes={
                'AccessDenied':'ACCESS_DENIED','Unauthorized':'ACCESS_DENIED',
                'InvalidJWT':'AUTH_REJECTED','InvalidToken':'AUTH_REJECTED','ExpiredToken':'AUTH_REJECTED',
                'NoSuchBucket':'BUCKET_NOT_FOUND','BucketNotFound':'BUCKET_NOT_FOUND',
                'NoSuchKey':'OBJECT_NOT_FOUND','NotFound':'OBJECT_NOT_FOUND','not_found':'OBJECT_NOT_FOUND',
                'InvalidRequest':'REQUEST_REJECTED','InvalidKey':'INVALID_PATH',
                'DatabaseError':'DATABASE_ERROR','InternalError':'SERVICE_ERROR',
            }
            reason=read_codes.get(code) if isinstance(code,str) else None
            if reason is None:
                # Legacy Storage responses use generic error categories.
                message=detail.get('message')
                if message in ('Object not found','The resource was not found'):reason='OBJECT_NOT_FOUND'
                elif message=='Bucket not found':reason='BUCKET_NOT_FOUND'
                else:reason={401:'AUTH_REJECTED',403:'ACCESS_DENIED',404:'NOT_FOUND',429:'RATE_LIMITED'}.get(status,'HTTP_ERROR')
            raise Failure('ARTWORK_READ_'+reason+'_HTTP_'+str(status),409) from None
        except (error.URLError,TimeoutError):raise Failure('PROVIDER_UNAVAILABLE') from None
    def signed_artwork_read(self,path,token,proof,*,bucket='custom-u-artwork-104'):
        """Private, short-lived server fetch when Storage GET loses request context."""
        endpoint='/object/sign/'+bucket+'/'+path
        headers={'apikey':self.key,'Authorization':'Bearer '+token,'Content-Type':'application/json','Cache-Control':'no-store',**proof}
        req=http.Request(PROJECT+'/storage/v1'+endpoint,headers=headers,data=json.dumps({'expiresIn':30}).encode(),method='POST')
        try:
            with self.opener.open(req,timeout=12) as response:
                raw=response.read(8193)
                if len(raw)>8192:raise Failure('INVALID_PROVIDER_RESPONSE')
                try:result=json.loads(raw)
                except (ValueError,UnicodeError):raise Failure('INVALID_PROVIDER_RESPONSE') from None
                signed=result.get('signedURL') if isinstance(result,dict) else None
                if not isinstance(signed,str) or not re.fullmatch(re.escape(endpoint)+r'\?token=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+',signed):raise Failure('INVALID_PROVIDER_RESPONSE')
            # Never return or retain the URL. Existing download routes recheck account
            # and object permissions and checksums before returning the bytes.
            req=http.Request(PROJECT+'/storage/v1'+signed,headers={'Cache-Control':'no-store','Accept':'application/octet-stream'},method='GET')
            with self.opener.open(req,timeout=30) as response:
                data=response.read(6000001)
                if len(data)>6000000:raise Failure('RESPONSE_TOO_LARGE')
                return data
        except error.HTTPError as e:
            status=e.code;e.close()
            raise Failure('ARTWORK_READ_ACCESS_CHECK_HTTP_'+str(status),409) from None
        except (error.URLError,TimeoutError):raise Failure('PROVIDER_UNAVAILABLE') from None
    def login(self,email,password):
        return json.loads(self.call('/auth/v1/token?grant_type=password',body={'email':email,'password':password}))
    def access(self,token):
        user=json.loads(self.call('/auth/v1/user',token))
        member=json.loads(self.call('/rest/v1/rpc/custom_u_session_access_102',token,{}))
        if isinstance(member,dict) and member.get('error')=='OFFICE_NETWORK_REQUIRED':raise Failure('OFFICE_NETWORK_REQUIRED',403)
        if not isinstance(user,dict) or not isinstance(user.get('id'),str) or not user['id'] or not isinstance(member,dict) or member.get('user_id')!=user.get('id') or member.get('role') not in ('admin','sales','office','production') or not isinstance(member.get('permissions'),dict) or member.get('bucket_private') is not True:
            raise Failure('ACCESS_DENIED',403)
        return {'user_id':user['id'],'email':user.get('email',''),'role':member['role'],'permissions':{k:v for k,v in member['permissions'].items() if k in KEYS and v is True}}
    def archive(self,token,digest):
        return self.call('/storage/v1/object/authenticated/'+BUCKET+'/history091/'+digest+'.json',token,limit=10000000)
    def logout(self,token):
        try:self.call('/auth/v1/logout?scope=local',token,{})
        except Failure:pass

def create_app(provider=None,origin=None,digest=None,crm_enabled=None,*,enforce_devices=True):
    crm_enabled = os.getenv("CUSTOMU_PRODUCTION_CRM_ENABLED", "") == "1" if crm_enabled is None else crm_enabled
    origin=(origin or os.getenv('CUSTOMU_PRODUCTION_ORIGIN','')).rstrip('/')
    parts=urlsplit(origin)
    if parts.scheme!='https' or not parts.hostname or parts.username or parts.password or parts.path or parts.query or parts.fragment or not re.fullmatch(r'[A-Za-z0-9.-]+(?::443)?',parts.netloc):
        raise ValueError('PRODUCTION_HTTPS_ORIGIN_REQUIRED')
    if parts.hostname=='oyster-app-ami87.ondigitalocean.app':
        raise ValueError('USE_A_SEPARATE_PRODUCTION_SERVICE')
    provider=provider or Supabase(os.getenv('CUSTOMU_PRODUCTION_PUBLISHABLE_KEY',''))
    digest=os.getenv('CUSTOMU_PRODUCTION_HISTORY_SHA256','') if digest is None else digest
    if digest and not re.fullmatch('[a-f0-9]{64}',digest):raise ValueError('ARCHIVE_DIGEST_INVALID')
    app=Flask(__name__,static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=4096,CUSTOMU_PUBLIC_ORIGIN=origin)
    lock=threading.Lock();sessions={};attempts=[];archive_lock=threading.Lock();loaded=[]
    app.extensions['customu_sessions']=sessions
    def session():
        sid=request.cookies.get(COOKIE,'')
        with lock:
            rec=sessions.get(hashlib.sha256(sid.encode()).hexdigest())
            if not rec or rec['expires']<=time.time():
                if rec:sessions.pop(hashlib.sha256(sid.encode()).hexdigest(),None)
                raise Failure('LOGIN_REQUIRED',401)
        me=provider.access(rec['token'])
        if enforce_devices:
            from device_access import authorize
            authorize(provider,rec,me,Failure)
        return rec,me
    def archive(rec):
        if not digest:raise Failure('HISTORY_IMPORT_PENDING',409)
        with archive_lock:
            if not loaded:
                from archive_reader import Reader
                raw=provider.archive(rec['token'],digest)
                if hashlib.sha256(raw).hexdigest()!=digest:raise Failure('ARCHIVE_CHECKSUM_FAILED')
                loaded.append(Reader(raw))
            return loaded[0]
    @app.before_request
    def check_request():
        if request.path=='/healthz' and request.method=='GET':return None
        if request.host.lower()!=parts.netloc.lower():
            # One explicit migration pair; never trust a Host/Forwarded header as
            # a redirect destination. Activate only after the runtime switches.
            if origin=='https://manager.custom-u.com' and request.host.lower()=='squid-app-czr39.ondigitalocean.app':
                if request.method in ('GET','HEAD') and not request.path.startswith('/api/'):
                    target=origin+quote(request.path,safe='/')
                    if request.query_string:
                        target+='?'+quote_from_bytes(request.query_string,safe="!$&'()*+,-./:;=?@_~%")
                    # No fragment: browsers retain the original review/password
                    # token. Never forward credentials, POST bodies or sessions.
                    return redirect(target,code=307)
            raise Failure('INVALID_HOST',403)
        if request.method not in ('GET','HEAD','POST'):raise Failure('METHOD_NOT_ALLOWED',405)
        if request.method=='POST':
            if request.headers.get('Origin')!=origin or request.mimetype!='application/json':raise Failure('INVALID_ORIGIN_OR_CONTENT_TYPE',403)
        elif request.headers.get('Origin') not in (None,origin):raise Failure('INVALID_ORIGIN',403)
    @app.after_request
    def headers(r):
        r.headers.update({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Vary':'Cookie','Strict-Transport-Security':'max-age=31536000',
          'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
          'X-Robots-Tag':'noindex, nofollow','Cross-Origin-Resource-Policy':'same-origin'})
        return r
    @app.errorhandler(Failure)
    def fail(e):return jsonify(error=e.code),e.status
    @app.errorhandler(HTTPException)
    def http_error(e):return jsonify(error='REQUEST_REJECTED'),e.code
    @app.errorhandler(Exception)
    def unexpected(e):return jsonify(error='REQUEST_FAILED'),503
    @app.get('/healthz')
    def health():return jsonify(status='ok',service='production-staff-102',payment_receipt_format='stamped-invoice',
                                payment_receipt_greeting='named-contact',document_email_templates='your-project',
                                inventory='stock-ledger' if crm_enabled else 'disabled',priority='queue-186' if crm_enabled else 'disabled')
    @app.get('/')
    def index():return app.response_class((ROOT/'static/index.html').read_bytes(),mimetype='text/html')
    @app.get('/app.js')
    def javascript():return app.response_class((ROOT/'static/app.js').read_bytes(),mimetype='text/javascript')
    @app.post('/api/login')
    def login():
        data=request.get_json()
        if not isinstance(data,dict) or set(data) not in ({'email','password'},{'email','password','mobile'}) or ('mobile' in data and type(data['mobile']) is not bool):raise Failure('INVALID_LOGIN_REQUEST',400)
        email=data['email'];password=data['password']
        if not isinstance(email,str) or not 3<=len(email)<=254 or not isinstance(password,str) or not 1<=len(password)<=128:raise Failure('INVALID_LOGIN_REQUEST',400)
        with lock:
            now=time.time();attempts[:]=[t for t in attempts if t>now-60]
            if len(attempts)>=20:raise Failure('PLEASE_WAIT_AND_TRY_AGAIN',429)
            attempts.append(now)
        result=provider.login(email.strip(),password)
        token=result['access_token']
        if not isinstance(token,str) or len(token)>20000:raise Failure('INVALID_PROVIDER_RESPONSE')
        try:
            me=provider.access(token)
            if enforce_devices:
                from device_access import authorize
                authorize(provider,{'token':token},me,Failure,data.get('mobile',False))
        except Exception:
            provider.logout(token);raise
        ttl=max(1,min(3600,int(result['expires_in'])))
        sid=secrets.token_urlsafe(48);key=hashlib.sha256(sid.encode()).hexdigest()
        old=request.cookies.get(COOKIE,'')
        with lock:
            for k in [k for k,r in sessions.items() if r['expires']<=time.time()]:sessions.pop(k)
            if len(sessions)>=100:raise Failure('SESSION_CAPACITY_REACHED',429)
            sessions.pop(hashlib.sha256(old.encode()).hexdigest(),None)
            from device_access import digest as device_digest
            sessions[key]={'token':token,'expires':time.time()+ttl,'device_digest':device_digest(),'user_id':me.get('user_id')}
        r=jsonify(me=me,archive_configured=bool(digest),crm_enabled=bool(crm_enabled),onboarding_enabled=bool(crm_enabled and os.getenv('CUSTOMU_ONBOARDING_ENABLED','1')=='1'),payroll_enabled=bool(crm_enabled and os.getenv('CUSTOMU_PAYROLL_ENABLED','1')=='1'))
        r.set_cookie(COOKIE,sid,secure=True,httponly=True,samesite='Strict',max_age=ttl,path='/')
        if enforce_devices:
            from device_access import retain_cookie,mobile
            if not mobile(data.get('mobile',False)):retain_cookie(r,provision=me.get('role')=='admin')
        return r
    @app.post('/api/logout')
    def logout():
        key=hashlib.sha256(request.cookies.get(COOKIE,'').encode()).hexdigest()
        with lock:rec=sessions.pop(key,None)
        if rec:provider.logout(rec['token'])
        r=jsonify(signed_out=True);r.delete_cookie(COOKIE,secure=True,httponly=True,samesite='Strict',path='/');return r
    @app.get('/api/session')
    def who():
        _,me=session();return jsonify(me=me,archive_configured=bool(digest),crm_enabled=bool(crm_enabled),onboarding_enabled=bool(crm_enabled and os.getenv('CUSTOMU_ONBOARDING_ENABLED','1')=='1'),payroll_enabled=bool(crm_enabled and os.getenv('CUSTOMU_PAYROLL_ENABLED','1')=='1'))
    def history_access():
        rec,me=session()
        if me.get('role')!='admin':raise Failure('ACCESS_DENIED',403)
        return rec,me
    @app.get('/shopvox-documents.js')
    def shopvox_documents_script():return app.response_class((ROOT/'static/shopvox-documents.js').read_bytes(),mimetype='text/javascript')
    @app.get('/shopvox-record.js')
    def shopvox_record_script():return app.response_class((ROOT/'static/shopvox-record.js').read_bytes(),mimetype='text/javascript')
    def shopvox_page(kind,ident):
        from shopvox_documents import page
        rec,me=history_access();record=archive(rec).detail(ident)
        if record['kind']!=kind:raise Failure('NOT_FOUND',404)
        history_access()
        return app.response_class(page(record,me.get('email','')),mimetype='text/html')
    @app.get('/quotes/shopvox/<ident>')
    def shopvox_quote_page(ident):return shopvox_page('quote',ident)
    @app.get('/invoices/shopvox/<ident>')
    def shopvox_invoice_page(ident):return shopvox_page('invoice',ident)
    @app.get('/api/history')
    def listing():
        rec,_=history_access();result=archive(rec).listing(request.query_string.decode('utf-8'));history_access();return jsonify(result)
    @app.get('/api/history/records/<ident>')
    def detail(ident):
        rec,_=history_access();result=archive(rec).detail(ident);history_access();return jsonify(data=result)
    @app.get('/api/history/files/<ident>')
    def pdf(ident):
        rec,_=history_access();name,blob=archive(rec).pdf(ident);history_access()
        r=make_response(blob);r.headers['Content-Type']='application/pdf';r.headers['Content-Disposition']='attachment; filename="'+name+'"';return r
    def forget_sessions(user_id):
        with lock:
            for key in [k for k,r in sessions.items() if r.get('user_id')==user_id]:sessions.pop(key,None)
    from account_api import install as install_accounts
    install_accounts(app,provider,session,crm_enabled,ROOT,Failure,origin,forget_sessions)
    from admin_controls import install as install_admin_controls
    install_admin_controls(app,provider,session,ROOT,Failure)
    from product_api import install as install_products
    install_products(app,provider,session,crm_enabled,ROOT,Failure)
    from product_media_api import install as install_product_media
    install_product_media(app,provider,session,crm_enabled,Failure)
    from mockup_api import install as install_mockups
    install_mockups(app,provider,session,crm_enabled,ROOT,Failure)
    from client_catalogue_api import install as install_catalogues
    install_catalogues(app,provider,session,crm_enabled,ROOT,Failure)
    from studio_api import install as install_studio
    install_studio(app,provider,session,crm_enabled,ROOT,Failure)
    from artwork_api import install as install_artwork
    install_artwork(app,provider,session,crm_enabled,ROOT,Failure)
    from jobs_api import install as install_jobs
    install_jobs(app,provider,session,crm_enabled,ROOT,Failure)
    from priority_api import install as install_priority
    install_priority(app,provider,session,crm_enabled,ROOT,Failure)
    from crm_api import install
    install(app,provider,session,crm_enabled,ROOT,Failure)
    from backup_api import install as install_backup
    install_backup(app,provider,session,crm_enabled,Failure)
    from import_api import install as install_import
    install_import(app,provider,session,crm_enabled,ROOT,Failure)
    install_import(app,provider,session,crm_enabled,ROOT,Failure,reviewed=True)
    from quote_api import install as install_quotes
    install_quotes(app,provider,session,crm_enabled,ROOT,Failure)
    from document_actions_api import install as install_document_actions
    install_document_actions(app,provider,session,crm_enabled,ROOT,Failure)
    from invoice_api import install as install_invoices
    install_invoices(app,provider,session,crm_enabled,ROOT,Failure)
    from payment_api import install as install_payments
    install_payments(app,provider,session,crm_enabled,ROOT,Failure)
    from customer_accounts_api import install as install_customer_accounts
    install_customer_accounts(app,provider,session,crm_enabled,ROOT,Failure)
    from adjustment_api import install as install_adjustments
    install_adjustments(app,provider,session,crm_enabled,ROOT,Failure)
    from statement_api import install as install_statements
    install_statements(app,provider,session,crm_enabled,ROOT,Failure)
    from staff_api import install as install_staff
    install_staff(app,provider,session,crm_enabled,ROOT,Failure)
    from inventory_api import install as install_inventory
    install_inventory(app,provider,session,crm_enabled,ROOT,Failure)
    from quote_response_api import install as install_quote_responses
    install_quote_responses(app,provider,session,crm_enabled,ROOT,Failure,origin)
    from proof_api import install as install_proofs
    install_proofs(app,provider,session,crm_enabled,ROOT,Failure,origin)
    from proof_response_api import install as install_proof_responses
    install_proof_responses(app,provider,session,crm_enabled,ROOT,Failure,origin)
    from email_api import install as install_email
    install_email(app,provider,session,crm_enabled,ROOT,Failure)
    from admin_alert_api import install as install_admin_alerts
    install_admin_alerts(app,provider,session,crm_enabled,Failure)
    from opening_api import install as install_opening
    install_opening(app,provider,session,crm_enabled,ROOT,Failure)
    from legacy_api import install as install_legacy
    install_legacy(app,provider,session,crm_enabled,ROOT,Failure)
    from reminder_api import install as install_reminders
    install_reminders(app,provider,session,crm_enabled,ROOT,Failure)
    from hr_api import install as install_hr
    install_hr(app,provider,session,crm_enabled,ROOT,Failure)
    from mileage_api import install as install_mileage
    install_mileage(app,provider,session,crm_enabled,ROOT,Failure)
    from payroll_api import install as install_payroll
    install_payroll(app,provider,session,crm_enabled and os.getenv('CUSTOMU_PAYROLL_ENABLED','1')=='1',ROOT,Failure)
    from onboarding_api import install as install_onboarding
    install_onboarding(app,provider,session,crm_enabled and os.getenv('CUSTOMU_ONBOARDING_ENABLED','1')=='1',ROOT,Failure)
    from training_api import install as install_training
    install_training(app,provider,session,crm_enabled,ROOT,Failure)
    from staff_reporting import install as install_staff_reports
    install_staff_reports(app,provider,session,crm_enabled,ROOT,Failure)
    from report_reminders import install as install_report_reminders
    install_report_reminders(app,provider,session,crm_enabled,ROOT,Failure)
    from team_api import install as install_team
    install_team(app,provider,session,crm_enabled,ROOT,Failure)
    from workspace_ui import install as install_workspace_ui
    install_workspace_ui(app, ROOT)
    return app
