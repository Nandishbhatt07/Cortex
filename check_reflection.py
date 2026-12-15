"""Exercise the installed model across two real, temporary libraries over loopback."""
import time

import httpx2


def check(client, *, evening=False):
    client.post("/api/auth/demo").raise_for_status()
    items = []
    try:
        morning_score, evening_score = ("two", "eleven") if evening else ("eight", "two")
        for name, text in [
            ("Practice", f"I solved {morning_score} graph problems in my morning practice block. "
                         f"After dinner I solved {evening_score} in the same amount of time."),
            ("Schedule", "I have a free hour at 7 AM on Friday and a free hour at 8 PM. "
                         "Both times are open for interview prep."),
        ]:
            space = client.post("/api/workspaces", json={"name": name}).raise_for_status().json()
            root = "/api/workspaces/" + str(space["id"])
            item = client.post(root + "/notes", json={"title": name, "body": text}).raise_for_status()
            items.append((root, item.json()["id"]))
        question = "Which Friday time should I choose for graph practice and why? Use my past results."
        # Wait for both new notes to enter the index before measuring a recommendation.
        for path, note_id in items:
            deadline = time.monotonic() + 45
            while time.monotonic() < deadline:
                response = client.post(path + "/search", json={"q": question, "mode": "hybrid"})
                snapshot = response.raise_for_status().json()
                if not snapshot["indexing"] and any(h["id"] == note_id for h in snapshot["hits"]):
                    break
                time.sleep(0.5)
            else:
                raise TimeoutError("The reflection fixture did not finish indexing")
        start = time.monotonic()
        response = client.post(root + "/reflect", json={"scope": "owned", "question": question})
        if response.status_code != 200:
            raise RuntimeError((response.status_code, response.text))
        row = response.json()
        print(question, row["answer"], round(time.monotonic()-start, 2), "seconds")
        print("Candidates", [m["title"] for m in row["memories"]], "pending", row["indexing"])
        cited = set()
        for memory in row["memories"]:
            if memory["number"] in row["sources"]:
                space = "/api/workspaces/" + str(memory["workspace_id"])
                path = f"{space}/notes/{memory['note_id']}/evidence"
                version = {k: memory[k] for k in ["at", "fingerprint"]}
                body = client.get(path, params=version).raise_for_status().json()["body"]
                assert memory["quote"] in body
                cited.add((space, memory["note_id"]))
                print("Verified", memory["workspace"], memory["quote"])
        assert cited == set(items), "Check missing or unrelated citations"
        period, hour = ("evening", "8") if evening else ("morning", "7")
        assert hour in row["answer"] and period in row["answer"].lower(), "Review recommendation"
    finally:
        for root, item_id in items:
            client.delete(f"{root}/notes/{item_id}").raise_for_status()
        client.post("/api/auth/logout").raise_for_status()


if __name__ == "__main__":
    with httpx2.Client(base_url="http://127.0.0.1:8030", timeout=150, trust_env=False) as client:
        check(client)
        check(client, evening=True)
