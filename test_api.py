import io
from reportlab.pdfgen.canvas import Canvas
import worker
import re
import secrets
import unittest

import psycopg
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo

from api import EXPORT, create_app
from database import database_url, connect

SPACES = "/api/workspaces"
AUTH = "/api/auth/"
NOTE = {"title": "  Trees  ", "body": "  λ → β\n\tनमस्ते\n"}


class LibraryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.schema = "test_" + secrets.token_hex(10)
        cls.url = make_conninfo(database_url(), options=f"-c search_path={cls.schema}")
        with psycopg.connect(database_url()) as db:
            db.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(cls.schema)))
        cls.addClassCleanup(cls.remove_schema)

    @classmethod
    def remove_schema(cls):
        with psycopg.connect(database_url()) as db:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(cls.schema)))

    def client(self):
        return self.enterContext(TestClient(create_app(self.url), base_url="http://localhost"))

    def register(self, client):
        data = {"username": "user_" + secrets.token_hex(6), "password": secrets.token_hex(12)}
        response = client.post(AUTH + "register", json=data)
        self.assertEqual(response.status_code, 201, response.text)
        space = client.get(SPACES).json()[0]["id"]
        return data, f"{SPACES}/{space}/notes"

    def setUp(self):
        self.a = self.client()
        self.creds, self.path = self.register(self.a)

    def create(self, data=NOTE):
        response = self.a.post(self.path, json=data)
        self.assertEqual(response.status_code, 201, response.text)
        return response.headers["location"]

    def test_lifecycle(self):
        item = self.create()
        saved = self.a.get(item).json()
        self.assertEqual(saved["title"], "Trees")
        self.assertEqual(saved["body"], NOTE["body"])
        updated = self.a.put(item, json={"title": "Graphs", "body": ""}).json()
        self.assertEqual(updated["id"], saved["id"])
        self.assertEqual(updated["title"], "Graphs")
        self.assertEqual(self.a.get(self.path).json(), [updated])
        self.assertEqual(self.a.delete(item).status_code, 204)
        self.assertEqual(self.a.get(self.path).json(), [])
        self.assertEqual(self.a.get(item).status_code, 404)
        self.assertEqual(self.a.put(item, json=NOTE).status_code, 404)
        self.assertEqual(self.a.delete(item).status_code, 404)
        self.assertNotEqual(item, self.create())

    def test_private_even_with_exact_ids(self):
        item = self.create()
        b = self.client()
        _, own = self.register(b)
        self.assertEqual(b.get(own).json(), [])
        self.assertEqual(len(b.get(SPACES).json()), 1)
        self.assertEqual(b.get(self.path).status_code, 404)
        self.assertEqual(b.post(self.path, json=NOTE).status_code, 404)
        for target in [item, own + "/" + item.split("/")[-1]]:
            self.assertEqual(b.get(target).status_code, 404)
            self.assertEqual(b.put(target, json=NOTE).status_code, 404)
            self.assertEqual(b.delete(target).status_code, 404)
        self.assertEqual(self.a.get(item).json()["body"], NOTE["body"])

    def test_reopen_and_login(self):
        item = self.create({**NOTE, "tags": ["Graphs"], "source_url": "https://example.org/"})
        self.a.post(AUTH + "logout")
        reopened = self.client()
        self.assertEqual(reopened.post(AUTH + "login", json=self.creds).status_code, 200)
        note = reopened.get(item).json()
        self.assertEqual(note["tags"], ["graphs"])
        self.assertEqual(note["source_url"], "https://example.org/")

    def test_logout_and_expiry(self):
        old_cookie = self.a.cookies.get("cortex_session")
        self.assertEqual(self.a.post(AUTH + "logout").status_code, 204)
        self.a.cookies.set("cortex_session", old_cookie, path="/api")
        self.assertEqual(self.a.get(SPACES).status_code, 401)
        self.a.cookies.clear()
        response = self.a.post(AUTH + "login", json=self.creds)
        self.assertIn("HttpOnly", response.headers["set-cookie"])
        self.assertIn("samesite=strict", response.headers["set-cookie"].lower())
        with connect(self.url) as db:
            db.execute("UPDATE sessions SET expires_at=now()")
        self.assertEqual(self.a.get(self.path).status_code, 401)

    def test_login_errors(self):
        b = self.client()
        self.assertEqual(b.get(SPACES).status_code, 401)
        self.assertEqual(b.post(self.path, json=NOTE).status_code, 401)
        self.assertEqual(b.post(AUTH + "register", json=self.creds).status_code, 409)
        bad = {**self.creds, "password": "bad-password-1234"}
        self.assertEqual(b.post(AUTH + "login", json=bad).status_code, 401)
        result = b.post(AUTH + "register", json={**bad, "password": "tooShort"})
        self.assertEqual(result.status_code, 422)
        self.assertNotIn("tooShort", result.text)

    def test_workspaces(self):
        self.create()
        result = self.a.post(SPACES, json={"name": "  Reading  "})
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.json()["name"], "Reading")
        self.assertEqual(self.a.post(SPACES, json={"name": "reading"}).status_code, 409)
        self.assertEqual(self.a.get(f"{SPACES}/{result.json()['id']}/notes").json(), [])

    def test_rejected_changes_preserve_state(self):
        item = self.create()
        before = self.a.get(item).json()
        for change in [{"title": " \t\n"}, {"body": None}, {"id": 1}, {"workspace_id": 2},
                       {"body": "a"*100001}, {"tags": [""]}, {"tags": ["x"*33]},
                       {"source_url": "javascript:alert(1)"}, {"title": "a"*201}]:
            invalid = {**NOTE, **change}
            self.assertEqual(self.a.post(self.path, json=invalid).status_code, 422)
            self.assertEqual(self.a.put(item, json=invalid).status_code, 422)
        self.assertEqual(self.a.get(self.path).json(), [before])

    def test_duplicate_titles(self):
        first = self.create()
        second = self.create({**NOTE, "body": "Another"})
        self.assertNotEqual(first, second)
        self.assertEqual(self.a.get(first).json()["body"], NOTE["body"])
        self.assertEqual(self.a.get(second).json()["body"], "Another")

    def test_browser_boundaries(self):
        self.assertEqual(self.a.get(SPACES, headers={"Host": "foreign.invalid"}).status_code, 400)
        self.assertEqual(self.a.post(self.path, json=NOTE,
                                     headers={"Origin": "http://localhost:9999"}).status_code, 403)
        self.assertEqual(self.a.get(SPACES).headers["Cache-Control"], "no-store")
        page = self.a.get("/")
        self.assertEqual(page.status_code, 200)
        policy = page.headers["content-security-policy"]
        self.assertNotIn("unsafe-inline", policy)
        if (EXPORT / "index.html").exists():
            self.assertIn("sha256-", policy)
            assets = set(re.findall(r'(?:src|href)="(/_next/[^"]+)"', page.text))
            self.assertTrue(any(path.endswith(".js") for path in assets))
            self.assertTrue(any(path.endswith(".css") for path in assets))
        else:
            assets = {"/static/editor.js", "/static/style.css"}
        for asset in assets:
            self.assertEqual(self.a.get(asset).status_code, 200, asset)

    def test_keep_library_preserves_items_and_rotates_the_demo_session(self):
        guest = self.client()
        guest.post(AUTH + "demo").raise_for_status()
        old_token = guest.cookies.get("cortex_session")
        old_account = guest.get(AUTH + "me").json()
        space = guest.get(SPACES).json()[0]["id"]
        base = f"{SPACES}/{space}"
        path = guest.post(base + "/notes", json=NOTE).headers["location"]
        before = guest.get(base + "/links").json()
        self.assertEqual(guest.post(AUTH + "keep", json=self.creds).status_code, 409)
        self.assertTrue(guest.get(AUTH + "me").json()["demo"])
        creds = {"username": "kept_" + secrets.token_hex(5), "password": secrets.token_hex(12)}
        kept = guest.post(AUTH + "keep", json=creds)
        self.assertEqual(kept.json(), {"id": old_account["id"], "username": creds["username"],
                                       "demo": False})
        self.assertNotEqual(guest.cookies.get("cortex_session"), old_token)
        old = self.client()
        old.cookies.set("cortex_session", old_token, path="/api")
        self.assertEqual(old.get(path).status_code, 401)
        self.assertEqual(guest.post(AUTH + "keep", json=self.creds).status_code, 409)
        guest.post(AUTH + "logout").raise_for_status()
        guest.post(AUTH + "login", json=creds).raise_for_status()
        self.assertEqual(guest.get(path).json()["body"], NOTE["body"])
        self.assertEqual(guest.get(base + "/links").json(), before)
        self.assertEqual(self.a.get(path).status_code, 404)

    def test_demo_is_separate(self):
        guest = self.client()
        self.assertEqual(guest.post(AUTH + "demo").status_code, 201)
        self.assertTrue(guest.get(AUTH + "me").json()["demo"])
        self.assertEqual(guest.get(self.path).status_code, 404)
        space = guest.get(SPACES).json()[0]["id"]
        library = guest.get(f"{SPACES}/{space}/notes").json()
        self.assertTrue(any(n["source_url"] and n["tags"] for n in library))

    @property
    def search_url(self):
        return self.path.removesuffix("/notes") + "/search"

    def find(self, q, **kwargs):
        result = self.a.post(self.search_url, json={"q": q, **kwargs})
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def test_search_weights_stemming_and_excerpt(self):
        self.create({"title": "Planets", "body": ""})
        self.create({"title": "Notes", "body": "", "tags": ["planet"]})
        self.create({"title": "Research", "body": "Intro. " * 50 + "A planet orbits a star. Observe the planet."})
        self.create({"title": "Link", "body": "", "source_url": "https://planet.example.org/"})
        hits = self.find("planet")["hits"]
        self.assertEqual([h["title"] for h in hits], ["Planets", "Notes", "Research", "Link"])
        self.assertIn("planet", hits[2]["excerpt"])
        self.assertNotIn("<b>", hits[2]["excerpt"])
        self.assertGreater(hits[0]["score"], hits[1]["score"])
        self.assertEqual(self.find("planet.example.org")["hits"][0]["title"], "Link")

    def test_search_operators_filters_and_paging(self):
        self.create({"title": "Graph algorithms", "body": "", "tags": ["research"]})
        self.create({"title": "Graph traversal algorithms", "body": "Trees", "tags": ["code"],
                     "source_url": "https://example.org/"})
        self.assertEqual(len(self.find('"graph algorithms"')["hits"]), 1)
        self.assertEqual(len(self.find("graph -tree")["hits"]), 1)
        self.assertEqual(len(self.find("tree OR research")["hits"]), 2)
        self.assertEqual(len(self.find("graph", kind="bookmark", tag="CODE")["hits"]), 1)
        self.assertEqual(self.find("graph", kind="note", tag="code")["hits"], [])
        first = self.find("graph", sort="alpha", limit=1)
        second = self.find("graph", sort="alpha", limit=1, offset=1)
        self.assertTrue(first["has_more"])
        self.assertFalse(second["has_more"])
        self.assertNotEqual(first["hits"][0]["id"], second["hits"][0]["id"])
        self.assertEqual(self.find("graph", sort="date")["hits"][0]["title"],
                         "Graph traversal algorithms")

    def test_search_reindexes_edits_and_deletes(self):
        path = self.create({"title": "Comets", "body": "meteor", "tags": ["orbital"]})
        self.assertTrue(self.find("meteor")["hits"])
        self.a.put(path, json={"title": "Stars", "body": "solar"})
        self.assertFalse(self.find("comets OR meteor OR orbital")["hits"])
        self.assertTrue(self.find("solar")["hits"])
        self.a.delete(path)
        self.assertFalse(self.find("solar")["hits"])

    def test_search_is_private(self):
        self.create({"title": "Confidential", "body": "private", "tags": ["secret"]})
        b = self.client()
        payload = {"q": "confidential"}
        self.assertEqual(b.post(self.search_url, json=payload).status_code, 401)
        _, other = self.register(b)
        self.assertEqual(b.post(self.search_url, json=payload).status_code, 404)
        self.assertEqual(b.post(other.removesuffix("/notes") + "/search", json=payload).json(),
                         {"hits": [], "has_more": False})
        empty = self.a.post(SPACES, json={"name": "Separate"}).json()["id"]
        self.assertEqual(self.a.post(f"{SPACES}/{empty}/search", json=payload).json()["hits"], [])

    def test_search_limits_and_empty_terms(self):
        self.create()
        for q in ("the and", "...", "-graph", "zzznomatch"):
            self.assertEqual(self.find(q)["hits"], [])
        for data in ({"q": "   "}, {"q": "q"*257}, {"q": "x\0y"}, {"limit": 0},
                     {"limit": 31}, {"offset": -1}, {"sort": "unknown"}, {"kind": "invalid"}):
            response = self.a.post(self.search_url, json={"q": "tree", **data})
            self.assertEqual(response.status_code, 422)

    @property
    def imports(self):
        return self.path.removesuffix("/notes") + "/documents"

    def upload(self, content, name="example.txt", replace=None):
        path = self.imports + (f"?replace={replace}" if replace else "")
        return self.a.post(path, content=content, headers={"X-Filename": name})

    def finish(self, response):
        self.assertEqual(response.status_code, 202, response.text)
        with connect(self.url) as db:
            self.assertTrue(worker.process_one(db))
        return self.a.get(self.imports + "/" + str(response.json()["id"])).json()

    def test_document_versions_restore_source_and_search(self):
        file = io.BytesIO()
        pdf = Canvas(file)
        pdf.drawString(60, 700, "Orchard experiments")
        pdf.showPage()
        pdf.drawString(60, 700, "Citrus fruit")
        pdf.save()
        original = file.getvalue()
        job = self.finish(self.upload(original, "Field%20notes.pdf"))
        self.assertEqual(job["state"], "ready", job)
        path = self.path + "/" + str(job["note_id"])
        self.assertEqual(self.a.get(path).json()["filename"], "Field notes.pdf")
        self.assertEqual(self.a.get(path + "/file").content, original)
        self.assertEqual(len(self.find("citrus", kind="document")["hits"]), 1)
        self.assertFalse(self.find("orchard", kind="note")["hits"])
        self.assertEqual(self.upload(original,"same.pdf").json()["id"], job["id"])
        newer = self.finish(self.upload(b"# Volcanoes", "revised.md", job["note_id"]))
        self.assertEqual(newer["note_id"], job["note_id"])
        self.assertEqual(self.a.get(path + "/file").content,b"# Volcanoes")
        self.assertFalse(self.find("citrus")["hits"])
        self.assertTrue(self.find("volcanoes")["hits"])
        history = path + "/versions"
        old = self.a.get(history).json()[0]["id"]
        self.assertEqual(self.a.get(path + f"/file?version={old}").content, original)
        restore = self.a.post(history + f"/{old}/restore")
        self.assertEqual(restore.status_code, 200, restore.text)
        self.assertIn("Citrus",restore.json()["body"])
        self.assertEqual(self.a.get(path + "/file").content,original)
        self.assertTrue(self.find("citrus")["hits"])
        self.assertFalse(self.find("volcanoes")["hits"])
        self.assertEqual(len(self.a.get(history).json()),2)
        self.assertEqual(self.a.delete(path).status_code,204)
        self.assertEqual(self.a.get(history).status_code,404)
        self.assertEqual(self.a.get(path+"/file").status_code,404)
        self.assertEqual(self.a.get(self.imports).json(),[])

    def test_document_interruption_reclaim_and_duplicate(self):
        first = self.upload(b"Draft content")
        self.assertEqual(first.status_code,202,first.text)
        with connect(self.url) as db:
            stale = worker.claim(db)
            self.assertIsNone(worker.claim(db))
            self.assertEqual(self.upload(b"Draft content").json()["id"],stale["id"])
            db.execute("UPDATE document_jobs SET lease_until=now() WHERE id=%s",(stale["id"],))
            db.commit()
            live = worker.claim(db)
            self.assertEqual(live["attempts"],2)
            worker.publish(db,stale,"Incorrect stale result")
            self.assertEqual(self.a.get(self.path).json(),[])
            worker.publish(db,live,"Draft content")
            worker.publish(db,live,"Repeated publication")
        self.assertEqual([n["body"] for n in self.a.get(self.path).json()],["Draft content"])

    def test_bad_uploads_and_conflicting_replacement(self):
        for content, name, status in [(b"", "a.txt",422),(b"abc","../a.txt",422),
                                      (b"test","a.exe",415),(b"x"*5242881,"large.md",413)]:
            self.assertEqual(self.upload(content,name).status_code,status)
        for content,name in [(b"bad","bad.pdf"),(b"\xff","bad.txt"),(b"x"*100001,"big.md")]:
            job=self.finish(self.upload(content,name))
            self.assertEqual(job["state"],"failed")
            self.assertTrue(job["error"])
        self.assertEqual(self.a.get(self.path).json(),[])
        good=self.finish(self.upload(b"initial"))
        path=self.path+"/"+str(good["note_id"])
        replacement=self.upload(b"pending","new.txt",good["note_id"])
        self.a.put(path,json={"title":"Kept","body":"important"})
        self.assertEqual(self.finish(replacement)["state"],"failed")
        self.assertEqual(self.a.get(path).json()["body"],"important")
        self.assertEqual(self.a.get(path+"/file").content,b"initial")

    def test_document_privacy(self):
        job=self.finish(self.upload(b"Secret source"))
        path=self.path+"/"+str(job["note_id"])
        self.a.put(path,json={"title":"Private","body":"Updated"})
        history=path+"/versions"
        old=history+"/"+str(self.a.get(history).json()[0]["id"])
        other=self.client()
        _,own=self.register(other)
        for endpoint in [self.imports,self.imports+"/"+str(job["id"]),path+"/file",history,old]:
            self.assertEqual(other.get(endpoint).status_code,404)
            self.assertEqual(other.get(endpoint.replace(self.path,own)).status_code,404)
        self.assertEqual(other.post(old+"/restore").status_code,404)
        self.assertEqual(other.post(old.replace(self.path,own)+"/restore").status_code,404)
        self.assertEqual(other.post(self.imports,content=b"test",headers={"X-Filename":"a.txt"}).status_code,404)

    def test_bookmark_history(self):
        path=self.create({**NOTE,"source_url":"https://example.org/","tags":["reading"]})
        self.a.put(path,json={"title":"Changed","body":"New"})
        history=path+"/versions"
        prior=history+"/"+str(self.a.get(history).json()[0]["id"])
        self.assertEqual(self.a.get(prior).json()["tags"],["reading"])
        restored=self.a.post(prior+"/restore").json()
        self.assertEqual(restored["source_url"],"https://example.org/")
        self.assertEqual(restored["body"],NOTE["body"])

    def test_directed_links_and_deleted_endpoints(self):
        a, b = self.create(), self.create()
        src, dst = (int(url.split("/")[-1]) for url in (a, b))
        graph = self.path.removesuffix("/notes") + "/links"
        forward, reverse = a + f"/links/{dst}", b + f"/links/{src}"
        self.assertEqual(self.a.put(a + f"/links/{src}").status_code, 422)
        for _ in range(2):
            self.assertEqual(self.a.put(forward).status_code, 204)
        self.a.put(b, json={**NOTE, "title": "Renamed"})
        self.assertEqual(self.a.get(graph).json(), [{"source_id": src, "target_id": dst}])
        self.assertEqual(self.a.put(reverse).status_code, 204)
        for _ in range(2):
            self.assertEqual(self.a.delete(forward).status_code, 204)
        self.assertEqual(self.a.get(graph).json(), [{"source_id": dst, "target_id": src}])
        self.a.put(forward)
        self.a.delete(b)
        self.assertEqual(self.a.get(graph).json(), [])
        self.assertEqual(self.a.put(forward).status_code, 404)

    def test_private_graph_and_captures(self):
        source, target = self.create(), self.create()
        graph = self.path.removesuffix("/notes") + "/links"
        target_id = target.split("/")[-1]
        edge = source + "/links/" + target_id
        self.assertEqual(self.a.put(edge).status_code, 204)
        other = self.client()
        _, own = self.register(other)
        self.assertEqual(other.get(graph).status_code, 404)
        self.assertEqual(other.put(edge).status_code, 404)
        self.assertEqual(other.delete(edge).status_code, 404)
        self.assertEqual(other.post(self.path.removesuffix("/notes") + "/captures",
                                    json={**NOTE, "source_url": "https://example.org"}).status_code, 404)
        other_id = other.post(own, json=NOTE).json()["id"]
        self.assertEqual(self.a.put(source + f"/links/{other_id}").status_code, 404)
        space = self.a.post(SPACES, json={"name": "Separate"}).json()["id"]
        separate = self.a.post(f"{SPACES}/{space}/notes", json=NOTE).json()["id"]
        self.assertEqual(self.a.put(source + f"/links/{separate}").status_code, 404)
        self.assertEqual(self.a.get(f"{SPACES}/{space}/links").json(), [])
        self.assertEqual(len(self.a.get(graph).json()), 1)

    def test_reviewed_capture_is_scoped_and_preserves_existing_content(self):
        path = self.path.removesuffix("/notes") + "/captures"
        data = {**NOTE, "source_url": "https://EXAMPLE.org:443", "tags": ["research"]}
        for invalid in [None, "javascript:alert(1)", "https://user:pass@example.org"]:
            self.assertEqual(self.a.post(path, json={**data, "source_url": invalid}).status_code, 422)
        saved = self.a.post(path, json=data)
        self.assertEqual(saved.status_code, 201)
        self.assertTrue(saved.json()["created"])
        again = self.a.post(path, json={**data, "source_url": "https://example.org/", "body": "New"})
        self.assertEqual(again.status_code, 200)
        self.assertFalse(again.json()["created"])
        self.assertEqual(again.json()["id"], saved.json()["id"])
        self.assertEqual(self.a.get(saved.headers["Location"]).json()["body"], NOTE["body"])
        self.assertEqual(len(self.a.get(self.path).json()), 1)
        space = self.a.post(SPACES, json={"name": "Other"}).json()["id"]
        self.assertEqual(self.a.post(f"{SPACES}/{space}/captures", json=data).status_code, 201)
        self.a.delete(saved.headers["Location"])
        self.assertEqual(self.a.post(path, json=data).status_code, 201)

    @property
    def base(self):
        return self.path.removesuffix("/notes")

    def invitation(self, role="viewer"):
        guest = self.client()
        creds, _ = self.register(guest)
        result = self.a.post(self.base + "/members",
                             json={"username": creds["username"].upper(), "role": role})
        self.assertEqual(result.status_code, 201, result.text)
        invite_id = result.json()["id"]
        return guest, f"/api/invitations/{invite_id}", f"{self.base}/members/{invite_id}"

    def test_invitation_bound_to_recipient_and_workspace(self):
        guest, invite, membership = self.invitation()
        third = self.client()
        self.register(third)
        self.assertEqual(guest.get(self.path).status_code, 404)
        self.assertEqual(len(guest.get(SPACES).json()), 1)
        self.assertEqual(guest.get("/api/invitations").json()[0]["role"], "viewer")
        self.assertEqual(third.post(invite + "/accept").status_code, 404)
        self.assertEqual(third.delete(invite).status_code, 404)
        self.assertEqual(self.a.put(membership, json={"role": "editor"}).status_code, 404)
        self.assertEqual(guest.delete(invite).status_code, 204)
        self.assertEqual(guest.post(invite + "/accept").status_code, 404)
        guest, invite, membership = self.invitation()
        self.assertEqual(self.a.delete(membership).status_code, 204)
        self.assertEqual(guest.post(invite + "/accept").status_code, 404)
        for username, role, status in [(self.creds["username"], "viewer", 422),
                                       ("unknown_person", "editor", 404),
                                       ("unknown_person", "owner", 422)]:
            result = self.a.post(self.base + "/members", json={"username": username, "role": role})
            self.assertEqual(result.status_code, status)

    def test_expired_invitation_requires_a_fresh_id(self):
        guest, invite, membership = self.invitation()
        path = self.base + "/members"
        name = self.a.get(path).json()[0]["username"]
        data = {"username": name, "role": "editor"}
        self.assertEqual(self.a.post(path, json=data).status_code, 409)
        with connect(self.url) as db:
            db.execute("UPDATE workspace_memberships SET expires_at=now() WHERE id=%s",
                       (int(membership.split("/")[-1]),))
        self.assertEqual(guest.get("/api/invitations").json(), [])
        self.assertEqual(guest.post(invite + "/accept").status_code, 404)
        self.assertEqual(self.a.post(path, json=data).status_code, 201)
        self.assertEqual(guest.post(invite + "/accept").status_code, 404)
        self.assertEqual(guest.get(self.path).status_code, 404)

    def test_collaboration_permissions_and_live_revocation(self):
        guest, invite, membership = self.invitation()
        job = self.finish(self.upload(b"Archived finding"))
        doc = self.path + "/" + str(job["note_id"])
        self.a.put(doc, json={"title": "Report", "body": "Current finding"})
        version = doc + "/versions/" + str(self.a.get(doc + "/versions").json()[0]["id"])
        item = self.create()
        edge = item + "/links/" + str(job["note_id"])
        self.a.put(edge)
        self.assertEqual(guest.post(invite + "/accept").status_code, 200)
        self.assertEqual(guest.post(invite + "/accept").status_code, 404)
        self.assertEqual(guest.delete(invite).status_code, 404)
        self.assertEqual(guest.get(SPACES).json()[-1]["role"], "viewer")
        self.assertEqual(guest.get("/api/invitations").json(), [])
        reads = [self.path, item, doc + "/file", doc + "/versions", version,
                 doc + "/file?version=" + version.split("/")[-1], self.base + "/links",
                 self.imports, self.imports + "/" + str(job["id"])]
        for url in reads:
            self.assertEqual(guest.get(url).status_code, 200, url)
        search = self.base + "/search"
        self.assertEqual(guest.post(search, json={"q": "finding"}).json()["hits"][0]["title"], "Report")
        capture = self.base + "/captures"
        bookmark = {**NOTE, "source_url": "https://example.org/"}
        upload = {"content": b"Guest notes", "headers": {"X-Filename": "guest.txt"}}
        writes = [("POST", self.path, {"json": NOTE}), ("PUT", item, {"json": NOTE}),
                  ("PUT", edge, {}), ("DELETE", edge, {}), ("POST", capture, {"json": bookmark}),
                  ("POST", self.imports, upload), ("POST", version + "/restore", {}),
                  ("DELETE", item, {})]
        for method, url, args in writes:
            self.assertEqual(guest.request(method, url, **args).status_code, 403, url)
        self.assertEqual(self.a.put(membership, json={"role": "editor"}).status_code, 204)
        self.assertEqual(guest.get(SPACES).json()[-1]["role"], "editor")
        self.assertEqual(guest.get(self.base + "/members").status_code, 403)
        self.assertEqual(guest.delete(membership).status_code, 403)
        self.assertEqual(guest.put(membership, json={"role": "viewer"}).status_code, 403)
        self.assertEqual(guest.post(self.base + "/members", json={
            "username": "another", "role": "editor"}).status_code, 403)
        for method, url, args in writes:
            response = guest.request(method, url, **args)
            self.assertTrue(response.is_success, (url, response.text))
            if url == self.imports:
                self.assertEqual(self.finish(response)["state"], "ready")
        self.assertEqual(self.a.get(doc).json()["body"], "Archived finding")
        another = self.a.post(SPACES, json={"name": "Other"}).json()["id"]
        wrong_path = membership.replace(self.base, f"{SPACES}/{another}")
        self.assertEqual(self.a.delete(wrong_path).status_code, 404)
        self.assertEqual(self.a.delete(membership).status_code, 204)
        self.assertEqual(len(guest.get(SPACES).json()), 1)
        for url in reads:
            self.assertEqual(guest.get(url).status_code, 404, url)
        self.assertEqual(guest.post(search, json={"q": "finding"}).status_code, 404)
        for method, url, args in writes:
            self.assertEqual(guest.request(method, url, **args).status_code, 404, url)
        self.assertEqual(self.a.get(doc + "/file").content, b"Archived finding")

    def test_downgrade_and_revocation_cancel_unpublished_imports(self):
        guest, invite, membership = self.invitation("editor")
        guest.post(invite + "/accept")
        for downgrade in (True, False):
            for content in [b"processing", b"queued"]:
                result = guest.post(self.imports, content=content, headers={"X-Filename": "draft.md"})
                self.assertEqual(result.status_code, 202)
            with connect(self.url) as db:
                claim = worker.claim(db)
            if downgrade:
                self.assertEqual(self.a.put(membership, json={"role": "viewer"}).status_code, 204)
                self.assertEqual(guest.post(self.path, json=NOTE).status_code, 403)
                self.a.put(membership, json={"role": "editor"})
            else:
                self.a.delete(membership)
            with connect(self.url) as db:
                worker.publish(db, claim, "late result")
                self.assertIsNone(worker.claim(db))
            self.assertEqual(self.a.get(self.path).json(), [])
            self.assertTrue(all(j["state"] == "failed" for j in self.a.get(self.imports).json()))

    def test_demo_cannot_share(self):
        guest = self.client()
        guest.post(AUTH + "demo")
        space = guest.get(SPACES).json()[0]["id"]
        result = guest.post(f"{SPACES}/{space}/members",
                            json={"username": self.creds["username"], "role": "viewer"})
        self.assertEqual(result.status_code, 403)
        self.assertEqual(self.a.get("/api/invitations").json(), [])
