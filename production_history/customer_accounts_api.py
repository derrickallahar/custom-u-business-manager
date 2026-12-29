"""Customer overview and atomic, receipted bank transfers. No payment processing."""
import hashlib
import hmac
import os
import re
import time
from datetime import datetime
from html import escape
from zoneinfo import ZoneInfo

from flask import request, jsonify
from opening_rules import canonical, day, text, UUID
from staff_access import can
from workspace_codec import parse

ENDPOINT = '/rest/v1/rpc/custom_u_accounts_181'


def valid_transfer(data):
    """Validate untrusted input before authorising the database command."""
    def uid(value):
        return isinstance(value, str) and UUID.fullmatch(value)

    def number(value, minimum=1, maximum=99_999_999_999):
        return type(value) is int and minimum <= value <= maximum

    if not isinstance(data, dict) or set(data) != {
            'id', 'customer_id', 'mode', 'reference', 'date', 'total', 'lines', 'confirmed'}:
        return False
    if (not uid(data['id']) or not uid(data['customer_id']) or
            data['mode'] not in ('test', 'live') or data['confirmed'] is not True or
            not number(data['total'], maximum=999_999_999_999)):
        return False
    try:
        if text(data['reference'], 120) != data['reference'] or day(data['date']) > datetime.now(ZoneInfo('America/Nassau')).date():
            return False
    except (ValueError, TypeError):
        return False
    rows = data['lines']
    if not isinstance(rows, list) or not 2 <= len(rows) <= 30:
        return False
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'id','source','amount','balance','revision','document_version'}:
            return False
        if (not uid(row['id']) or row['source'] not in ('legacy', 'native') or
                not number(row['amount']) or not number(row['balance'], maximum=999_999_999_999) or
                row['amount'] > row['balance'] or not number(row['revision'], 0) or
                not number(row['document_version'], 0)):
            return False
    return (len({row['id'] for row in rows}) == len(rows) and
            sum(row['amount'] for row in rows) == data['total'])


def print_transfer(receipt):
    def amount(value):
        return f'B$ {value // 100:,}.{value % 100:02d}'
    notices = []
    if receipt['mode'] == 'test':
        notices.append('TEST · Practice only. No payment received.')
    if receipt['corrected']:
        notices.append('CORRECTED · This receipt is no longer valid. Check the payment history.')
    rows = ''.join(
        '<tr><td>' + ('ShopVox ' if row['source'] == 'legacy' else '') + escape(row['number']) +
        '</td><td>' + amount(row['amount']) + '</td><td>' + amount(row['after']) + '</td></tr>'
        for row in receipt['lines'])
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Custom U · Transfer receipt</title><style>
    body{{max-width:760px;padding:24px;margin:auto;font:16px/1.5 system-ui;color:#232933}}
    h1,strong{{color:#a60e2a}}table{{width:100%;border-collapse:collapse}}
    td,th{{padding:.6em 0;text-align:right;border-bottom:1px solid #ddd}}
    td:first-child,th:first-child{{text-align:left}}h2{{text-align:right}}@media print{{nav{{display:none}}}}
    </style></head><body><nav>Print or save as PDF using your browser.</nav>
    <h1>Custom U</h1><h3>Bank transfer receipt</h3><strong>{' '.join(notices)}</strong>
    <p>{escape(receipt['customer'])}<br>{escape(receipt['date'])} · BSD<br>
    Receipt {escape(receipt['id'])}</p>
    <table><thead><tr><th>Invoice</th><th>Applied</th><th>Balance after transfer</th></tr></thead>
    <tbody>{rows}</tbody></table><h2>Total {amount(receipt['total'])}</h2>
    <p>One transfer covers all allocations shown. Any individual receipts refer to the same payment.
    The original VAT invoices remain in effect.</p></body></html>"""


def install(app, provider, session, enabled, root, failure):
    def require(me, record=False, imported=False):
        if not enabled:
            raise failure('CUSTOMERS_NOT_ENABLED', 409)
        if (not all(can(me, key) for key in ('customers.view','invoices.view','payments.view')) or
                (record and not can(me, 'payments.record')) or
                (imported and me.get('role') != 'admin')):
            raise failure('ACCESS_DENIED', 403)

    def rpc(payload, transfer=False):
        rec, me = session()
        imported = False
        require(me, transfer)
        if transfer:
            if not valid_transfer(payload):
                raise failure('INVALID_TRANSFER', 400)
            imported = any(row['source'] == 'legacy' for row in payload['lines'])
            require(me, True, imported)
            secret = os.getenv('CUSTOMU_EMAIL_SIGNING_SECRET', '')
            if not re.fullmatch(r'[a-f0-9]{64}', secret):
                raise failure('TRANSFER_SIGNING_UNAVAILABLE', 503)
            message = canonical({'actor': me['user_id'], 'expires': int(time.time())+80, 'command': payload})
            signature = hmac.new(bytes.fromhex(secret), ('accounts181\n'+message).encode(), hashlib.sha256).hexdigest()
            payload = {'op':'transfer','message':message,'signature':signature}
        result = parse(provider.call(ENDPOINT, rec['token'], {'payload':payload}, limit=8_000_000))
        if not isinstance(result, dict):
            raise failure('INVALID_PROVIDER_RESPONSE')
        if 'error' in result:
            code = result['error']
            raise failure(code, 403 if code=='ACCESS_DENIED' else 404 if code=='NOT_FOUND' else 409)
        current = provider.access(rec['token'])
        if current != me:
            raise failure('ACCESS_DENIED', 403)
        require(current, transfer, imported)
        return result

    @app.get('/customer-accounts')
    def customer_accounts_page():
        return app.response_class((root/'static/customer-accounts.html').read_bytes(), mimetype='text/html')

    @app.get('/customer-accounts.js')
    def customer_accounts_script():
        return app.response_class((root/'static/customer-accounts.js').read_bytes(), mimetype='text/javascript')

    @app.get('/api/customer-accounts')
    def customer_accounts_list():
        return jsonify(rpc({'op':'list','mode':request.args.get('mode','live'),
                            'page':request.args.get('page','1'),'q':request.args.get('q','')}))

    @app.get('/api/customer-accounts/shopvox-review')
    def payment_review():
        rec, me = session()
        require(me, imported=True)
        data = parse(provider.call('/rest/v1/rpc/custom_u_shopvox_review_182',rec['token'],{},limit=3_000_000))
        if provider.access(rec['token']) != me or not isinstance(data,dict) or data.get('error'):
            raise failure('ACCESS_DENIED',403)
        return jsonify(data)

    @app.get('/api/customer-accounts/<ident>')
    def customer_account_detail(ident):
        return jsonify(rpc({'op':'get','mode':request.args.get('mode','live'),'customer_id':ident}))

    @app.post('/api/customer-accounts/transfer')
    def customer_transfer():
        request.max_content_length = 15000
        return jsonify(rpc(request.get_json(), transfer=True))

    @app.get('/customer-accounts/<ident>/receipt')
    def customer_transfer_print(ident):
        data = rpc({'op':'receipt','id':ident})
        return app.response_class(print_transfer(data['receipt']), mimetype='text/html')
