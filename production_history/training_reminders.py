"""Private staff training digest. Runs on the existing production app only."""
from datetime import date, datetime
import hashlib
import hmac
import os
from threading import Thread
import time
import uuid
from zoneinfo import ZoneInfo

from email_delivery import Settings, address, canonical
from workspace_codec import parse

ORIGIN = 'https://manager.custom-u.com'
NASSAU = ZoneInfo('America/Nassau')


def reminder_text(row):
    """Keep course content and results inside the authenticated workspace."""
    total = int(row['count'])
    today = date.fromisoformat(row['today'])
    lines = []
    for group in row['dates'][:10]:
        count = int(group['count'])
        if group['due']:
            due = date.fromisoformat(group['due'])
            when = 'overdue since' if due < today else 'due today,' if due == today else 'due'
            when += ' ' + due.strftime('%A, %B %d, %Y').replace(' 0', ' ')
        else:
            when = 'with no deadline'
        lines.append(f"• {count} {'module' if count == 1 else 'modules'} {when}")
    if len(row['dates']) > 10:
        lines.append('See My training for the full list.')
    noun = 'module' if total == 1 else 'modules'
    subject = f'Custom U | {total} training {noun} to complete'
    body = (f'Hello,\n\nYou have {total} training {noun} to complete in Business Manager.\n\n'
            + '\n'.join(lines) + '\n\nSign in to My training to continue your courses and complete the tests.\n'
            + ORIGIN + '/hr/training\n\nIf you need help, please speak with your manager.\n\nCustom U')
    return subject, body


class Runner:
    def __init__(self, provider, config, transport):
        self.provider, self.config, self.transport = provider, config, transport

    def call(self, op, ident, **attributes):
        packet = canonical(dict(op=op, id=ident, expires=int(time.time()) + 80, live=True, **attributes))
        signature = hmac.new(bytes.fromhex(self.config.secret),
                             ('training180\n' + packet).encode(), hashlib.sha256).hexdigest()
        raw = self.provider.call('/rest/v1/rpc/custom_u_training_mail_worker_180', None,
                                 {'payload': {'message': packet, 'signature': signature}}, limit=64000)
        result = parse(raw)
        if not isinstance(result, dict) or 'error' in result:
            raise ValueError('TRAINING_MAIL_UNAVAILABLE')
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
                state, provider_id, _ = self.transport.internal_alert(
                    ident, self.config.sender, to, subject, message)
                if state not in ('accepted', 'rejected', 'uncertain'):
                    state, provider_id = 'uncertain', None
            except (KeyError, TypeError, ValueError):
                state, provider_id = 'rejected', None
            except Exception:
                state, provider_id = 'uncertain', None
            if self.call('settle', ident, state=state, provider_id=provider_id).get('settled') is not True:
                raise ValueError('TRAINING_MAIL_UNCONFIRMED')
            # Bound the request rate on the shared mail account.
            time.sleep(1)


def start(app, provider, enabled):
    # The production WSGI worker is already running continuously. The database
    # claim also protects against overlap during a rolling deployment.
    if not enabled or app.config.get('CUSTOMU_PUBLIC_ORIGIN') != ORIGIN:
        return
    if os.getenv('CUSTOMU_PRODUCTION_ORIGIN', '').rstrip('/') != ORIGIN:
        return
    if os.getenv('CUSTOMU_TRAINING_REMINDERS', '1') != '1':
        return
    try:
        config = Settings()
    except ValueError:
        return
    transport = app.extensions.get('email_transport')
    if config.test_mode or not config.ready or transport is None:
        return
    runner = Runner(provider, config, transport)

    def daily():
        while True:
            try:
                if 9 <= datetime.now(NASSAU).hour < 17:
                    runner.run()
            except Exception:
                app.logger.warning('Training reminders could not complete. Review delivery states.')
            time.sleep(300)

    Thread(target=daily, daemon=True, name='training-reminders').start()
