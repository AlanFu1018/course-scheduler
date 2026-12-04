"""HTTP contracts for the local syllabus entry point."""
import copy
import http.client
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import storage
from web import Handler


class LocalWebTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enter_temp()
        self.addCleanup(patch.stopall)
        patch.object(storage, "DB_PATH", Path(tmp) / "web.sqlite").start()
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01})
        thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(self.server.shutdown)

    def enter_temp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        return directory.name

    def request(self, path, status, body=None, headers=None):
        conn = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        try:
            conn.request("GET" if body is None else "PUT", path,
                         body=json.dumps(body) if body is not None else None,
                         headers={"Content-Type": "application/json", **(headers or {})})
            res = conn.getresponse()
            content = res.read()
            self.assertEqual(res.status, status, content[:250])
            if res.getheader("Content-Type", "").startswith("application/json"):
                self.assertEqual(res.getheader("Cache-Control"), "no-store")
                return json.loads(content)
            if status == 302:
                self.assertEqual(res.getheader("Location"), "/planner/")
            else:
                self.assertEqual(res.getheader("Cache-Control"), "no-cache")
            return content
        finally:
            conn.close()

    def test_local_json_and_planner_entry(self):
        path = "/api/v1/planner-user-state"
        payload = {"user_id": "entry", "settings": {}}
        for headers in ({"Host": "foreign.invalid"}, {"Origin": "http://localhost:1"}, {"Content-Type": "text/plain"}):
            with self.subTest(headers=headers):
                self.assertIn("error", self.request(path, 403, payload, headers))
                self.assertFalse(self.request("/api/v1/user-state?user_id=entry", 200)["exists"])
        origin = "http://127.0.0.1:" + str(self.server.server_port)
        state = self.request(path, 200, payload, {"Origin": origin})["state"]
        self.assertEqual(self.request("/api/v1/user-state?user_id=entry", 200)["state"], state)
        self.request("/planner", 302)
        self.assertIn(b"planner-api.js", self.request("/planner/", 200))
        self.assertIn(b"analyzePlan", self.request("/planner/planner-api.js", 200))
        self.assertIn(b"function timetablePage(", self.request("/planner/setup/timetable.js", 200))
        self.assertIn("error", self.request("/planner/missing.js", 404))

    def test_default_parameters_and_failed_rule_put_are_persistent(self):
        path = "/api/v1/planner-user-state"
        self.request(path, 400, {"user_id":"empty", "settings":{"weekly_slots":[]}})
        state = self.request(path, 200, {"user_id":"entry", "settings":{}})["state"]
        rule = state["user"]["availability"][0]
        self.assertEqual([rule[k] for k in ("session_minutes","daily_max_minutes","exam_buffer_days","break_minutes")],
                         [50,180,3,10])
        for changes in ({"valid_from":"2026-09-08","valid_to":"2026-09-07"},
                        {"weekly_slots":[{"weekday":1,"start_time":"24:00","end_time":"24:00"}]}):
            bad = copy.deepcopy(state)
            bad["user"]["availability"].append({**rule,"valid_from":"2026-09-07","valid_to":"2026-09-08",**changes})
            self.assertIn("error", self.request("/api/v1/user-state", 400, {"user_id":"entry","state":bad}))
            self.assertEqual(self.request("/api/v1/user-state?user_id=entry",200)["state"], state)

