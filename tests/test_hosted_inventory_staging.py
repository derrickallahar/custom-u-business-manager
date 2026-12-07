"""Run the real staging HTTP routes with fictional sessions and no database."""
import http.client
import io
import json
import os
from pathlib import Path
import sys
import threading
import unittest
from unittest.mock import patch
from contextlib import redirect_stderr

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from cloud_server import COOKIE, PilotServer
import cloud_main
from inventory_staging import ITEM


STAGING = {'CUSTOMU_STAGING_ONLY': 'YES_FICTIONAL_ONLY', 'CUSTOMU_ENABLE_CLOUD': 'RUN_FICTIONAL_PILOT'}


class FixtureStore:
    def session(self, token):
        roles = {'fictional-admin': 'admin', 'fictional-staff': 'office'}
        if token in roles:
            return {'id': 1, 'role': roles[token], 'email': token + '@example.invalid',
                    'full_name': 'Fictional tester', 'permissions': {}}


def make_server(enabled=True):
    flags = STAGING if enabled else dict.fromkeys(STAGING, '')
    with patch.dict(os.environ, flags):
        server = PilotServer(('127.0.0.1', 0), FixtureStore(), 'https://127.0.0.1', b'T' * 32)
    host, port = server.server_address
    server.public_host = f'{host}:{port}'
    server.public_origin = 'http://' + server.public_host
    return server


class InventoryLookup(unittest.TestCase):
    def setUp(self):
        self.server = make_server()
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def request(self, path, token='fictional-admin', method='GET'):
        c = http.client.HTTPConnection(*self.server.server_address)
        headers = {'Origin': self.server.public_origin}
        if token:
            headers['Cookie'] = COOKIE + '=' + token
        body = None
        if method == 'POST':
            headers['Content-Type'] = 'application/json'
            body = '{}'
        try:
            c.request(method, path, body, headers)
            r = c.getresponse()
            return r.status, r.read(), dict(r.getheaders())
        finally:
            c.close()

    def data(self, path):
        status, payload, _ = self.request(path)
        self.assertEqual(status, 200, payload)
        return json.loads(payload)

    def test_admin_can_scan_one_sample_without_any_write(self):
        self.assertEqual(self.data('/healthz')['inventory_staging'], 'lookup-only')
        self.assertIn(b'Scan barcode or search', self.request('/inventory')[1])
        self.assertEqual(self.data('/api/inventory/session')['me']['permissions'], {'inventory.view': True})
        detail = '/api/inventory/' + ITEM['id']
        before = self.data(detail)
        for code in ('CU-T-00000001', 'cu-t-00000001', '%20CU-T-00000001%20'):
            found = self.data('/api/inventory?mode=test&q=' + code)
            self.assertEqual(found['data'], [ITEM])
        self.assertEqual(self.data('/api/inventory?mode=test&q=unknown')['data'], [])
        for path in ('/api/inventory/save', '/api/inventory/move', '/api/inventory', detail):
            self.assertEqual(self.request(path, method='POST')[0], 405)
        after = self.data(detail)
        self.assertEqual((before['data'], before['history']), (after['data'], after['history']))
        status, raw, headers = self.request(detail + '/labels.pdf')
        self.assertEqual(status, 200)
        self.assertTrue(raw.startswith(b'%PDF'))
        self.assertIn('Staging', headers['Content-Disposition'])

    def test_no_live_records_no_unauthenticated_access(self):
        for path in ('/inventory','/inventory.js','/api/inventory','/api/inventory/' + ITEM['id']):
            self.assertEqual(self.request(path, token='')[0], 401)
            self.assertEqual(self.request(path, token='fictional-staff')[0], 403)
        for path, status in (('/api/inventory?mode=live', 400), ('/api/inventory?mode=test&mode=live', 400),
                             ('/inventory/new', 404), ('/api/inventory/not-the-sample', 404)):
            self.assertEqual(self.request(path)[0], status)
        self.server.inventory_lookup = False
        self.assertNotIn('inventory_staging', self.data('/healthz'))
        self.assertEqual(self.request('/inventory')[0], 404)


class StartupDiagnostics(unittest.TestCase):
    def test_classifications(self):
        for phase, reason, expected in (
            ('DATABASE', 'FATAL: password authentication failed', 'STAGING_DB_AUTHENTICATION_FAILED'),
            ('DATABASE', 'FATAL: Tenant or user not found', 'STAGING_DB_POOLER_PROJECT_OR_USER_NOT_FOUND'),
            ('DATABASE', 'SSL error: certificate verify failed', 'STAGING_DB_TLS_FAILED'),
            ('DATABASE', 'the database system is starting up', 'STAGING_DB_NOT_READY'),
            ('DATABASE', 'connection timeout expired', 'STAGING_DB_CONNECTION_TIMED_OUT'),
            ('DATABASE', 'connection refused', 'STAGING_DB_HOST_UNREACHABLE'),
            ('DATABASE', 'unexpected error', 'STAGING_DB_CONNECTION_OR_QUERY_FAILED'),
            ('HTTP', 'test', 'STAGING_HTTP_STARTUP_ERROR'),
            ('STORAGE', 'test', 'STAGING_STORAGE_CONFIGURATION_ERROR'),
        ):
            with self.subTest(phase=phase, reason=reason):
                self.assertEqual(cloud_main.startup_failure_code(phase, RuntimeError(reason)), expected)

    def test_main_fails_closed_and_does_not_emit_private_exception_data(self):
        out = io.StringIO()
        with patch.object(cloud_main, 'required_environment', return_value=('https://fixture.invalid', 'DSN', 'ca', b'k'*32)), \
             patch.object(cloud_main, 'decode_certificate'), patch.object(cloud_main, 'write_ephemeral_certificate', return_value=None), \
             patch.object(cloud_main, 'StaffStore'), \
             patch.object(cloud_main, 'verify_only_fictional_data', side_effect=RuntimeError('password authentication failed - SENSITIVE_FIXTURE_VALUE')), \
             patch('cloud_server.run') as run, redirect_stderr(out), self.assertRaises(SystemExit) as raised:
            cloud_main.main()
        self.assertEqual(raised.exception.code, 1)
        self.assertEqual(out.getvalue(), 'CLOUD STAGING STOPPED: STAGING_DB_AUTHENTICATION_FAILED\n')
        run.assert_not_called()


if __name__ == '__main__':
    if sys.argv[1:] == ['serve']:
        fixture = make_server()
        print(fixture.public_origin, flush=True)
        fixture.serve_forever()
    else:
        unittest.main()
