"""Scheduled staff report alerts using the existing production mail account."""
from datetime import datetime
import hashlib
import hmac
import os
from threading import Thread
import time
import uuid
from zoneinfo import ZoneInfo

from flask import jsonify

from email_delivery import Settings, address, canonical
from workspace_codec import parse

ORIGIN = 'https://manager.custom-u.com'
NASSAU = ZoneInfo('America/Nassau')


def reminder_text(row):
    """Keep staff identity, results and operational data behind sign-in."""
    lane = {'weekly': 'weekly', 'monthly': 'monthly'}[row['lane']]
    deadline = datetime.fromisoformat(row['due_at'].replace('Z', '+00:00'))
    if deadline.tzinfo is None:
        raise ValueError('INVALID_DEADLINE')
    due = deadline.astimezone(NASSAU).strftime('%A, %B %d, %Y at %I:%M %p').replace(' 0', ' ')
    event = row['event']
    if event == 'escalation':
        subject = 'Overdue staff report'
        note = (f'A {lane} report was due on {due} Nassau time and is still outstanding. '
                'Open Staff Reports to review the deadline and follow up.')
    elif event == 'late':
        subject = f'Your {lane} report is overdue'
        note = (f'Your {lane} report was due on {due} Nassau time. '
                'Please complete and submit it in My Reports as soon as possible.')
    elif event in ('soon', 'today'):
        subject = f'Your {lane} report is due ' + ('today' if event == 'today' else 'soon')
        note = (f'Your {lane} report is due on {due} Nassau time. '
                'Please check the figures and submit your completed report in My Reports.')
    else:
        raise ValueError('INVALID_EVENT')
    return 'Custom U | ' + subject, f'Hello,\n\n{note}\n\nSign in to Business Manager\n{ORIGIN}/hr/reports\n\nCustom U'


class Runner:
    def __init__(self, provider, config, transport):
        self.provider, self.config, self.transport = provider, config, transport

    def call(self, op, ident, **attributes):
        request = canonical(dict(op=op, id=ident, expires=int(time.time()) + 80, live=True, **attributes))
        signature = hmac.new(bytes.fromhex(self.config.secret),
                             ('reports184\n' + request).encode(), hashlib.sha256).hexdigest()
        result = parse(self.provider.call('/rest/v1/rpc/custom_u_report_mail_worker_184', None,
                       {'payload': {'message': request, 'signature': signature}}, limit=64000))
        if not isinstance(result, dict) or 'error' in result:
            raise ValueError('REPORT_MAIL_UNAVAILABLE')
        return result

    def run(self):
        if self.config.test_mode or not self.config.ready or self.transport is None:
            return
        for _ in range(20):
            ident = str(uuid.uuid4())
            if self.call('claim', ident).get('ready') is not True:
                break
            row = self.call('attempt', ident)
            if row.get('ready') is not True:
                continue
            try:
                to = address(row['email'])
                subject, message = reminder_text(row)
            except (TypeError, KeyError, ValueError):
                state, provider_id = 'rejected', None
            else:
                try:
                    state, provider_id, _ = self.transport.internal_alert(
                        ident, self.config.sender, to, subject, message)
                    if state not in ('accepted', 'rejected', 'uncertain'):
                        state, provider_id = 'uncertain', None
                except Exception:
                    state, provider_id = 'uncertain', None
            if self.call('settle', ident, state=state, provider_id=provider_id).get('settled') is not True:
                raise ValueError('REPORT_MAIL_UNCONFIRMED')
            time.sleep(1)


def start(app, provider, enabled):
    if not enabled or app.config.get('CUSTOMU_PUBLIC_ORIGIN') != ORIGIN:
        return
    if os.getenv('CUSTOMU_PRODUCTION_ORIGIN', '').rstrip('/') != ORIGIN:
        return
    if os.getenv('CUSTOMU_REPORT_REMINDERS', '1') != '1':
        return
    try:
        config = Settings()
    except ValueError:
        return
    transport = app.extensions.get('email_transport')
    if config.test_mode or not config.ready or transport is None:
        return
    runner = Runner(provider, config, transport)

    def tick():
        # Offset this loop from the training digest sharing the same sender.
        time.sleep(35)
        while True:
            try:
                if 9 <= datetime.now(NASSAU).hour < 17:
                    runner.run()
            except Exception:
                app.logger.warning('Report reminders could not complete. Review delivery states.')
            time.sleep(300)

    Thread(target=tick, daemon=True, name='report-reminders').start()


def install(app, provider, session, enabled, root, failure):
    start(app, provider, enabled)

    @app.get('/api/hr/report-alerts')
    def my_report_alerts():
        rec, me = session()
        if not enabled:
            raise failure('CUSTOMERS_NOT_ENABLED', 409)
        data = parse(provider.call('/rest/v1/rpc/custom_u_my_report_alerts_184', rec['token'], {}, limit=500000))
        if not isinstance(data, dict) or not me.get('user_id') or data.get('user_id') != me['user_id']:
            raise failure('ACCESS_DENIED', 403)
        response = jsonify(data)
        response.headers['Cache-Control'] = 'private, no-store'
        return response
