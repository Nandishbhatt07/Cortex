import secrets
import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from fastapi.testclient import TestClient

from test_retrieval import MODEL_READY, RetrievalCase
from test_answers import READY


class MemoryTests(RetrievalCase):
    def quick(self, text, **extra):
        return self.client.post(self.base + "/quick", json={
            "request_id": str(uuid4()), "text": text, **extra,
        })

    def test_capture_retries_are_atomic_and_never_resurrect_deleted_notes(self):
        source = int(self.add({"title": "Source", "body": "One"}).split("/")[-1])
        payload = {"request_id": str(uuid4()), "text": "Bike ride\nTry a trail. #Bike #bike",
                   "review_on": "2027-01-03", "sources": [source, source]}
        with ThreadPoolExecutor(2) as pool:
            first, retry = pool.map(lambda _: self.client.post(self.base + "/quick", json=payload),
                                    range(2))
        first.raise_for_status()
        self.assertEqual(first.json(), retry.json())
        item = first.json()
        self.assertEqual(item["title"], "Bike ride")
        self.assertEqual(item["tags"], ["bike"])
        self.assertEqual(item["review_on"], "2027-01-03")
        self.assertEqual(len(self.client.get(self.notes).json()), 2)
        self.assertEqual(len(self.client.get(self.base + "/links").json()), 1)
        self.assertEqual(self.client.post(self.base + "/quick", json={**payload, "text":"different"}).status_code, 409)
        self.client.delete(self.notes + "/" + str(item["id"])).raise_for_status()
        self.assertEqual(self.client.post(self.base + "/quick", json=payload).status_code, 409)
        self.assertEqual(self.db.execute("SELECT count(*) AS n FROM reviews").fetchone()["n"], 0)

    def test_dates_are_private_and_workspace_checks_apply_to_sources(self):
        item = self.quick("Study #math", review_on="2027-03-04").json()
        path = self.notes + "/" + str(item["id"]) + "/review"
        reader = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        own = self.register(reader, "viewer")
        invite = self.client.post(self.base + "/members", json={"username":"viewer","role":"viewer"}).json()["id"]
        reader.post(f"/api/invitations/{invite}/accept").raise_for_status()
        self.assertIsNone(reader.get(self.notes).json()[0].get("review_on"))
        reader.put(path, json={"review_on":"2028-02-29"}).raise_for_status()
        self.assertEqual(reader.get(self.notes).json()[0]["review_on"], "2028-02-29")
        self.assertEqual(self.client.get(self.notes).json()[0]["review_on"], "2027-03-04")
        reader.put(path, json={"review_on": None}).raise_for_status()
        self.assertIsNone(reader.get(self.notes).json()[0].get("review_on"))
        data = {"request_id":str(uuid4()), "text":"summary","sources":[item["id"]]}
        self.assertEqual(reader.post(self.base + "/quick", json=data).status_code, 403)
        self.assertEqual(reader.post(own + "/quick", json=data).status_code, 404)
        self.assertEqual(reader.get(own + "/notes").json(), [])
        self.client.delete(self.base + f"/members/{invite}").raise_for_status()
        self.assertEqual(reader.put(path, json={"review_on":None}).status_code, 404)
        self.assertEqual(self.quick(" ").status_code, 422)

    def test_pins_are_private_idempotent_and_leave_note_versions_unchanged(self):
        item = self.quick("Keep near the top").json()
        path = self.notes + "/" + str(item["id"])
        reader = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        own = self.register(reader, "pin_reader")
        invite = self.client.post(self.base + "/members", json={"username":"pin_reader","role":"viewer"}).json()["id"]
        reader.post(f"/api/invitations/{invite}/accept").raise_for_status()
        for value in (True, True, False, False, True):
            reader.put(path+"/pin", json={"pinned":value}).raise_for_status()
            self.assertEqual(reader.get(self.notes).json()[0].get("pinned",False), value)
        self.assertNotIn("pinned", self.client.get(self.notes).json()[0])
        self.assertEqual(self.client.get(path).json()["updated_at"], item["updated_at"])
        self.assertEqual(reader.put(path+"/pin", json={"pinned":"yes"}).status_code, 422)
        self.assertEqual(reader.put(own+"/notes/"+str(item["id"])+"/pin", json={"pinned":True}).status_code,404)
        self.client.delete(self.base+f"/members/{invite}").raise_for_status()
        self.assertEqual(reader.put(path+"/pin", json={"pinned":False}).status_code,404)
        self.client.delete(path).raise_for_status()
        self.assertEqual(self.db.execute("SELECT count(*) AS n FROM pins").fetchone()["n"],0)

    def test_old_revision_cannot_overwrite_or_delete_a_later_edit(self):
        note = self.quick("Original").json()
        path = self.notes + "/" + str(note["id"])
        headers = {"X-Cortex-Revision":note["updated_at"]}
        update = {"title":"New", "body":"New"}
        self.client.put(path, json=update, headers=headers).raise_for_status()
        self.assertEqual(self.client.put(path, json=update, headers=headers).status_code, 409)
        self.assertEqual(self.client.delete(path, headers=headers).status_code, 409)
        self.assertEqual(self.client.get(path).json()["body"], "New")

    def test_login_budget_is_shared_and_expires(self):
        data = {"username":"unknown", "password":secrets.token_hex(16)}
        for _ in range(8):
            self.assertEqual(self.client.post("/api/auth/login", json=data).status_code, 401)
        limited = self.client.post("/api/auth/login", json=data)
        self.assertEqual(limited.status_code, 429)
        self.assertEqual(limited.headers["Retry-After"], "60")
        self.db.execute("UPDATE login_windows SET started_at=now()-interval '2 minutes'")
        self.assertEqual(self.client.post("/api/auth/login", json=data).status_code, 401)

    @unittest.skipUnless(MODEL_READY, "Install local embeddings")
    def test_open_topic_gathers_exact_passages_and_becomes_connected_note(self):
        ideas = ["My focus improves if I silence phone notifications while studying.",
                 "For focused study, I leave my phone in the kitchen.",
                 "An apple pie needs cinnamon."]
        notes = [self.quick(text).json() for text in ideas]
        self.index()
        topic = "What helps me avoid distractions when I study?"
        result = self.client.post(self.base + "/ask", json={"question":topic,"mode":"gather"}).json()
        self.assertEqual(result["status"], "gathered", result)
        passages = result["sections"][0]["passages"]
        self.assertEqual({p["quote"] for p in passages}, set(ideas[:2]))
        ids = [p["note_id"] for p in passages]
        link = self.quick("Try a phone-free hour before lunch", sources=ids).json()
        self.assertEqual({e["target_id"] for e in self.client.get(self.base + "/links").json()
                          if e["source_id"] == link["id"]}, {n["id"] for n in notes[:2]})

    @unittest.skipUnless(MODEL_READY, "Install local embeddings")
    def test_long_reflection_finds_repeated_themes_across_sources(self):
        initial = self.quick("I enjoy a quiet morning walk before work. It helps me focus.").json()
        second = self.quick("A quiet morning walk gives me time to plan the day.").json()
        self.quick("The strawberry patch needs fresh soil.")
        self.index()
        question = "What makes my morning productive? When can I plan? What do I like about walking?"
        response = self.client.post(self.base + "/ask", json={"mode": "ask", "question": question})
        response.raise_for_status()
        brief = response.json()["sections"][0]
        self.assertIn("quiet morning walk", brief["recurring"])
        self.assertEqual({c["note_id"] for c in brief["passages"]}, {initial["id"], second["id"]})
        long = self.client.post(self.base + "/ask", json={"mode":"gather", "question":question * 6})
        long.raise_for_status()
        self.assertEqual(len(long.json()["sections"][0]["passages"]), 2)
        self.assertEqual(len(self.client.get(self.notes).json()), 3)

    @unittest.skipUnless(READY, "Install both local models")
    def test_follow_a_fix_back_to_the_incident_in_freeform_notes(self):
        incident = self.quick("The new library checkout service timed out when PostgreSQL "
                              "ran out of connections. #backend").json()
        fix = self.quick("In today's load test we fixed the library checkout timeout by "
                         "limiting the database connection pool. #performance").json()
        self.quick("I planted rosemary and watered the window boxes. #garden")
        self.index()
        result = self.client.post(self.base + "/ask", json={
            "mode": "ask", "question": "Why did the checkout service time out?",
        }).json()
        self.assertIn("ran out of connections", result["answer"] or "", result)
        self.assertEqual(result["citation"]["note_id"], incident["id"])
        topic = self.client.post(self.base + "/ask", json={
            "mode": "gather", "question": "Which experiments changed what I think about slow checkout requests?",
        }).json()["sections"][0]
        self.assertEqual({item["note_id"] for item in topic["passages"]}, {incident["id"], fix["id"]})
        self.assertIn("library checkout", topic["recurring"])
