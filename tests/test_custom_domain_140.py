"""The hostname cutover must preserve links without relaxing access controls."""
import unittest

from production_app import create_app, Failure
from proof_response_api import review_link as proof_link
from quote_response_api import review_link as quote_link

NEW = 'https://manager.custom-u.com'
OLD = 'https://squid-app-czr39.ondigitalocean.app'


class Provider:
    def __init__(self):
        self.calls = []
        self.role = 'admin'
        self.network_allowed = True

    def login(self, email, password):
        self.calls.append('login')
        return {'access_token': 'fixture', 'expires_in': 3600}

    def access(self, token):
        if not self.network_allowed:
            raise Failure('OFFICE_NETWORK_REQUIRED', 403)
        return {'user_id': '00000000-0000-4000-8000-000000000001',
                'email': 'fixture@example.invalid', 'role': self.role,
                'permissions': {}}

    def logout(self, token):
        self.calls.append('logout')

    def call(self, path, token, body, limit=0):
        self.calls.append(path)
        raise AssertionError('No live provider or record writes expected')


class CustomDomain(unittest.TestCase):
    def setUp(self):
        self.provider = Provider()
        self.app = create_app(self.provider, NEW, '', True)
        self.client = self.app.test_client()

    def test_bookmarks_and_public_review_pages_redirect(self):
        for path in ('/', '/quotes?id=fixture&tab=preview', '/invoices/new',
                     '/catalogues?id=fixture', '/quote-review', '/proof-review', '/password'):
            for method in ('GET', 'HEAD'):
                with self.subTest(path=path, method=method):
                    result = self.client.open(path, method=method, base_url=OLD)
                    self.assertEqual(result.status_code, 307)
                    self.assertEqual(result.headers['Location'], NEW + path)
                    self.assertNotIn('#', result.headers['Location'])
                    self.assertEqual(result.headers['Cache-Control'], 'no-store')
                    self.assertEqual(result.headers['Referrer-Policy'], 'no-referrer')
                    self.assertNotIn('Set-Cookie', result.headers)
        self.assertEqual(self.provider.calls, [])

    def test_encoded_path_and_query_cannot_change_destination(self):
        path = '/a%23b%3Fc%25d?next=https%3A%2F%2Fevil.invalid%2F&value=a%26b'
        result = self.client.get(path, base_url=OLD)
        self.assertEqual(result.headers['Location'], NEW + path)
        self.assertNotIn('#', result.headers['Location'])
        result = self.client.get('/proof-review', base_url=OLD,
                                 headers={'X-Forwarded-Host': 'evil.invalid'})
        self.assertEqual(result.headers['Location'], NEW + '/proof-review')

    def test_old_posts_and_api_requests_are_not_forwarded(self):
        for method, path in (('POST', '/api/login'), ('POST', '/api/proof-review/respond'),
                             ('POST', '/password'), ('GET', '/api/session'),
                             ('HEAD', '/api/team'), ('DELETE', '/quotes')):
            result = self.client.open(path, method=method, base_url=OLD,
                                      headers={'Origin': OLD}, json={})
            self.assertEqual(result.status_code, 403)
            self.assertNotIn('Location', result.headers)
        self.assertEqual(self.provider.calls, [])

    def test_unknown_hosts_and_cross_origin_requests_still_fail(self):
        for host in ('https://evil.invalid', 'https://manager.custom-u.com.evil.invalid',
                     'https://oyster-app-ami87.ondigitalocean.app'):
            result = self.client.get('/proof-review', base_url=host)
            self.assertEqual(result.status_code, 403)
            self.assertNotIn('Location', result.headers)
        for origin in (OLD, 'https://evil.invalid'):
            result = self.client.post('/api/login', base_url=NEW,
                                      headers={'Origin': origin}, json={})
            self.assertEqual(result.status_code, 403)
        self.assertEqual(self.provider.calls, [])

    def test_new_domain_auth_and_device_network_gates(self):
        self.assertEqual(self.client.get('/', base_url=NEW).status_code, 200)
        self.assertEqual(self.client.get('/api/session', base_url=NEW).status_code, 401)
        login = {'email': 'fixture@example.invalid', 'password': 'fixture'}
        result = self.client.post('/api/login', base_url=NEW,
                                  headers={'Origin': NEW}, json=login)
        self.assertEqual(result.status_code, 200)
        cookie = result.headers['Set-Cookie']
        self.assertIn('__Host-', cookie)
        self.assertIn('Secure', cookie)
        self.assertIn('HttpOnly', cookie)
        self.assertNotIn('Domain=', cookie)
        # A new hostname does not inherit another hostname's approved device.
        self.provider.role = 'office'
        result = self.client.post('/api/login', base_url=NEW,
                                  headers={'Origin': NEW}, json=login)
        self.assertEqual(result.json['error'], 'APPROVED_COMPUTER_REQUIRED')
        self.provider.network_allowed = False
        result = self.client.post('/api/login', base_url=NEW,
                                  headers={'Origin': NEW}, json=login)
        self.assertEqual(result.json['error'], 'OFFICE_NETWORK_REQUIRED')

    def test_switch_is_dormant_until_runtime_changes_and_health_remains(self):
        old_app = create_app(Provider(), OLD, '', True)
        client = old_app.test_client()
        self.assertEqual(client.get('/', base_url=OLD).status_code, 200)
        self.assertEqual(client.get('/', base_url=NEW).status_code, 403)
        for origin in (OLD, NEW):
            self.assertEqual(self.client.get('/healthz', base_url=origin).status_code, 200)

    def test_existing_signed_quote_and_proof_tokens_survive_domain_change(self):
        # Actual settings supply the same secret before and after a hostname change.
        from email_delivery import Settings
        from unittest.mock import patch
        with patch.dict('os.environ', {'CUSTOMU_EMAIL_SIGNING_SECRET': 'a' * 64}):
            config = Settings()
        ident = '00000000-0000-4000-8000-000000000002'
        for make_link in (quote_link, proof_link):
            old_link, new_link = make_link(config, OLD, ident), make_link(config, NEW, ident)
            self.assertTrue(new_link.startswith(NEW + '/'))
            self.assertEqual(old_link.split('#')[1], new_link.split('#')[1])


if __name__ == '__main__':
    unittest.main()
