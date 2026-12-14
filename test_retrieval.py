import secrets
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import embeddings
from api import create_app
from benchmark_search import temporary_database
from database import connect
from model_files import ROOT, FILES

MODEL_READY = all((ROOT / name).exists() for name in FILES)
MAZE = {"title": "Solving a maze", "body": "Trace the path to the exit.", "tags": ["graphs"]}
QUERY = "How do I get through a labyrinth?"


class RetrievalCase(unittest.TestCase):
    def setUp(self):
        self.url = self.enterContext(temporary_database())
        self.app = create_app(self.url)
        self.client = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        self.base = self.register(self.client, "researcher")
        self.notes = self.base + "/notes"
        self.db = self.enterContext(connect(self.url))
        self.db.autocommit = True

    def register(self, client, name):
        client.post("/api/auth/register", json={"username": name, "password": secrets.token_hex(16)}).raise_for_status()
        return "/api/workspaces/" + str(client.get("/api/workspaces").json()[0]["id"])

    def add(self, data):
        response = self.client.post(self.notes, json=data)
        response.raise_for_status()
        return response.headers["location"]

    def find(self, query, mode="semantic", **args):
        response = self.client.post(self.base + "/search", json={"q": query, "mode": mode, **args})
        response.raise_for_status()
        return response.json()

    def index(self):
        while embeddings.process_batch(self.db):
            pass


class RetrievalTests(RetrievalCase):
    def test_missing_model_and_invalid_mode(self):
        self.add(MAZE)
        with patch("embeddings.encoder", side_effect=embeddings.ModelUnavailable):
            self.assertTrue(self.find("maze", "keyword")["hits"])
            for mode in ("semantic", "hybrid"):
                response = self.client.post(self.base + "/search", json={"q": QUERY, "mode": mode})
                self.assertEqual(response.status_code, 503)
        self.assertEqual(self.client.post(self.base + "/search", json={"q": QUERY, "mode": "bad"}).status_code, 422)

    def test_stale_job_and_deletion(self):
        item = self.add(MAZE)
        old = self.db.execute("SELECT * FROM embedding_queue").fetchone()
        self.client.put(item, json={"title": "New", "body": "Changed"}).raise_for_status()
        self.assertFalse(embeddings.publish(self.db, old, []))
        fresh = self.db.execute("SELECT * FROM embedding_queue").fetchone()
        self.assertNotEqual(fresh["ticket"], old["ticket"])
        self.client.delete(item).raise_for_status()
        self.assertFalse(embeddings.publish(self.db, fresh, []))
        self.assertIsNone(self.db.execute("SELECT * FROM embedding_queue").fetchone())

    @unittest.skipUnless(MODEL_READY, "Install the local model with python model_files.py")
    def test_paraphrase_filters_and_hybrid(self):
        self.add(MAZE)
        self.add({**MAZE, "source_url": "https://example.org/", "title": "Maze diagrams", "tags": ["lab"]})
        self.assertEqual(self.find(QUERY)["indexing"], 2)
        self.assertTrue(self.find("maze", "hybrid")["hits"])
        self.index()
        self.assertEqual(self.find(QUERY, "keyword")["hits"], [])
        for mode in ("semantic", "hybrid"):
            rows = self.find(QUERY, mode, kind="note", tag="graphs")
            self.assertEqual(rows["indexing"], 0)
            self.assertEqual([h["title"] for h in rows["hits"]], [MAZE["title"]])
            self.assertEqual(self.find(QUERY, mode, kind="bookmark", tag="graphs")["hits"], [])
            self.assertEqual(len(self.find(QUERY, mode, kind="bookmark", tag="lab")["hits"]), 1)
        combined = self.find("maze", "hybrid", limit=1)
        self.assertTrue(combined["has_more"])
        self.assertEqual(combined["hits"][0]["matched_by"], "both")
        second = self.find("maze", "hybrid", limit=1, offset=1)
        self.assertNotEqual(combined["hits"][0]["id"], second["hits"][0]["id"])
        self.assertFalse(second["has_more"])
        self.assertEqual(self.find("maze", "hybrid", sort="alpha")["hits"][0]["title"], "Maze diagrams")

    @unittest.skipUnless(MODEL_READY, "Install the local model with python model_files.py")
    def test_passages_edits_restore_and_deletion(self):
        last = "A spacecraft orbits the moon during a lunar eclipse. " * 15
        item = self.add({"title": "Field study", "body": "Seeds need water and sunlight. " * 90 + last})
        self.index()
        query = "spacecraft orbiting the moon"
        hits = self.find(query)["hits"]
        self.assertEqual(len(hits), 1)
        self.assertIn("spacecraft", hits[0]["excerpt"])
        self.client.put(item, json=MAZE).raise_for_status()
        self.assertEqual(self.find(query)["hits"], [])
        self.index()
        self.assertEqual(self.find(query)["hits"], [])
        prior = self.client.get(item + "/versions").json()[0]["id"]
        self.client.post(item + f"/versions/{prior}/restore").raise_for_status()
        self.index()
        self.assertTrue(self.find(query)["hits"])
        self.client.delete(item).raise_for_status()
        self.assertFalse(self.find(query, "hybrid")["hits"])
        self.assertIsNone(self.db.execute("SELECT * FROM passages").fetchone())

    @unittest.skipUnless(MODEL_READY, "Install the local model with python model_files.py")
    def test_private_shared_and_revoked(self):
        self.add(MAZE)
        self.index()
        viewer = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        own = self.register(viewer, "viewer")
        invite = self.client.post(self.base + "/members", json={"username":"viewer", "role":"viewer"}).json()["id"]
        for mode in ("semantic", "hybrid"):
            payload = {"q": "maze", "mode": mode}
            self.assertEqual(viewer.post(own + "/search", json=payload).json()["hits"], [])
            self.assertEqual(viewer.post(self.base + "/search", json=payload).status_code, 404)
        viewer.post(f"/api/invitations/{invite}/accept").raise_for_status()
        self.assertTrue(viewer.post(self.base + "/search", json=payload).json()["hits"])
        self.client.delete(self.base + f"/members/{invite}").raise_for_status()
        with patch("embeddings.encoder", side_effect=AssertionError("inference before access check")):
            for mode in ("semantic", "hybrid"):
                response = viewer.post(self.base + "/search", json={"q": QUERY, "mode": mode})
                self.assertEqual(response.status_code, 404)

    def test_hybrid_fuses_both_rankings_and_keeps_single_source_hits(self):
        # The second-place item on both lists should outrank either single-list leader.
        for title in ("Raven", "Raven", "Black bird"):
            self.add({"title": title, "body": ""})
        jobs = self.db.execute("SELECT * FROM embedding_queue ORDER BY note_id").fetchall()
        query = [1.0, 0.0] + [0.0] * 382
        vectors = [[0.8, 0.6] + [0.0] * 382, [0.0, 1.0] + [0.0] * 382, query]
        for job, vector in zip(jobs, vectors, strict=True):
            self.assertTrue(embeddings.publish(self.db, job, [("", vector)]))
            self.assertFalse(embeddings.publish(self.db, job, [("", query)]))
        with patch("embeddings.encoder") as model:
            model.return_value.query.return_value = query
            ranked = self.find("raven", "hybrid")["hits"]
            with patch("search.has_pgvector", return_value=False):
                portable = self.find("raven", "hybrid")["hits"]
        self.assertEqual(ranked, portable)
        self.assertEqual(len(ranked), 3)
        self.assertEqual(ranked[0]["id"], jobs[0]["note_id"])
        self.assertEqual([h["matched_by"] for h in ranked], ["both", "semantic", "keyword"])
        self.assertAlmostEqual(ranked[0]["score"], 2 / 62)
        self.assertAlmostEqual(ranked[1]["score"], 1 / 61)
