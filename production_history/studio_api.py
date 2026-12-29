"""Mockup Studio. Private editor, expiring catalogue reviews and unsaved quotes."""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
import re
import secrets
import threading
import time

from flask import request, jsonify
from staff_access import can
from workspace_codec import parse
from io import BytesIO
from PIL import Image


class StudioError(Exception):
    def __init__(self, code, status=400):
        self.code, self.status = code, status

ROOT = Path(__file__).resolve().parent / 'static' / 'studio'
TTL = 7200
MAX_PAYLOAD = 3_000_000
READER = {'/studio/review', '/studio/catalogue.js', '/studio/studio.css'}
ASSETS = {'/studio': 'index.html', '/studio/review': 'review.html',
          '/studio/models.js': 'models.js', '/studio/catalogue.js': 'catalogue.js',
          '/studio/studio.js': 'studio.js', '/studio/studio.css': 'studio.css'}
REVIEW_ACTIONS = {'/studio/review/open', '/studio/review/choose'}
STAFF_ACTIONS = {'/studio/share', '/studio/revoke', '/studio/draft'}


def check(ok):
    if not ok:
        raise StudioError('INVALID_STUDIO_DATA')


def exact(value, fields):
    check(isinstance(value, dict) and set(value) == set(fields.split()))


def number(n, low, high):
    check(type(n) is int and low <= n <= high)


def string(s, limit, required=True):
    check(isinstance(s, str) and len(s) <= limit and (s.strip() or not required)
          and not re.search(r'[\x00-\x1f\x7f\ud800-\udfff]', s))


def ident(s):
    check(isinstance(s, str) and re.fullmatch('[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', s))


def validate(doc):
    exact(doc, 'revision client title intro items')
    ident(doc['revision'])
    string(doc['client'], 100)
    string(doc['title'], 120)
    string(doc['intro'], 340, False)
    check(isinstance(doc['items'], list) and 1 <= len(doc['items']) <= 12)
    seen = set()
    for item in doc['items']:
        exact(item, 'id group name desc finish placement colour rates vat photo')
        for key in ('id', 'group'):
            ident(item[key])
        check(item['id'] not in seen)
        seen.add(item['id'])
        for key, limit in [('name', 120), ('desc', 280), ('finish', 40),
                           ('placement', 75), ('colour', 40)]:
            string(item[key], limit, key != 'desc')
        number(item['vat'], 0, 10000)
        rates = item['rates']
        check(isinstance(rates, list) and len(rates) == 3)
        for rate, minimum in zip(rates, [1, 50, 100]):
            check(isinstance(rate, list) and len(rate) == 2)
            number(rate[0], minimum, minimum)
            number(rate[1], 1, 9999999)
        jpg = item['photo']
        check(isinstance(jpg, str) and jpg.startswith('data:image/jpeg;base64,') and len(jpg) <= 600000)
        try:
            raw = base64.b64decode(jpg[23:], validate=True)
        except ValueError:
            raise StudioError('INVALID_STUDIO_DATA') from None
        check(raw.startswith(b'\xff\xd8\xff') and raw.endswith(b'\xff\xd9'))


        try:
            with Image.open(BytesIO(raw), formats=['JPEG']) as image:
                check(image.size == (780, 780))
                image.verify()
        except (OSError, ValueError, Image.DecompressionBombError):
            raise StudioError('INVALID_STUDIO_DATA') from None


def quote(doc, selection):
    """Only opaque IDs and quantities come back from a reviewer."""
    exact(selection, 'version revision lines')
    number(selection['version'], 1, 1)
    check(selection['revision'] == doc['revision'])
    lines = selection['lines']
    check(isinstance(lines, list) and 1 <= len(lines) <= len(doc['items']))
    rows = {r['id']: r for r in doc['items']}
    seen, priced = set(), []
    net = tax = 0
    for choice in lines:
        exact(choice, 'id quantity')
        ident(choice['id'])
        item = rows.get(choice['id'])
        check(item and item['group'] not in seen)
        seen.add(item['group'])
        q = choice['quantity']
        number(q, 1, 10000)
        unit = next(cost for minq, cost in reversed(item['rates']) if q >= minq)
        line = q * unit
        vat = (line * item['vat'] + 5000) // 10000
        detail = item['name'] + ' · ' + item['colour']
        if item['desc']:
            detail += '\n' + item['desc']
        priced.append(dict(description=detail,finish=item['finish'],placement=item['placement'],
                           unit='Each',quantity=str(q),unit_price=f'{unit//100}.{unit%100:02d}',
                           vat_rate=f"{item['vat']//100}.{item['vat']%100:02d}",discount_percent='0'))
        net += line
        tax += vat
    check(net + tax <= 100_000_000_000)
    return dict(client=doc['client'], title=doc['title'], revision=doc['revision'],
                lines=priced, subtotal_cents=net, vat_cents=tax, total_cents=net+tax)


class Studio:
    """One bounded in-memory store on the existing single-worker staff service."""
    def __init__(self):
        self.links = {}
        self.drafts = {}
        self.lock = threading.Lock()

    def prune(self):
        now = time.monotonic()
        for records in (self.links, self.drafts):
            for key in list(records):
                if records[key]['until'] <= now:
                    del records[key]

    @staticmethod
    def owned(records, key, owner):
        string(key, 64)
        entry = records.get(key)
        if not entry or entry['owner'] != owner:
            raise StudioError('STUDIO_EXPIRED', 404)
        return entry

    def status(self, owner):
        with self.lock:
            self.prune()
            return {'links': [dict(id=k, title=v['doc']['title'], revision=v['doc']['revision'],
                           views=v['views'],responses=v['responses'],latest=v['latest'],
                           minutes=max(1, int((v['until']-time.monotonic()+59)/60)))
                     for k,v in self.links.items() if v['owner']==owner]}

    def load_draft(self, owner, key):
        with self.lock:
            self.prune()
            return self.owned(self.drafts,key,owner)['data']

    def post(self, path, data, owner=None):
        # No image decoding under the shared lock.
        if path=='/studio/share' or (path=='/studio/draft' and isinstance(data,dict) and 'doc' in data):
            exact(data, 'doc' if path=='/studio/share' else 'doc selection')
            validate(data['doc'])
        with self.lock:
            self.prune()
            if path in REVIEW_ACTIONS:
                return self.review(path,data)
            if not owner:
                raise StudioError('LOGIN_REQUIRED',401)
            if path in ('/studio/revoke','/studio/response'):
                exact(data,'id')
                link = self.owned(self.links,data['id'],owner)
                if path=='/studio/response':
                    if not link['latest']:
                        raise StudioError('NO_RESPONSE',409)
                    return dict(doc=link['doc'],selection=link['latest'])
                del self.links[data['id']]
                return {'revoked':True}
            if path=='/studio/share':
                if len(self.links)>=6:
                    raise StudioError('STUDIO_FULL',409)
                key=secrets.token_hex(12)
                secret=secrets.token_urlsafe(32)
                self.links[key]=dict(owner=owner,until=time.monotonic()+TTL,
                    digest=hashlib.sha256(secret.encode()).digest(),doc=data['doc'],
                    views=0,responses=0,latest=None)
                return dict(id=key,secret=secret)
            if path=='/studio/draft':
                check(isinstance(data,dict))
                if 'doc' in data:
                    # Staff-owned local project. A returned selection file supplies
                    # only IDs and quantities, never pricing, VAT, or a customer ID.
                    doc=data['doc']
                else:
                    # The server copy is authoritative for hosted selections.
                    exact(data,'id selection')
                    link=self.owned(self.links,data['id'],owner)
                    if not link['latest'] or data['selection']!=link['latest']:
                        raise StudioError('STUDIO_CHANGED',409)
                    doc=link['doc']
                draft=quote(doc,data['selection'])
                for key,row in self.drafts.items():
                    if row['owner']==owner and row['data']==draft:
                        return {'id':key}
                if len(self.drafts)>=50:
                    raise StudioError('STUDIO_FULL',409)
                key=secrets.token_hex(16)
                self.drafts[key]=dict(owner=owner,until=time.monotonic()+TTL,data=draft)
                return {'id':key}
            raise StudioError('STUDIO_EXPIRED',404)

    def review(self,path,data):
        exact(data,'secret' if path.endswith('/open') else 'secret selection')
        string(data['secret'],55)
        digest=hashlib.sha256(data['secret'].encode()).digest()
        row=next((r for r in self.links.values() if secrets.compare_digest(r['digest'],digest)),None)
        if row is None:
            raise StudioError('STUDIO_EXPIRED',404)
        if path.endswith('/open'):
            row['views']+=1
            return row['doc']
        quote(row['doc'],data['selection'])
        if row['latest']!=data['selection']:
            row['latest']=data['selection']
            row['responses']+=1
        return {'recorded':True}


def install(app,provider,session,enabled,root,failure):
    studio=Studio()

    def staff(*permissions):
        _,me=session()
        if not enabled or not all(can(me,k) for k in ('products.view','customers.view',*permissions)):
            raise failure('ACCESS_DENIED',403)
        return me

    @app.errorhandler(StudioError)
    def studio_failure(exc):
        return jsonify(error=exc.code),exc.status

    def studio_asset():
        name=ASSETS[request.path]
        if request.path not in READER:
            staff()
        data=(ROOT/name).read_bytes()
        mime={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[Path(name).suffix]
        if name.endswith('.html'):
            data=data.replace(b'<!--BRAND-->',(ROOT/'brand.svg').read_bytes())
        return app.response_class(data,mimetype=mime)

    def studio_action():
        path=request.path
        if path in REVIEW_ACTIONS:
            owner=None
        else:
            permissions=('quotes.view','quotes.create') if path=='/studio/draft' else ('products.send',)
            owner=staff(*permissions)['user_id']
        request.max_content_length=MAX_PAYLOAD if path in ('/studio/share','/studio/draft') else 12000
        try:
            payload=parse(request.get_data())
        except (ValueError,RecursionError):
            raise failure('INVALID_STUDIO_DATA',400) from None
        return jsonify(studio.post(path,payload,owner))

    for path in ASSETS:
        app.add_url_rule(path,view_func=studio_asset,methods=['GET'])
    for path in STAFF_ACTIONS|REVIEW_ACTIONS|{'/studio/response'}:
        app.add_url_rule(path,view_func=studio_action,methods=['POST'])

    @app.get('/studio/status')
    def studio_status():
        return jsonify(studio.status(staff('products.send')['user_id']))

    @app.get('/studio/draft/<key>')
    def studio_draft(key):
        return jsonify(studio.load_draft(staff('quotes.view','quotes.create')['user_id'],key))
