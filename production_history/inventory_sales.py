"""Read-only barcode lookup for the two sales editors. Prices stay in the
regular product and calculator routes, including their normal permission checks.
"""
import re

from flask import request, jsonify

from staff_access import can
from workspace_codec import parse

INTERNAL = re.compile(r'CU-([ST])-\d{8,}', re.I)
IDENT = re.compile(r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')


def permitted(user, area):
    return (can(user, 'inventory.view') and can(user, 'products.view')
            and can(user, area+'.view')
            and (can(user, area+'.create') or can(user, area+'.edit')))


def exact_match(item, code):
    return any(isinstance(label, str) and label.lower() == code.lower()
               for label in [item.get('barcode'), *(item.get('aliases') or [])])


def install(app, provider, session, enabled, failure):
    @app.get('/api/inventory/sales-scan')
    def inventory_sales_scan():
        rec, me = session()
        if not enabled:
            raise failure('CUSTOMERS_NOT_ENABLED', 409)
        fields = {'mode', 'document', 'code'}
        if set(request.args) != fields or any(len(request.args.getlist(k)) != 1 for k in fields):
            raise failure('INVALID_REQUEST', 400)
        area = {'quote': 'quotes', 'invoice': 'invoices'}.get(request.args['document'])
        mode = request.args['mode']
        if not area or mode not in ('test', 'live'):
            raise failure('INVALID_REQUEST', 400)
        if not me.get('user_id') or not permitted(me, area):
            raise failure('ACCESS_DENIED', 403)
        code = request.args['code']
        if not re.fullmatch(r'[!-~]{1,120}', code):
            raise failure('INVALID_CODE', 400)
        label = INTERNAL.fullmatch(code)
        if (area == 'quotes' and mode != 'live') or (label and (mode == 'test') != (label[1].upper() == 'T')):
            raise failure('WRONG_MODE', 409)

        def lookup(endpoint, query, state):
            payload = {'op': 'list', 'state': state, 'q': query, 'page': '1'}
            if endpoint == 'custom_u_stocktake_188':
                payload['mode'] = mode
            result = parse(provider.call('/rest/v1/rpc/'+endpoint, rec['token'],
                                         {'payload': payload}, limit=4*1024*1024))
            if isinstance(result, dict) and result.get('error') == 'ACCESS_DENIED':
                raise failure('ACCESS_DENIED', 403)
            if (not isinstance(result, dict) or not isinstance(result.get('data'), list)
                    or type(result.get('total')) is not int or result['total'] < len(result['data'])):
                raise failure('INVALID_PROVIDER_RESPONSE')
            return result

        # Exact barcode and alias hits sort first, even when many product
        # descriptions contain the same characters. Never use substring hits.
        stock = lookup('custom_u_stocktake_188', code, 'all')
        matches = [r for r in stock['data'] if exact_match(r, code)]
        if len(matches) != 1:
            raise failure('NOT_FOUND', 404)
        row = matches[0]
        if row.get('is_test') is not (mode == 'test'):
            raise failure('WRONG_MODE', 409)
        if row.get('active') is not True:
            raise failure('ITEM_INACTIVE', 409)
        data = row['data']
        product_id = row.get('product_id')
        source = 'catalogue' if product_id else None
        if not product_id:
            # Older manually created stock has no product ID. Suggest only a
            # unique, exact active name after examining the entire result.
            # Never persist a link or guess between equally named products.
            name = data['name'].strip()
            products = lookup('custom_u_products_106', name, 'active')
            exact = [p for p in products['data'] if p.get('active') is True and
                     p['data']['name'].strip().casefold() == name.casefold()]
            if len(exact) == 1 and len(products['data']) == products['total']:
                product_id, source = exact[0]['id'], 'name'
        if product_id is not None and not IDENT.fullmatch(product_id):
            raise failure('INVALID_PROVIDER_RESPONSE')
        after = provider.access(rec['token'])
        if after.get('user_id') != me['user_id'] or not permitted(after, area):
            raise failure('ACCESS_DENIED', 403)
        response = jsonify(data=dict(id=row['id'], barcode=row['barcode'], name=data['name'],
                                     variant=data['variant'], unit=data['unit'], product_id=product_id,
                                     matched_by=source, uncounted=row['uncounted']))
        response.headers['Cache-Control'] = 'private, no-store'
        return response
