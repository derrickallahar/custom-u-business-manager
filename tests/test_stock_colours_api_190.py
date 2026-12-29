"""Exercise Flask, real inventory procedures and label rendering with made-up stock."""
import subprocess
from pathlib import Path
from uuid import uuid4

import fitz
import flask
import inventory_api
from test_stocktake_ui_188 import Failure, Provider


def exercise(provider):
    app = flask.Flask('inventory_colour_tests')

    @app.errorhandler(Failure)
    def fail(exc):
        return flask.jsonify(error=exc.code), exc.status

    inventory_api.install(app, provider, lambda: ({'token': 'fixture'},provider.access(None)),
                          True,Path('production_history'),Failure)
    client = app.test_client()
    api = '/api/inventory/'
    path = api+'colours'

    def card(ident):
        r = client.get(api+ident+'?stocktake=1&mode=live&page=1')
        assert r.status_code == 200,r.data[:120]
        return r.json

    catalogue = client.get(api+'catalogue?mode=live').json['data']
    product = next(p for p in catalogue if p['name']=='Sample vessel')
    source = client.post(api+'stocktake',json=dict(op='prepare',mode='live',product_id=product['id'],
                         variant='15 oz',kind='item',unit='each',confirm=True)).json['data']
    before = card(source['id'])
    assert before['colours'] is None and source['uncounted']
    black = dict(colour='Black',quantity='7',location='Shelf C')
    red = dict(colour='Red',quantity='0',location='Shelf D')
    body = dict(source_id=source['id'],version=source['version'],template=None,base_variant='15 oz - Tall',
                request_id=str(uuid4()),mode='live',rows=[black,red],confirm=True)
    for change in [dict(confirm=False),dict(version=True),dict(op='create'),dict(rows=[]),dict(rows=[black]*25),
                   dict(rows=[dict(red,quantity=3)]),dict(rows=[dict(black,quantity='')]),dict(template={}),
                   dict(rows=[dict(black,quantity='1.5')]),dict(rows=[dict(red,barcode='other')])]:
        assert client.post(path,json={**body,**change}).status_code == 400,change
    assert card(source['id'])['data']==before['data'] and card(source['id'])['colours'] is None
    assert client.post(path,json=dict(body,rows=[black,black])).status_code == 409
    provider.role='office'
    assert client.post(path,json=body).status_code == 403
    provider.role='full'
    r=client.post(path,json=body)
    assert r.status_code==200,r.data[:200]
    ids=r.json['created_ids']
    assert len(ids)==len(set(ids))==2 and r.json['existing'] is False
    retry=client.post(path,json=body).json
    assert retry['existing'] and retry['created_ids']==ids
    assert card(source['id'])['data']==before['data']
    rows=card(source['id'])['colours']['items']
    assert len(rows)==2 and sum(float(i['quantity']) for i in rows)==7
    assert [i['colour'] for i in rows]==['Black','Red']
    assert [len(card(i)['history']) for i in ids]==[1,0]
    assert client.get(api+ids[0]+'?stocktake=1&mode=test').status_code==404
    provider.role='office'
    assert card(ids[0])['colours']['items']==rows
    provider.role='admin'
    for row in rows:
        for kind in ('quote','invoice'):
            scan=client.get(api+'sales-scan',query_string=dict(mode='live',document=kind,code=row['barcode']))
            assert scan.status_code==200 and scan.json['data']['product_id']==product['id']
            assert scan.json['data']['variant']=='15 oz - Tall - '+row['colour']
    pdf=client.post(api+'labels.pdf',json=dict(ids=ids,mode='live'))
    assert pdf.status_code==200
    with fitz.open(stream=pdf.data,filetype='pdf') as labels:
        text=labels[0].get_text()
        assert all(i['barcode'] in text and i['colour'] in text for i in rows)
    print('PASS staff colour entry, mode, zero count, retries, parent unchanged, PDF and quote/invoice lookups.')


if __name__=='__main__':
    with subprocess.Popen(['node',str(Path(__file__).with_name('inventory_fixture.mjs'))],
                          stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True) as db:
        assert any(s.strip()=='READY' for s in db.stdout)
        try:
            exercise(Provider(db))
        finally:
            db.stdin.close()
            assert db.wait()==0
