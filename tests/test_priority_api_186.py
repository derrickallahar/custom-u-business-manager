"""Queue gateway regression checks using Flask and a simulated RPC."""
import json
from pathlib import Path
import sys
import unittest

from flask import Flask

ROOT = Path(__file__).resolve().parents[1] / "production_history"
sys.path.insert(0, str(ROOT))
from priority_api import install


class Denied(Exception):
    def __init__(self, code, status=503):
        self.code, self.status = code, status


class QueueGateway(unittest.TestCase):
    def setUp(self):
        self.user = {"role": "office", "user_id": "fixture",
                     "permissions": {"jobs.view": True, "jobs.progress": True}}
        self.after = None
        self.result = {"data": []}
        self.calls = []
        self.client = self.gateway()

    def gateway(self, enabled=True):
        app = Flask(__name__)
        app.testing = True

        @app.errorhandler(Denied)
        def denied(exc):
            return {"error": exc.code}, exc.status

        def session():
            if not self.user:
                raise Denied("LOGIN_REQUIRED", 401)
            return {"token": "fixture-session"}, self.user

        install(app, self, session, enabled, ROOT, Denied)
        return app.test_client()

    def access(self, token):
        self.assertEqual(token, "fixture-session")
        return self.user if self.after is None else self.after

    def call(self, endpoint, token, data, limit):
        self.assertEqual(endpoint, "/rest/v1/rpc/custom_u_queue_184")
        self.assertEqual(token, "fixture-session")
        self.calls.append(data)
        return json.dumps(self.result).encode()

    def post(self, op, is_test=True, **params):
        return self.client.post("/api/priority", json=dict(op=op, is_test=is_test, **params))

    def test_public_shell_has_no_records(self):
        self.user = None
        for extension, mime in (("", "text/html"), (".css", "text/css"), (".js", "text/javascript")):
            response = self.client.get("/priority" + extension)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.mimetype, mime)
            self.assertEqual(response.data, (ROOT / "static" / ("priority" + (extension or ".html"))).read_bytes())
        self.assertEqual(self.client.get("/api/priority").status_code, 405)
        self.assertFalse(self.calls)

    def test_requires_explicit_lane_and_supported_operation(self):
        for payload in ([], "body", {}, {"op": "list"}, {"is_test": False}):
            self.assertEqual(self.client.post("/api/priority", json=payload).status_code, 400)
        for lane in (0, 1, None, "false", [], {}):
            self.assertEqual(self.post("list", lane).status_code, 400)
        for op in (None, {}, ["start"], "evidence", "delete", "release"):
            self.assertEqual(self.post(op).status_code, 400)
        self.assertFalse(self.calls)

    def test_authentication_and_permission_checks_precede_rpc(self):
        for op in ("plan", "rank"):
            self.assertEqual(self.post(op, role="admin").status_code, 403)
        self.assertEqual(self.gateway(False).post("/api/priority", json={"op":"list","is_test":False}).status_code, 409)
        for permissions in ({}, {"jobs.view": "true"}, {"jobs.progress": True}):
            self.user["permissions"] = permissions
            self.assertEqual(self.post("list").status_code, 403)
        self.user = None
        self.assertEqual(self.post("list").status_code, 401)
        self.assertFalse(self.calls)

    def test_lane_and_version_reach_provider(self):
        for lane in (True, False):
            for op in ("list", "history", "start", "hold", "resume", "proof", "handoff", "note", "sign", "reject"):
                response = self.post(op, lane, version=12)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.get_json(), self.result)
                self.assertEqual(self.calls[-1], {"p": {"is_test": lane, "op": op, "version": 12}})
        self.user.update(role="admin", permissions={})
        for op in ("plan", "rank"):
            self.assertEqual(self.post(op).status_code, 200)
            self.assertEqual(self.calls[-1]["p"]["op"], op)

    def test_access_changes_suppress_response(self):
        self.result = {"data": [{"number": "private-fixture"}]}
        for change in ({"role": "admin"}, {"user_id": "other"}, {"permissions": {}}):
            self.after = dict(self.user, **change)
            response = self.post("list")
            self.assertEqual(response.status_code, 403)
            self.assertNotIn(b"private-fixture", response.data)
        self.assertEqual(len(self.calls), 3)

    def test_rpc_failures_are_not_retried(self):
        errors = {"VERSION_CONFLICT": 409, "JOB_LOCKED": 409, "INVALID_TRANSITION": 409,
                  "ACCESS_DENIED": 403, "NOT_FOUND": 404, "INVALID_REQUEST": 400}
        for code, status in errors.items():
            self.result = {"error": code}
            response = self.post("start")
            self.assertEqual(response.status_code, status)
            self.assertEqual(response.get_json(), self.result)
        self.result = []
        self.assertEqual(self.post("start").status_code, 502)
        self.assertEqual(len(self.calls), len(errors) + 1)


if __name__ == "__main__":
    unittest.main()
