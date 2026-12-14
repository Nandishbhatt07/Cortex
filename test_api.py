import unittest

from fastapi.testclient import TestClient

from api import create_app


class NotesApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(create_app(), base_url="http://localhost")
        self.addCleanup(self.client.close)

    def test_note_lifecycle(self):
        data = {"title": "  Graphs ", "body": "  A → B\n"}
        created = self.client.post("/api/notes", json=data)
        self.assertEqual(created.status_code, 201)
        path = created.headers["location"]
        self.assertEqual(path, f"/api/notes/{created.json()['id']}")
        self.assertEqual(created.json()["title"], "Graphs")
        self.assertEqual(created.json()["body"], data["body"])
        self.assertEqual(self.client.get(path).json(), created.json())
        edited = self.client.put(path, json={"title": "Trees", "body": ""})
        self.assertEqual(edited.status_code, 200)
        self.assertEqual(edited.json(), {**created.json(), "title": "Trees", "body": ""})
        self.assertEqual(self.client.get("/api/notes").json(), [edited.json()])
        deleted = self.client.delete(path)
        self.assertEqual(deleted.status_code, 204)
        self.assertEqual(deleted.content, b"")
        self.assertEqual(self.client.get("/api/notes").json(), [])
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.put(path, json=data).status_code, 404)
        self.assertEqual(self.client.delete(path).status_code, 404)

    def test_invalid_writes_leave_original_intact(self):
        original = self.client.post("/api/notes", json={"title": "Keep", "body": ""})
        for invalid in [
            {"title": " \n", "body": "x"},
            {"title": "A"},
            {"title": 4, "body": "x"},
            {"title": "A", "body": None},
            {"title": "A", "body": "", "id": 2},
            {"title": "x" * 201, "body": ""},
            {"title": "A", "body": "x" * 100_001},
        ]:
            with self.subTest(fields=list(invalid)):
                self.assertEqual(self.client.post("/api/notes", json=invalid).status_code, 422)
                put = self.client.put(original.headers["location"], json=invalid)
                self.assertEqual(put.status_code, 422)
                self.assertEqual(self.client.get("/api/notes").json(), [original.json()])

    def test_fresh_app_has_empty_store(self):
        self.assertEqual(self.client.get("/api/notes").json(), [])
        self.assertEqual(self.client.get("/api/notes/abc").status_code, 422)

    def test_unexpected_host_is_rejected(self):
        result = self.client.get("/api/notes", headers={"Host": "foreign.invalid"})
        self.assertEqual(result.status_code, 400)

    def test_editor_and_its_assets_are_served(self):
        page = self.client.get("/")
        self.assertEqual(page.status_code, 200)
        for asset in ("/static/editor.js", "/static/style.css"):
            self.assertIn(asset, page.text)
            self.assertEqual(self.client.get(asset).status_code, 200)
