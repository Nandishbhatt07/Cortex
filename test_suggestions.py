import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import embeddings
from test_retrieval import MODEL_READY, RetrievalCase


class SuggestionTests(RetrievalCase):
    def indexed(self, title, vectors):
        path = self.add({"title": title, "body": "First passage. Second passage."})
        job = self.db.execute("SELECT * FROM embedding_queue WHERE note_id=%s",
                              (path.split("/")[-1],)).fetchone()
        parts = [("First passage." if i == 0 else "Second passage.", [float(x), float(y)] + [0.0] * 382)
                 for i, (x, y) in enumerate(vectors)]
        self.assertTrue(embeddings.publish(self.db, job, parts))
        return path

    def ids(self, path, client=None):
        result = (client or self.client).get(path + "/suggestions")
        result.raise_for_status()
        return [str(row["id"]) for row in result.json()["items"]]

    def test_rank_whole_source_and_keep_one_passage_per_item(self):
        path = self.indexed("Focus", [(1, 0), (0, 1)])
        self.indexed("Unrelated", [(-1, 0)])
        others = [self.indexed(str(i), [(1, 0)]) for i in range(3)]
        best = self.indexed("Best", [(0, 1), (0.8, 0.6)])
        expected = [p.split("/")[-1] for p in [best, *others[:2]]]
        self.assertEqual(self.ids(path), expected)
        result = self.client.get(path + "/suggestions").json()
        self.assertEqual(result["items"][0]["excerpt"], "Second passage.")
        with patch("links.has_pgvector", return_value=False):
            self.assertEqual(self.ids(path), expected)
        self.assertEqual(self.client.get(self.base + "/links").json(), [])

    def test_links_both_ways_edits_and_deletion(self):
        path = self.indexed("Focus", [(1, 0)])
        other = self.indexed("Related", [(1, 0)])
        forward = path + "/links/" + other.split("/")[-1]
        reverse = other + "/links/" + path.split("/")[-1]
        for edge in (forward, reverse):
            self.assertEqual(len(self.ids(path)), 1)
            for _ in range(2):
                self.client.put(edge).raise_for_status()
            self.assertEqual(self.ids(path), [])
            self.assertEqual(len(self.client.get(self.base + "/links").json()), 1)
            self.client.delete(edge).raise_for_status()
        self.client.put(other, json={"title":"Edited", "body":"Changed"}).raise_for_status()
        self.assertEqual(self.ids(path), [])
        self.assertTrue(self.client.get(other + "/suggestions").json()["indexing"])
        self.client.delete(other).raise_for_status()
        self.assertEqual(self.client.get(other + "/suggestions").status_code, 404)

    def test_workspace_isolation_and_viewer_access(self):
        path = self.indexed("Focus", [(1, 0)])
        other = self.indexed("Related", [(1, 0)])
        viewer = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        own = self.register(viewer, "reader")
        private = viewer.post(own + "/notes", json={"title":"Private", "body":"Secret"}).json()
        job = self.db.execute("SELECT * FROM embedding_queue WHERE note_id=%s", (private["id"],)).fetchone()
        self.assertTrue(embeddings.publish(self.db, job, [("Secret", [1.0] + [0.0] * 383)]))
        self.assertEqual(viewer.get(path + "/suggestions").status_code, 404)
        invite = self.client.post(self.base + "/members", json={"username":"reader", "role":"viewer"}).json()["id"]
        viewer.post(f"/api/invitations/{invite}/accept").raise_for_status()
        self.assertEqual(self.ids(path, viewer), [other.split("/")[-1]])
        self.assertEqual(viewer.put(path + "/links/" + other.split("/")[-1]).status_code, 403)
        self.client.delete(self.base + f"/members/{invite}").raise_for_status()
        self.assertEqual(viewer.get(path + "/suggestions").status_code, 404)

    @unittest.skipUnless(MODEL_READY, "Install MiniLM with python model_files.py")
    def test_paraphrase_beats_shared_tag(self):
        focus = self.add({"title":"Finding the exit", "body":"Find a path out of a maze.", "tags":["class"]})
        match = self.add({"title":"Maze solving", "body":"How to get through a labyrinth."})
        self.add({"title":"Bread recipe", "body":"Knead the dough and bake in the oven.", "tags":["class"]})
        self.index()
        self.assertEqual(self.ids(focus), [match.split("/")[-1]])
