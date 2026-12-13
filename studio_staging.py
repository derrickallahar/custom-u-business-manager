"""Fictional pilot only. Short-lived, owner-scoped, in-memory catalogue reviews.

No database, outgoing HTTP, analytics service, new dependency or mail transport.
The existing staging server enforces same-origin and session/CSRF checks.
"""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path
import re
import secrets
import threading
import time

from pilot_core import PilotError

ROOT = Path(__file__).resolve().parent / 'static' / 'studio'
TTL = 7200
MAX_PAYLOAD = 2_600_000
READER = {'/studio/review', '/studio/catalogue.js', '/studio/studio.css'}
ASSETS = {'/studio': 'index.html', '/studio/review': 'review.html',
          '/studio/models.js': 'models.js', '/studio/catalogue.js': 'catalogue.js',
          '/studio/studio.js': 'studio.js', '/studio/studio.css': 'studio.css'}
REVIEW_ACTIONS = {'/studio/review/open', '/studio/review/choose'}
STAFF_ACTIONS = {'/studio/share', '/studio/revoke', '/studio/draft'}


def check(ok):
    if not ok:
        raise PilotError('INVALID_STUDIO_DATA')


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
            raise PilotError('INVALID_STUDIO_DATA') from None
        check(raw.startswith(b'\xff\xd8\xff') and raw.endswith(b'\xff\xd9'))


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
        priced.append({**{k: item[k] for k in ('name', 'finish', 'placement', 'colour')},
                       'quantity': q, 'unit_cents': unit, 'vat_cents': vat})
        net += line
        tax += vat
    check(net + tax <= 100_000_000_000)
    return dict(client=doc['client'], title=doc['title'], revision=doc['revision'],
                lines=priced, subtotal_cents=net, vat_cents=tax, total_cents=net+tax)


class Studio:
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

    def get(self, h, path, user):
        h.authorized(user, 'staff')
        if path in ASSETS:
            return asset(h, path)
        with self.lock:
            self.prune()
            if path == '/studio/status':
                links = [dict(id=k, title=v['doc']['title'], revision=v['doc']['revision'],
                              views=v['views'], responses=v['responses'], latest=v['latest'],
                              minutes=max(1, int((v['until']-time.monotonic()+59)/60)))
                         for k, v in self.links.items() if v['owner'] == user['id']]
                payload = {'links': links}
            elif path == '/studio/drafts':
                h.authorized(user, 'quotes.view')
                payload = {'data': [v['data'] for v in self.drafts.values() if v['owner'] == user['id']]}
            else:
                raise PilotError('NOT_FOUND', 404)
        return h.json(payload)

    def post(self, path, data, owner=None):
        with self.lock:
            self.prune()
            if path in REVIEW_ACTIONS:
                return self.review(path, data)
            if owner is None:
                raise PilotError('LOGIN_REQUIRED', 401)
            if path == '/studio/revoke':
                exact(data, 'id')
                string(data['id'], 32)
                if self.links.get(data['id'], {}).get('owner') != owner:
                    raise PilotError('NOT_FOUND', 404)
                del self.links[data['id']]
                return {'revoked': True}
            if path == '/studio/share':
                exact(data, 'doc')
                doc = data['doc']
                validate(doc)
                if len(self.links) >= 6:
                    raise PilotError('STUDIO_FULL', 409)
                key = secrets.token_hex(12)
                secret = secrets.token_urlsafe(32)
                self.links[key] = dict(owner=owner, until=time.monotonic()+TTL,
                    digest=hashlib.sha256(secret.encode()).digest(), doc=doc,
                    views=0, responses=0, latest=None)
                return dict(id=key, secret=secret)
            if path == '/studio/draft':
                exact(data, 'doc selection')
                validate(data['doc'])
                draft = quote(data['doc'], data['selection'])
                key = hashlib.sha256(json.dumps([owner, draft], sort_keys=True).encode()).hexdigest()
                if key not in self.drafts:
                    if len(self.drafts) >= 50:
                        raise PilotError('STUDIO_FULL', 409)
                    draft['number'] = 'TEST-'+key[:10].upper()
                    self.drafts[key] = dict(owner=owner, until=time.monotonic()+TTL, data=draft)
                return self.drafts[key]['data']
            raise PilotError('NOT_FOUND', 404)

    def review(self, path, data):
        exact(data, 'secret' if path.endswith('/open') else 'secret selection')
        string(data['secret'], 55)
        digest = hashlib.sha256(data['secret'].encode()).digest()
        row = next((r for r in self.links.values() if secrets.compare_digest(r['digest'], digest)), None)
        if row is None:
            raise PilotError('NOT_FOUND', 404)
        if path.endswith('/open'):
            row['views'] += 1
            return row['doc']
        quote(row['doc'], data['selection'])
        if row['latest'] != data['selection']:
            row['latest'] = data['selection']
            row['responses'] += 1
        return {'recorded': True}


def asset(h, path):
    name = ASSETS[path]
    mime = {'.html':'text/html', '.js':'text/javascript', '.css':'text/css'}[Path(name).suffix]
    data = (ROOT/name).read_bytes()
    if name.endswith('.html'):
        data = data.replace(b'<!--BRAND-->', (ROOT/'brand.svg').read_bytes())
    h.send_headers(mime=mime+'; charset=utf-8', length=len(data))
    h.wfile.write(data)
