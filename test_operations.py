import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import operations
import psycopg
from fastapi.testclient import TestClient

from api import create_app
from benchmark_search import temporary_database


class OperationsTests(unittest.TestCase):
    def setUp(self):
        self.url = self.enterContext(temporary_database())
        self.app = create_app(self.url)
        self.client = self.enterContext(TestClient(self.app, base_url="http://localhost"))

    def test_probe_separation_and_dependency_failure(self):
        self.assertEqual(self.client.get("/health/ready").json()["status"], "ready")
        with patch("operations.connect", side_effect=psycopg.OperationalError("private DSN")) as db:
            self.assertEqual(self.client.get("/health/live").status_code, 200)
            db.assert_not_called()
            response = self.client.get("/health/ready")
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json(), {"status": "unavailable"})
            self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(self.client.get("/health/ready").status_code, 200)
        self.app.state.workers = [Mock(is_alive=Mock(return_value=False))]
        self.assertEqual(self.client.get("/health/ready").status_code, 503)

    def test_stalled_worker_fails_readiness_until_it_progresses(self):
        first, second = operations.WorkerProgress(), operations.WorkerProgress()
        self.app.state.worker_progress = [first, second]
        first.beat()
        self.assertEqual(self.client.get("/health/ready").status_code, 503)
        second.beat()
        self.assertEqual(self.client.get("/health/ready").status_code, 200)
        first.last_success -= operations.WORKER_DEADLINE
        self.assertEqual(self.client.get("/health/ready").status_code, 503)
        self.assertEqual(self.client.get("/health/live").status_code, 200)
        first.beat()
        self.assertEqual(self.client.get("/health/ready").status_code, 200)

    def test_telemetry_uses_templates_and_omits_secrets(self):
        with self.assertLogs("uvicorn.error.cortex", "INFO") as logs:
            self.client.post("/api/workspaces/84913/ask?secret=hidden",
                             headers={"X-Filename": "private"}, json={"question": "sensitive"})
            self.client.get("/secret/unknown")
        first, second = [json.loads(record.getMessage()) for record in logs.records]
        self.assertEqual(first["route"], "/api/workspaces/{workspace_id}/ask")
        self.assertEqual(first["status"], 401)
        self.assertEqual(second["route"], "unmatched")
        self.assertGreaterEqual(first["elapsed_ms"], 0)
        for word in ("84913", "hidden", "private", "sensitive", "secret"):
            self.assertNotIn(word, str(logs.output))

    def test_release_rejects_missing_export_before_migrations(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict("os.environ", {"CORTEX_RELEASE":"1"}):
            with patch("api.EXPORT", Path(tmp)), patch("api.migrate") as migrate:
                with self.assertRaisesRegex(RuntimeError, "Missing frontend export"):
                    with TestClient(create_app(self.url)):
                        pass
                migrate.assert_not_called()
