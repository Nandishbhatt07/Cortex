import secrets
from unittest.mock import patch

from fastapi.testclient import TestClient

from test_retrieval import RetrievalCase


class ConversationTests(RetrievalCase):
    def setUp(self):
        super().setUp()
        self.route = self.base + "/chats"
        self.model = self.enterContext(patch("reason_model.generate"))
        self.model.return_value = {"answer": "Oregano", "sources": []}

    def say(self, text, last=None, mode="general"):
        body = {"question": text, "mode": mode}
        if last:
            body.update(thread=last["thread"], after=last["turn"]["id"])
        return self.client.post(self.route, json=body)

    def test_general_history_scoped_and_deletable(self):
        self.add({"title": "Never sent", "body": "Secret."})
        first = self.say("What herb?").json()
        self.assertEqual(self.model.call_args.args[1], [])
        self.assertTrue(self.model.call_args.kwargs["general"])
        path = self.route + "/" + str(first["thread"])
        second = self.say("What about it?", first).json()
        self.assertEqual(self.model.call_args.kwargs["history"][0]["assistant"], "Oregano")
        self.assertEqual(len(self.client.get(path).json()), 2)
        self.assertEqual(self.say("Stale", first).status_code, 409)
        self.assertEqual(self.say("Switch", second, "notes").status_code, 409)
        other = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        self.register(other, "friend")
        invite = self.client.post(self.base+"/members", json={"username":"friend","role":"viewer"}).json()
        other.post("/api/invitations/"+str(invite["id"])+"/accept").raise_for_status()
        self.assertEqual(other.get(self.route).json(), [])
        self.assertEqual(other.get(path).status_code, 404)
        self.assertEqual(other.delete(path).status_code, 404)
        self.client.delete(path).raise_for_status()
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.get(self.route).json(), [])

    def test_personal_sources_and_stale_answers(self):
        self.enterContext(patch("embeddings.encoder")).return_value.query.return_value = [1.]+[0.]*383
        item=self.add({"title":"Herbs","body":"Oregano"})
        self.model.return_value["sources"]=[1]
        first=self.say("What is planted?",mode="notes").json()
        self.assertEqual(first["turn"]["sources"][0]["quote"], "Oregano")
        path = self.route + "/" + str(first["thread"])
        self.client.put(item,json={"title":"Herbs","body":"Basil"}).raise_for_status()
        old=self.client.get(path).json()[0]
        self.assertEqual((old["answer"], old["sources"]), (None, []))
        self.model.return_value["answer"]="Basil"
        self.say("What about now?",first,"notes").raise_for_status()
        self.assertNotIn("Oregano",str(self.model.call_args))
        self.client.delete(item).raise_for_status()
        self.assertIsNone(self.client.get(path).json()[-1]["answer"])

    def test_history_recalls_older_topic_within_budget(self):
        turn = None
        for prompt in ("My goal", "Juniper research", "Other", "Flowers", "Tea", "Yesterday", "Today"):
            turn = self.say(prompt, turn).json()
        self.say("Remind me about Juniper again?", turn).raise_for_status()
        questions = [r["user"] for r in self.model.call_args.kwargs["history"]]
        self.assertEqual(questions, ["My goal", "Juniper research", "Yesterday", "Today"])

    def test_invalidated_session_during_answer(self):
        def expire(*args,**kwargs):
            self.db.execute("DELETE FROM sessions")
            return {"answer":"private", "sources":[]}
        self.model.side_effect=expire
        self.assertEqual(self.say("test").status_code,401)
        self.assertFalse(self.db.execute("SELECT id FROM conversations").fetchall())

    def test_recovery_rotation_replay_and_revocation(self):
        pw=secrets.token_hex(16)
        creds={"username":"another", "password":pw}
        self.client.post("/api/auth/register",json=creds).raise_for_status()
        issue="/api/auth/recovery-code"
        self.assertEqual(self.client.post(issue,json={"password":"incorrect-pass"}).status_code,403)
        old,code=[self.client.post(issue,json={"password":pw}).json()["code"] for _ in range(2)]
        self.assertNotIn(code, str(self.db.execute("SELECT * FROM accounts").fetchall()))
        new={"username":"another","password":secrets.token_hex(16)}
        reset="/api/auth/recover"
        self.assertEqual(self.client.post(reset,json={**new,"code":old}).status_code,400)
        self.assertEqual(self.client.post(reset,json={**new,"code":code}).status_code,204)
        self.assertEqual(self.client.get("/api/auth/me").status_code,401)
        self.assertEqual(self.client.post(reset,json={**new,"code":code}).status_code,400)
        self.assertEqual(self.client.post("/api/auth/login",json=creds).status_code,401)
        self.client.post("/api/auth/login",json=new).raise_for_status()
