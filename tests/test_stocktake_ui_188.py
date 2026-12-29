"""Offline staff stocktake, using the real inventory HTTP routes and PostgreSQL migrations."""
import json
import os
from pathlib import Path
import re
import subprocess

import fitz
import flask
from PIL import Image
from playwright.sync_api import expect, sync_playwright
import zxingcpp

import inventory_api

ORIGIN = 'https://inventory.example.invalid'
ACTION = '/api/inventory/stocktake'


class Provider:
    role = 'full'

    def __init__(self, db):
        self.db = db

    def access(self, token):
        return dict(role='admin' if self.role == 'admin' else 'office',
                    user_id='synthetic-' + self.role, email='tester@example.invalid',
                    permissions={'inventory.view': True, 'inventory.receive': True,
                                 'inventory.issue': self.role == 'full', 'products.view': self.role == 'full'})

    def call(self, path, token, body, limit=0):
        print(json.dumps(dict(path=path, payload=body['payload'], role=self.role)), file=self.db.stdin, flush=True)
        return self.db.stdout.readline().encode()


class Failure(Exception):
    def __init__(self, code, status=503):
        self.code, self.status = code, status


def stocktake(page, provider):
    app = flask.Flask('offline_stocktake')

    @app.get('/api/session')
    def get_session():
        return flask.jsonify(me=provider.access(None))

    @app.errorhandler(Failure)
    def fail(exc):
        return flask.jsonify(error=exc.code), exc.status

    inventory_api.install(app, provider, lambda: ({'token': 'test'}, provider.access(None)),
                          True, Path('production_history'), Failure)
    client = app.test_client()
    calls, errors = [], []
    lose_opening = True

    def route(r):
        nonlocal lose_opening
        req = r.request
        if not req.url.startswith(ORIGIN + '/'):
            errors.append('External request: ' + req.url)
            return r.abort()
        path = req.url[len(ORIGIN):]
        resp = client.open(path, base_url=ORIGIN, method=req.method, data=req.post_data,
                           content_type=req.headers.get('content-type'))
        if req.method == 'POST':
            calls.append((path, req.post_data_json))
            if lose_opening and path == ACTION and req.post_data_json['op'] == 'opening' and resp.status_code == 200:
                # The database committed, but the browser never received the response.
                lose_opening = False
                return r.abort()
        if resp.status_code >= 400:
            errors.append((path, resp.status_code, resp.get_json(silent=True)))
        r.fulfill(status=resp.status_code, body=resp.data, content_type=resp.content_type)

    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.context.set_offline(True)
    page.route('**/*', route)
    page.set_default_timeout(5000)
    page.clock.install()
    page.goto(ORIGIN + '/inventory?mode=live')
    picker = page.locator('#stock-catalogue')
    search = page.locator('#search')
    checks = page.locator('#rows input[type=checkbox]')
    opening = page.locator('#opening-count')
    barcode = page.locator('#item-barcode')
    stock = page.locator('#stock')
    codes = []
    for size in ('11 oz', '15 oz'):
        picker.get_by_role('button', name='Add from catalogue', exact=True).click()
        picker.get_by_label('Search catalogue').fill('Sample vessel')
        picker.locator('.catalogue-choice:visible').click()
        picker.get_by_role('button', name=size, exact=True).click()
        picker.get_by_role('button', name='Prepare LIVE item', exact=True).click()
        expect(opening).to_be_visible()
        expect(page.locator('#movement-form')).to_be_hidden()
        expect(page.locator('#edit-item')).to_be_hidden()
        expect(page.locator('#delete-item')).to_be_hidden()
        expect(page.locator('#item-variant')).to_contain_text(size)
        expect(barcode).to_contain_text('CU-S-')
        codes.append(barcode.inner_text().split()[-1])
        page.locator('#back').click()
    assert len(set(codes)) == 2
    assert [body['op'] for path, body in calls] == ['prepare', 'prepare']
    page.locator('#state').select_option('uncounted')
    expect(checks).to_have_count(2)
    checks.first.check()
    checks.last.check()
    with page.expect_download() as download:
        page.locator('#print-selected').click()
    assert calls[-1][0] == '/api/inventory/labels.pdf'
    assert len(calls[-1][1]['ids']) == 2
    with fitz.open(stream=download.value.path().read_bytes(), filetype='pdf') as labels:
        assert len(labels) == 1
        scanned = []
        for x in (36, 324):
            pix = labels[0].get_pixmap(dpi=300, clip=fitz.Rect(x, 36, x + 216, 108))
            scan = zxingcpp.read_barcode(Image.frombytes('RGB', (pix.width, pix.height), pix.samples))
            assert scan and scan.format == zxingcpp.BarcodeFormat.Code128
            scanned.append(scan.text)
    assert scanned == codes
    print('PASS staff prepared two uncounted variants and both printed barcodes decoded')

    search.click()
    page.clock.fast_forward(5500)  # Pass the background refresh without losing scanner focus.
    expect(search).to_be_focused()
    page.keyboard.type(scanned[0])
    page.keyboard.press('Enter')
    expect(page.locator('#scan-popup')).to_be_visible()
    expect(page.locator('#scan-balance')).to_contain_text('first count')
    page.locator('[data-scan-action="opening"]').click()
    expect(opening).to_be_focused()
    expect(barcode).to_contain_text(codes[0])
    expect(opening).to_be_visible()
    assert len(calls) == 3
    supplier = '008123456789'
    page.locator('#supplier-code').fill(supplier)
    page.locator('#link-code').click()
    expect(page.locator('#code-list')).to_contain_text(supplier)
    page.locator('#back').click()
    search.fill(supplier)
    page.locator('#filters button[type=submit]').click()
    expect(page.locator('#scan-barcode')).to_contain_text(supplier)
    page.locator('[data-scan-action="view"]').click()
    expect(barcode).to_contain_text(codes[0])
    expect(opening).to_be_visible()
    assert len(calls) == 4 and calls[-1][1]['op'] == 'link'
    print('PASS Enter and Find open the same item without recording a movement')

    opening.fill('12')
    page.locator('#opening-location').fill('Demo shelf')
    page.locator('#confirm-opening').click()
    expect(page.locator('#retry')).to_be_enabled()
    page.reload()
    page.locator('#retry').click()
    expect(stock).to_have_text('12 each')
    expect(page.locator('#pending')).to_be_hidden()
    expect(page.locator('#item-location')).to_contain_text('Demo shelf')
    expect(opening).to_be_hidden()
    expect(page.locator('#history')).to_contain_text('Opening stock')
    path, original = calls[-1]
    assert path == ACTION and original['op'] == 'opening'
    assert calls[-2] == calls[-1]
    conflict = client.post(ACTION, json={**original, 'quantity': '99'})
    assert conflict.status_code == 409 and conflict.json['error'] == 'ALREADY_COUNTED'
    assert client.post(ACTION, json={**original, 'mode': 'test'}).status_code == 404
    page.locator('#back').click()
    page.locator('#scan-action').select_option('issue')
    search.click()
    page.keyboard.type(supplier)
    page.keyboard.press('Tab')
    expect(barcode).to_contain_text(codes[0])
    expect(stock).to_have_text('12 each')
    expect(page.locator('#history tr')).to_have_count(1)
    expect(page.locator('#movement-kind option')).to_have_count(2)
    expect(page.locator('#movement-kind')).to_have_value('issue')
    page.locator('#quantity').fill('3')
    page.locator('#reason').fill('Sample job')
    page.locator('#save-movement').click()
    expect(stock).to_have_text('9 each')
    expect(page.locator('#history tr')).to_have_count(2)
    print('PASS opening count survives interrupted retry, rejects changes and supports Tab scan to issue')

    page.set_viewport_size(dict(width=390, height=844))
    page.locator('#back').click()
    page.locator('#state').select_option('uncounted')
    expect(checks).to_have_count(1)
    search.fill(scanned[1])  # Internal labels work even with no scanner suffix.
    page.locator('[data-scan-action="opening"]').click()
    expect(barcode).to_contain_text(codes[1])
    opening.fill('0')
    page.locator('#opening-location').fill('Empty shelf')
    page.locator('#confirm-opening').click()
    expect(stock).to_have_text('0 each')
    expect(opening).to_be_hidden()
    expect(page.locator('#history-count')).to_contain_text('0 movements')
    page.locator('#back').click()
    page.locator('#state').select_option('uncounted')
    expect(page.locator('#count')).to_contain_text('0 stock items')
    provider.role = 'office'
    page.reload()
    expect(page.locator('#list-card')).to_be_visible()
    expect(picker).to_be_hidden()
    assert client.post(ACTION, json=original).status_code == 403
    assert client.get('/api/inventory/catalogue?mode=live').status_code == 403
    print('PASS suffixless scan, zero counted stock and staff permissions')

    provider.role = 'full'
    new = client.post(ACTION, json={**calls[0][1], 'variant': '11 oz - Red'})
    assert new.status_code == 200 and not new.json['existing']
    item = new.json['data']
    archive = dict(mode='live', op='edit', id=item['id'], data=item['data'],
                   active=False, confirm=True, version=item['version'])
    assert client.post(ACTION, json=archive).status_code == 403
    provider.role = 'admin'
    admin_item(page, item['barcode'], uncounted=True)
    stale = client.post(ACTION, json={**original, 'id': item['id'], 'version': item['version']})
    assert stale.status_code == 409 and stale.json['error'] == 'VERSION_CONFLICT'
    admin_item(page, codes[0], uncounted=False)
    assert not errors, errors
    print('PASS admin edit, protected archive, restore and barcode preservation without external requests or JS errors')


def admin_item(page, code, uncounted):
    page.goto(ORIGIN + '/inventory?mode=live')
    page.locator('#search').fill(code)
    page.locator('#search').press('Enter')
    page.locator('[data-scan-action="view"]').click()
    barcode = page.locator('#item-barcode')
    stock = page.locator('#stock')
    delete = page.locator('#delete-item')
    restore = page.locator('#restore-item')
    expect(barcode).to_contain_text(code)
    page.locator('#edit-item').click()
    page.locator('#location').fill('Updated shelf')
    page.locator('#save-item').click()
    expect(page.locator('#item-location')).to_contain_text('Updated shelf')
    expect(barcode).to_contain_text(code)
    if uncounted:
        expect(page.locator('#opening-count')).to_be_visible()
    else:
        expect(stock).to_have_text('9 each')
        delete.click()
        expect(page.locator('#archive-note')).to_contain_text(re.compile('zero|count|stock remains', re.I))
        expect(stock).to_have_text('9 each')
        expect(restore).to_be_hidden()
        page.locator('#movement-kind').select_option('count')
        page.locator('#quantity').fill('0')
        page.locator('#reason').fill('Verified empty shelf')
        page.locator('#save-movement').click()
        expect(stock).to_have_text('0 each')
    delete.click()
    expect(restore).to_be_visible()
    expect(page.locator('#movement-form')).to_be_hidden()
    expect(page.locator('#opening-count')).to_be_hidden()
    page.locator('#back').click()
    expect(page.locator('#count')).to_contain_text('2 stock items')
    expect(page.locator('#rows')).not_to_contain_text(code)
    page.locator('#state').select_option('inactive')
    expect(page.locator('#count')).to_contain_text('1 stock item')
    page.locator('#rows a').first.click()
    expect(barcode).to_contain_text(code)
    restore.click()
    expect(delete).to_be_visible()
    expect(restore).to_be_hidden()
    expect(barcode).to_contain_text(code)
    expect(page.locator('#item-location')).to_contain_text('Updated shelf')
    if uncounted:
        expect(page.locator('#opening-count')).to_be_visible()
    else:
        expect(stock).to_have_text('0 each')
        expect(page.locator('#history tr')).to_have_count(3)


if __name__ == '__main__':
    fixture = Path(__file__).with_name('inventory_fixture.mjs')
    with subprocess.Popen(['node', str(fixture)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as db:
        assert any(line.strip() == 'READY' for line in db.stdout)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'), headless=True)
            stocktake(browser.new_page(), Provider(db))
            browser.close()
        db.stdin.close()
        assert db.wait() == 0
