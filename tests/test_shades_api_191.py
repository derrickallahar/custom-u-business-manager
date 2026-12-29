"""Offline Flask and PostgreSQL checks for optional shades on fictional stock."""
import json
import subprocess
from pathlib import Path
from uuid import uuid4

import flask
import inventory_api
from test_stocktake_ui_188 import Failure, Provider


def exercise(provider):
    app = flask.Flask('inventory_shades')

    @app.errorhandler(Failure)
    def fail(exc):
        return flask.jsonify(error=exc.code), exc.status

    inventory_api.install(app, provider, lambda: ({'token': 'fixture'}, provider.access(None)),
                          True, Path('production_history'), Failure)
    client = app.test_client()
    api = '/api/inventory/'
    colours = api + 'colours'
    shade = colours + '/shade'

    def post(path, body, status=200):
        r = client.post(path, json=body)
        assert r.status_code == status, (path, status, r.status_code, r.data[:150])
        return r.json

    def rpc(op, body):
        return json.loads(provider.call('/rest/v1/rpc/custom_u_stock_shades_191',
                                        'fixture', {'payload': dict(body, op=op)}))

    def card(ident):
        r = client.get(api + ident + '?stocktake=1&mode=live')
        assert r.status_code == 200, r.data[:150]
        return {k: v for k, v in r.json.items() if k != 'checked_at'}

    def shades(group):
        return {i['colour']: i['hex'] for i in group['items']}

    product = next(p for p in client.get(api + 'catalogue?mode=live').json['data']
                   if p['name'] == 'Sample vessel')
    base = post(api + 'stocktake', dict(op='prepare', mode='live', product_id=product['id'],
                                      variant='11 oz', kind='item', unit='each', confirm=True))['data']
    blue = dict(colour='Twilight blue', quantity='4', location='Bin A', hex='#0a1b2c')
    amber = dict(colour='Amber', quantity='0', location='Bin B')
    sage = dict(colour='Sage', quantity='2', location='Bin C', hex=None)
    batch = dict(source_id=base['id'], version=base['version'], template=None, base_variant='11 oz',
                 request_id=str(uuid4()), mode='live', rows=[blue, amber, sage], confirm=True)
    invalid = ['#fff', '#11223344', '#112233\n', 'ffaabb', '#gg00FF', 123456, {}, False]
    for value in invalid:
        bad = dict(batch, rows=[blue, dict(amber, hex=value)])
        post(colours, bad, 400)
        assert 'error' in rpc('create', bad)
    provider.role = 'office'
    post(colours, batch, 403)
    assert rpc('create', batch)['error'] == 'ACCESS_DENIED'
    provider.role = 'full'
    assert card(base['id'])['colours'] is None
    result = post(colours, batch)
    ids = result['created_ids']
    assert shades(result['data']) == {'Amber': None, 'Sage': None, 'Twilight blue': '#0A1B2C'}
    before = [card(i) for i in [base['id'], *ids]]
    edit = dict(mode='live', id=ids[0], previous='#0A1B2C', hex='#ff01ad')
    for value in invalid:
        post(shade, dict(edit, hex=value), 400)
        post(shade, dict(edit, previous=value), 400)
        assert 'error' in rpc('shade', dict(edit, hex=value))
    post(shade, dict(edit, quantity='8'), 400)
    post(shade, {k: v for k, v in edit.items() if k != 'previous'}, 400)
    for change in [dict(mode='test'), dict(id=base['id']), dict(id=str(uuid4()))]:
        post(shade, dict(edit, **change), 404)
    provider.role = 'office'
    post(shade, edit, 403)
    assert rpc('shade', edit)['error'] == 'ACCESS_DENIED'
    assert shades(card(ids[0])['colours']) == shades(result['data'])
    provider.role = 'full'
    changed = post(shade, edit)['data']
    assert shades(changed) == {'Amber': None, 'Sage': None, 'Twilight blue': '#FF01AD'}
    assert post(shade, edit)['data'] == changed
    assert post(shade, dict(edit, hex='#445566'), 409)['error'] == 'SHADE_CONFLICT'
    # An interrupted creation can be retried after a subsequent shade edit.
    replay = post(colours, batch)
    assert replay['existing'] and replay['created_ids'] == ids and replay['data'] == changed
    altered = dict(batch, rows=[dict(blue, hex='#010203'), amber, sage])
    assert post(colours, altered, 409)['error'] == 'ID_CONFLICT'
    assert all(card(i)['colours'] == changed for i in [base['id'], *ids])
    provider.role = 'admin'
    post(shade, dict(edit, id=ids[1], previous=None, hex='#000000'))
    post(shade, dict(edit, id=ids[1], previous='#000000', hex=None))
    cleared = post(shade, dict(edit, previous='#FF01AD', hex=None))['data']
    assert shades(cleared) == {'Amber': None, 'Sage': None, 'Twilight blue': None}
    provider.role = 'full'
    for prior, ident in zip(before, [base['id'], *ids]):
        assert card(ident) == dict(prior, colours=cleared)
    provider.role = 'admin'
    empty = card(ids[1])['data']
    post(api + 'save', dict(op='save', id=empty['id'], version=empty['version'], is_test=False,
                            active=False, data=empty['data']))
    post(shade, dict(edit, id=empty['id'], previous=None), 404)
    print('PASS optional shades, access, validation, mode, retries, stale edits, clearing and stock history.')


if __name__ == '__main__':
    with subprocess.Popen(['node', str(Path(__file__).with_name('inventory_fixture.mjs'))],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as db:
        assert any(s.strip() == 'READY' for s in db.stdout)
        try:
            exercise(Provider(db))
        finally:
            db.stdin.close()
            assert db.wait() == 0
