from fastapi.testclient import TestClient

from test_retrieval import RetrievalCase

DAY = {"today": "2026-12-16", "zone": "Asia/Kolkata"}


class BrowsingTests(RetrievalCase):
    def browse(self, **data):
        return self.client.post(self.base + "/browse", json=data).raise_for_status().json()

    def journal(self, **data):
        return self.client.post(self.base + "/overview", json={**DAY, **data}).raise_for_status().json()

    def populate(self, n=101):
        self.db.execute("""
            INSERT INTO notes(workspace_id,title,body,tags,updated_at)
            SELECT %s,'Same',repeat('abc ',400),ARRAY[CASE WHEN i=1 THEN 'rare' ELSE 'work' END],
                   '2026-12-15 19:00+00'
            FROM generate_series(1,%s) i""", (int(self.base.split("/")[-1]), n))

    def test_page_ties_deletion_insertion_and_bounded_legacy_read(self):
        self.populate()
        first = self.browse()
        self.assertEqual((first["total"], len(first["items"])), (101, 40))
        self.assertNotIn("body", first["items"][0])
        self.assertEqual(len(first["items"][0]["preview"]), 360)
        self.assertEqual(self.browse(tag="rare")["items"][0]["id"], 1)
        self.assertEqual(len(self.client.get(self.notes).json()), 40)
        self.assertEqual(self.client.get(self.notes+"?offset=100").headers["X-Has-More"], "false")
        self.assertNotIn("body", self.client.get(self.base+"/catalog").json()[0])
        self.add({"title": "New", "body": "newer"})
        self.client.delete(self.notes+"/"+str(first["next"]["id"])).raise_for_status()
        second = self.browse(after=first["next"])
        end = self.browse(after=second["next"])
        ids = [r["id"] for page in (first, second, end) for r in page["items"]]
        self.assertEqual(ids, list(range(101, 0, -1)))
        self.assertIsNone(end["next"])

    def test_alpha_ties_filters_pin_state_and_empty_pages(self):
        self.populate(4)
        self.add({"title": "same", "body": "hello", "source_url": "https://example.org/"})
        self.client.put(self.notes+"/5/pin", json={"pinned": True}).raise_for_status()
        first = self.browse(sort="alpha", limit=3)
        second = self.browse(sort="alpha", after=first["next"])
        self.assertEqual([r["id"] for r in second["items"]], [4,5])
        self.assertEqual(self.browse(pinned=True, kind="bookmark")["total"], 1)
        self.assertTrue(self.find("hello","keyword")["hits"][0]["pinned"])
        self.assertEqual(self.browse(pinned=True, kind="note"), {"items": [], "total": 0, "next": None})
        self.assertEqual(self.browse(kind="note", tag="work")["total"],3)
        self.assertEqual(self.browse(sort="alpha", after={"title":"z","id":1})["total"],5)

    def test_invalid_input_and_workspace_boundaries(self):
        for data in [{"limit": 61}, {"limit": 0}, {"tag": "\0"}, {"sort":"bad"},
                     {"after":{"title":"abc","id":2}}, {"kind":"bad"}, {"after":{"id":1}},
                     {"day":"2026-12-15", "zone":"bad-zone"}]:
            with self.subTest(data=data):
                self.assertEqual(self.client.post(self.base+"/browse",json=data).status_code,422)
        self.assertEqual(self.client.get(self.notes+"?limit=101").status_code,422)
        self.assertEqual(self.client.get(self.notes+"?offset=-1").status_code,422)
        self.populate(3)
        reader = self.enterContext(TestClient(self.app, base_url="http://localhost"))
        own = self.register(reader, "reader")
        invite = self.client.post(self.base+"/members",json={"username":"reader","role":"viewer"}).json()["id"]
        reader.post(f"/api/invitations/{invite}/accept").raise_for_status()
        reader.put(self.notes+"/1/pin",json={"pinned":True}).raise_for_status()
        reader.put(self.notes+"/1/review",json={"review_on":DAY["today"]}).raise_for_status()
        self.assertEqual(reader.post(self.base+"/overview",json=DAY).json()["due_count"],1)
        self.assertEqual(self.journal()["due_count"],0)
        self.assertEqual(self.journal()["pins"],0)
        self.assertEqual(self.browse(pinned=True)["items"],[])
        self.assertEqual(reader.post(own+"/overview",json=DAY).json()["total"],0)
        self.client.delete(self.base+f"/members/{invite}").raise_for_status()
        self.assertEqual(reader.post(self.base+"/overview",json=DAY).status_code,404)
        self.assertEqual(reader.post(self.base+"/browse",json={}).status_code,404)
        self.assertEqual(reader.get(self.base+"/catalog").status_code,404)

    def test_whole_week_tag_counts_local_days_and_old_memory(self):
        self.populate()
        overview = self.journal()
        self.assertEqual(overview["tags"], [["work",100], ["rare",1]])
        self.assertEqual(overview["pattern"]["entries"],100)
        self.assertEqual(overview["activity"], ["2026-12-16"])
        self.assertEqual(len(overview["items"]),5)
        self.assertEqual(self.browse(day=DAY["today"],zone=DAY["zone"])["total"],101)
        self.assertEqual(self.browse(day=DAY["today"],zone="UTC")["total"],0)
        self.assertEqual(self.journal(zone="UTC")["older_count"],96)
        self.assertNotEqual(self.journal(zone="UTC")["items"],self.journal(zone="UTC",memory=1)["items"])

    def test_editor_loads_a_neighborhood_and_can_link_older_targets(self):
        self.populate()
        self.db.execute("UPDATE notes SET title='Reference', updated_at='2025-01-01' WHERE id=1")
        self.client.put(self.notes+"/2/links/3").raise_for_status()
        self.client.put(self.notes+"/4/links/5").raise_for_status()
        self.client.put(self.notes+"/6/links/2").raise_for_status()
        self.assertEqual(len(self.client.get(self.base+"/links?focus=2").json()),2)
        rows = self.client.get(self.base+"/catalog?focus=2").raise_for_status().json()
        ids = {r["id"] for r in rows}
        self.assertTrue({3,6} <= ids)
        self.assertNotIn(1,ids)
        self.assertLessEqual(len(ids),87)
        for term in ["refERence","#1"]:
            matches = self.client.post(self.base+"/targets",json={"focus":2,"term":term}).raise_for_status().json()
            self.assertEqual([r["id"] for r in matches],[1])
            self.assertNotIn("body",matches[0])
        self.assertEqual(self.client.get(self.base+"/catalog?focus=999").status_code,404)
        self.assertEqual(self.client.post(self.base+"/targets",json={"focus":2,"term":"#3"}).json(),[])

    def test_task_projection_updates_and_paging(self):
        path = self.add({"title":"Daily", "body":"title\r\n" + "\r\n".join(["- [ ] read"]*12)})
        self.populate()
        overview = self.journal()
        self.assertEqual(overview["task_count"],12)
        self.assertEqual(len(overview["tasks"]),10)
        self.assertEqual([t["line_no"] for t in self.journal(tasks=10)["tasks"]],[12,13])
        self.client.put(path,json={"title":"Daily", "body":"- [x] read\n\t* [ ] test"}).raise_for_status()
        self.assertEqual(self.journal()["tasks"][0]["label"],"test")
        self.client.put(path,json={"title":"Book","source_url":"https://example.org/",
                                   "body":"- [ ] invisible"}).raise_for_status()
        self.assertEqual(self.journal()["task_count"],0)
        self.client.put(path,json={"title":"Daily", "body":"- [ ] read"}).raise_for_status()
        self.client.delete(path).raise_for_status()
        self.assertEqual(self.journal()["task_count"],0)
