"""Private dashboard notifications and durable claims for opted-in admin email."""
from concurrent.futures import ThreadPoolExecutor
from threading import BoundedSemaphore
from flask import jsonify, request
from email_delivery import Settings, address, identifier
from workspace_codec import parse

TITLES = {'time_off':'Time-off request', 'early_start':'Early-start request', 'training':'Training result'}

def install(app,provider,session,enabled,failure):
    try:
        settings=Settings()
    except ValueError:
        settings=None
    # Keep notification delivery out of the employee's request. Queue state
    # survives a restart; an admin can process still-queued rows on the dashboard.
    worker=ThreadPoolExecutor(max_workers=2,thread_name_prefix='admin-alert')
    capacity=BoundedSemaphore(32)
    endpoint='/rest/v1/rpc/custom_u_admin_alerts_159'
    origin=app.config['CUSTOMU_PUBLIC_ORIGIN']

    def call(rec,payload):
        obj=parse(provider.call(endpoint,rec['token'],{'payload':payload},limit=700000))
        if not isinstance(obj,dict):raise failure('ADMIN_ALERTS_UNAVAILABLE',503)
        if obj.get('error'):raise failure(obj['error'],403 if obj['error']=='ACCESS_DENIED' else 409)
        return obj

    def can_mail():
        return enabled and settings is not None and settings.ready and app.extensions.get('email_transport') is not None

    def delivery(rec,actor,kind,source):
        try:
            claim={'op':'claim_admin_event_mail','kind':kind,'source_id':source,
                   'test_inbox':settings.test_to if settings.test_mode else None}
            candidates=call(rec,settings.signed_rpc(claim,actor))['data']
            for row in candidates:
                ident=row['id']
                try:
                    title=TITLES[row['kind']]
                    state,pid,_=app.extensions['email_transport'].internal_alert(ident,settings.sender,row['email'],
                      'Custom U Business Manager | '+title,
                      'There is a new '+title.lower()+' in Business Manager. Sign in to review it on your admin dashboard.\n\n'+origin+'/')
                except ValueError:
                    state,pid='rejected',None
                except Exception:
                    state,pid='uncertain',None
                try:
                    call(rec,settings.signed_rpc({'op':'settle_admin_event_mail','id':ident,'state':state,'provider_id':pid},actor))
                except Exception:
                    # An attempted row may require provider verification. Never
                    # claim it again after an ambiguous send or database result.
                    app.logger.warning('Admin alert email outcome could not be recorded')
        except Exception:
            app.logger.warning('Admin alert email dispatch did not complete')
        finally:
            capacity.release()

    def schedule(rec,actor,kind,source):
        if not can_mail() or not capacity.acquire(blocking=False):return False
        try:
            worker.submit(delivery,{'token':rec['token']},identifier(actor),kind,source)
            return True
        except (RuntimeError,ValueError):
            capacity.release()
            return False

    def kick(kind,source):
        if kind not in TITLES or not can_mail() or not source:return
        try:
            rec,me=session()
            schedule(rec,me['user_id'],kind,identifier(source))
        except Exception:
            # HR/training was already saved. A notification issue must not
            # mask that success or induce another submission.
            app.logger.warning('Admin alert email could not be started')

    app.extensions['admin_alert_kick']=kick

    def admin():
        rec,me=session()
        if not enabled or me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        return rec,me

    def available(mail):
        if not can_mail():return False
        try:valid=address(mail)
        except ValueError:return False
        return not settings.test_mode or valid==settings.test_to

    @app.get('/api/admin-notifications')
    def admin_alert_list():
        rec,_=admin()
        payload={'op':'list'}
        if request.args:
            if request.args.get('folder')!='read' or set(request.args)-{'folder','before'}:
                raise failure('INVALID_REQUEST',400)
            payload['folder']='read'
            if 'before' in request.args:
                before=request.args['before']
                if not (before.isascii() and before.isdigit() and len(before)<=18 and before[0]!='0'):
                    raise failure('INVALID_REQUEST',400)
                payload['before']=before
        d=call(rec,payload)
        d['email_available']=available(d.get('confirmed_email'))
        admin()
        return jsonify(d)

    @app.post('/api/admin-notifications/action')
    def admin_alert_action():
        rec,me=admin()
        request.max_content_length=4096
        p=request.get_json()
        if not isinstance(p,dict):raise failure('INVALID_REQUEST',400)
        if set(p)=={'op','enabled'} and p['op']=='preference' and type(p['enabled']) is bool:
            if p['enabled'] and not available(call(rec,{'op':'list'}).get('confirmed_email')):
                raise failure('ADMIN_EMAIL_UNAVAILABLE',409)
            return jsonify(call(rec,p))
        if set(p)=={'op','id'} and p['op']=='seen' and isinstance(p['id'],str):
            return jsonify(call(rec,p))
        if p=={'op':'dispatch'}:
            current=call(rec,{'op':'list'})
            if not current.get('email_enabled') or not available(current.get('confirmed_email')):
                raise failure('ADMIN_EMAIL_UNAVAILABLE',409)
            if not schedule(rec,me['user_id'],None,None):raise failure('ADMIN_EMAIL_BUSY',429)
            return jsonify(queued=True)
        raise failure('INVALID_REQUEST',400)
