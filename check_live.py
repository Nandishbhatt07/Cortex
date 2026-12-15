"""Check real indexing, answers and revision changes over HTTP on the local release."""
import random
import time

import httpx2


def check(client):
    health = client.get("/health/ready").raise_for_status().json()
    print("Cortex", health["version"], health["status"])
    client.post("/api/auth/demo").raise_for_status()
    space = client.post("/api/workspaces", json={"name": "Live verification"}).raise_for_status().json()
    root = f"/api/workspaces/{space['id']}"
    rooms = random.sample(range(200, 900), 2)

    def event(room):
        return {"title": "Atlas workshop",
                "body": f"The Atlas workshop takes place on Tuesday at 3 PM in room {room}."}

    def indexed():
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            search = client.post(root + "/search", json={"q": "Atlas workshop", "mode": "hybrid"})
            result = search.raise_for_status().json()
            if not result["indexing"] and result["hits"]:
                return
            time.sleep(0.5)
        raise TimeoutError("The live indexing worker did not publish the note")

    def ask(question, expected, note_id=None):
        prompt = {"question": question}
        if note_id is not None:
            prompt["context_id"] = note_id
        reply = client.post(root + "/ask", json=prompt).raise_for_status().json()
        citation = reply["citation"]
        if not citation or str(expected) not in reply["answer"]:
            raise AssertionError((question, expected, reply))
        params = {k: citation[k] for k in ("at", "fingerprint")}
        evidence = client.get(path + "/evidence", params=params).raise_for_status().json()
        if (evidence["archived"] or reply["answer"] not in citation["quote"]
                or citation["quote"] not in evidence["body"] or citation["note_id"] != note["id"]):
            raise AssertionError("The citation did not verify against the current source")
        print(question, reply["answer"], "verified at", citation["at"])
        return citation

    note = client.post(root + "/notes", json=event(rooms[0])).raise_for_status().json()
    path = f"{root}/notes/{note['id']}"
    indexed()
    first = ask("When is the Atlas workshop?", "Tuesday")
    follow = "What room is it in?"
    old = ask(follow, rooms[0], first["note_id"])
    client.put(path, json=event(rooms[1])).raise_for_status()
    indexed()
    updated = ask(follow, rooms[1], first["note_id"])
    if updated["fingerprint"] == old["fingerprint"]:
        raise AssertionError("Expected a different revision")
    client.delete(path).raise_for_status()
    lost = client.post(root + "/ask", json={"question": follow, "context_id": first["note_id"]})
    if lost.status_code != 404:
        raise AssertionError("The deleted source was still available")
    print("Deleted source rejected with HTTP 404")


if __name__ == "__main__":
    with httpx2.Client(base_url="http://127.0.0.1:8030", timeout=30, trust_env=False) as connection:
        try:
            check(connection)
        finally:
            connection.post("/api/auth/logout").raise_for_status()
