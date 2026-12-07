"""Read-only Inventory lookup for the fictional cloud pilot."""
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs

from pilot_core import PilotError

STATIC = Path(__file__).resolve().parent / 'static'
ITEM = {
    'id': '12200000-0000-4000-8000-000000000001',
    'barcode': 'CU-T-00000001',
    'is_test': True,
    'active': True,
    'version': 1,
    'quantity': '21.000',
    'data': {'name': 'Mug', 'variant': 'White 11 oz', 'location': 'Shelf A',
             'kind': 'item', 'unit': 'each', 'reorder_level': '10.000', 'notes': 'Fictional scanner test'},
}


def route(path):
    return path in ('/inventory', '/inventory.js', '/api/inventory') or path.startswith(('/inventory/', '/api/inventory/'))


def get(handler, path, url, user):
    from urllib.parse import urlsplit

    handler.authorized(user, 'staff')
    ident = ITEM['id']
    if path == '/api/inventory/session':
        # Same authenticated staging administrator, but only view permission in this UI.
        return handler.json({'me': {'email': user['email'], 'role': 'viewer', 'permissions': {'inventory.view': True}}})
    if path == '/api/inventory':
        params = parse_qs(urlsplit(url).query, keep_blank_values=True, max_num_fields=8)
        if any(key not in ('mode', 'state', 'page', 'q') or len(values) != 1 for key, values in params.items()):
            raise PilotError('INVALID_REQUEST', 400)
        mode, state, page, q = (params.get(k, [d])[0] for k, d in
                               (('mode', 'test'), ('state', 'active'), ('page', '1'), ('q', '')))
        if mode != 'test' or state not in ('active', 'all', 'low', 'inactive') or not page.isascii() or not page.isdecimal() or len(page) > 5 or int(page) < 1 or len(q) > 160:
            raise PilotError('INVALID_REQUEST', 400)
        needle = q.strip().casefold()
        fields = (ITEM['barcode'], ITEM['data']['name'], ITEM['data']['variant'], ITEM['data']['location'])
        match = state in ('active', 'all') and any(needle in value.casefold() for value in fields)
        return handler.json({'data': [ITEM] if match and int(page) == 1 else [], 'total': int(match),
                             'page': int(page), 'checked_at': datetime.now(timezone.utc).isoformat()})
    if path == '/api/inventory/' + ident:
        return handler.json({'data': ITEM, 'history': [], 'total': 0,
                             'checked_at': datetime.now(timezone.utc).isoformat()})
    if path in ('/inventory', '/inventory/' + ident):
        name, mime, headers = 'inventory-staging.html', 'text/html; charset=utf-8', None
    elif path == '/inventory.js':
        name, mime, headers = 'inventory-staging.js', 'text/javascript; charset=utf-8', None
    elif path == '/api/inventory/' + ident + '/labels.pdf':
        name, mime = 'inventory-staging-label.pdf', 'application/pdf'
        headers = {'Content-Disposition': 'attachment; filename="CustomU_Staging_Barcode_Label.pdf"'}
    else:
        raise PilotError('NOT_FOUND', 404)
    payload = (STATIC / name).read_bytes()
    handler.send_headers(mime=mime, extra=headers, length=len(payload))
    handler.wfile.write(payload)
