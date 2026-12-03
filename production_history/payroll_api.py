"""Payroll uses existing sessions, device/network controls and private server PDFs."""
import re
from datetime import datetime,timezone
from json import dumps
from flask import request,jsonify,abort
from workspace_codec import parse,encrypt,passphrase_bytes,MAX_BYTES

OPS={'former_list','former_save','home','run','statement','preview','access_save','opening_save','save','approve','reopen','pay','pay_history','void','discard','pay_profile','pay_profile_save','salary_save','salary_archive','review_save','prefill','nib_category_save'}

def install(app,provider,session,enabled,root,failure):
    def call(p):
        if not enabled:abort(404)
        rec,me=session()
        if p.get('op') in ('former_list','former_save') and me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        from device_access import digest
        body={**p,'device_digest':digest()}
        result=parse(provider.call('/rest/v1/rpc/custom_u_payroll_158',rec['token'],{'payload':body},limit=MAX_BYTES))
        if not isinstance(result,dict):raise failure('INVALID_PROVIDER_RESPONSE',503)
        if result.get('error'):raise failure(result['error'],403 if result['error'] in ('ACCESS_DENIED','APPROVED_COMPUTER_REQUIRED') else 404 if result['error']=='NOT_FOUND' else 409)
        _,after=session()  # Recheck device, network and account after the DB operation.
        if after.get('user_id')!=me.get('user_id') or after.get('role')!=me.get('role'):raise failure('ACCESS_DENIED',403)
        if p.get('op') in ('pay_profile','prefill','run'):
            fresh=parse(provider.call('/rest/v1/rpc/custom_u_payroll_158',rec['token'],{'payload':{'op':'home','device_digest':body['device_digest']}},limit=MAX_BYTES))
            if fresh.get('error') or not (fresh.get('payroll') or p['op']=='pay_profile' and fresh.get('manage_profiles')):
                raise failure('ACCESS_DENIED',403)
        return result

    @app.get('/hr/payroll')
    def payroll_page():
        if not enabled:abort(404)
        return app.response_class((root/'static/payroll.html').read_bytes(),mimetype='text/html')

    @app.get('/payroll.js')
    def payroll_script():
        if not enabled:abort(404)
        return app.response_class((root/'static/payroll.js').read_bytes(),mimetype='text/javascript')

    @app.post('/api/payroll/action')
    def payroll_action():
        if not enabled:abort(404)
        session();request.max_content_length=120000;p=request.get_json()
        if not isinstance(p,dict) or p.get('op') not in OPS or 'device_digest' in p:raise failure('INVALID_REQUEST',400)
        return jsonify(call(p))

    def identifier():
        ident=request.args.get('id','')
        if not re.fullmatch('[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}',ident):raise failure('INVALID_REQUEST',400)
        return ident

    @app.get('/api/payroll/payslip.pdf')
    def payroll_pdf_route():
        ident=identifier();s=call({'op':'statement','id':ident})['statement']
        try:
            from payroll_pdf import payslip_pdf
            data=payslip_pdf(s)
        except Exception:
            alerted=False
            try:
                call({'op':'pdf_failed','id':ident});alerted=True
            except Exception:pass
            # Keep a usable, authenticated fallback instead of a blank download tab.
            return app.response_class('<!doctype html><title>Payslip preview</title><h1>The PDF could not be generated</h1><p>'+('Payroll has a delivery alert.' if alerted else 'The delivery alert could not be recorded. Please contact payroll staff.')+' Retry this page or use the private print copy below.</p><p><a href="/api/payroll/payslip/print?id='+ident+'">Open private print copy</a></p>',status=503,mimetype='text/html')
        after=call({'op':'pdf_opened','id':ident})['statement']
        if after!=s:raise failure('PAYSLIP_CHANGED_REOPEN',409)
        r=app.response_class(data,mimetype='application/pdf')
        r.headers['Content-Disposition']=('attachment' if request.args.get('download')=='1' else 'inline')+'; filename="'+s['payslip_number']+'.pdf"'
        return r

    @app.get('/api/payroll/payslip/print')
    def payroll_print_route():
        ident=identifier();s=call({'op':'statement','id':ident})['statement']
        from payroll_pdf import print_html
        html=print_html(s)
        if call({'op':'statement','id':ident})['statement']!=s:raise failure('PAYSLIP_CHANGED_REOPEN',409)
        return app.response_class(html,mimetype='text/html')

    @app.post('/api/payroll/backup')
    def payroll_backup():
        if not enabled:abort(404)
        request.max_content_length=4096
        _,me=session()
        if me.get('role')!='admin':raise failure('ACCESS_DENIED',403)
        p=request.get_json()
        if not isinstance(p,dict) or set(p)!={'passphrase'}:raise failure('INVALID_REQUEST',400)
        try:passphrase_bytes(p['passphrase'])
        except ValueError:raise failure('PASSPHRASE_LENGTH',400) from None
        obj=call({'op':'backup'})
        if obj.get('format')!='custom-u-payroll-158' or not all(isinstance(obj.get(k),list) for k in ('access','openings','runs','audit','requests','profiles','salary_rates','period_reviews','nib_categories','nib_schedule')):raise failure('PAYROLL_BACKUP_VALIDATION_FAILED',409)
        obj['exported_at']=datetime.now(timezone.utc).isoformat()
        data=encrypt(dumps(obj,ensure_ascii=False).encode(),p['passphrase'])
        if session()[1].get('role')!='admin':raise failure('ACCESS_DENIED',403)
        r=app.response_class(data,mimetype='application/octet-stream');r.headers['Content-Disposition']='attachment; filename="Custom-U-Payroll.cupayroll"';return r
