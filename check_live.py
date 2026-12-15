"""Check real indexing, answers and revision changes over HTTP on the local release."""
import argparse
import random
import time
from uuid import uuid4

import httpx2


def check(client, *, seed=None):
    health = client.get("/health/ready").raise_for_status().json()
    print("Cortex", health["version"], health["status"])
    client.post("/api/auth/demo").raise_for_status()
    space = client.post("/api/workspaces", json={"name": "Live verification"}).raise_for_status().json()
    root = f"/api/workspaces/{space['id']}"
    rooms = random.Random(seed).sample(range(200, 900), 2)

    def event(room):
        return {"title": "Atlas workshop",
                "body": f"The Atlas workshop takes place on Tuesday at 3 PM in room {room}."}

    def indexed(term="Atlas workshop"):
        deadline = time.monotonic() + 45
        while time.monotonic() < deadline:
            search = client.post(root + "/search", json={"q": term, "mode": "hybrid"})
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

    def jot(text, **options):
        payload = {"request_id": str(uuid4()), "text": text, **options}
        saved = client.post(root + "/quick", json=payload).raise_for_status().json()
        replay = client.post(root + "/quick", json=payload).raise_for_status().json()
        if saved["id"] != replay["id"]:
            raise AssertionError("Retry duplicated a note")
        return saved["id"]

    first = jot("A short walk after lunch helps my afternoon concentration. #habits")
    second = jot("I stay focused on my work by disabling phone notifications. #work")
    unrelated = jot("The herb garden needs basil seeds.")
    indexed("concentration")
    topic = "Which of my habits help me focus at work?"
    brief = client.post(root + "/ask", json={"mode":"gather", "question":topic}).raise_for_status().json()
    passages = brief["sections"][0].get("passages", [])
    sources = [source["note_id"] for source in passages]
    if set(sources) != {first, second}:
        raise AssertionError((topic, passages))
    print(topic, [source["quote"] for source in passages])
    idea = jot("Test a quiet walk with my phone muted.\n- [ ] Track concentration",
               sources=sources, review_on="2030-06-18")
    items = client.get(root + "/notes").raise_for_status().json()
    links = client.get(root + "/links").raise_for_status().json()
    if (len(items) != 4 or not any(i["id"] == idea and i["review_on"] == "2030-06-18" for i in items)
            or {e["target_id"] for e in links if e["source_id"] == idea} != set(sources)):
        raise AssertionError("Missing scheduled reflection or graph links")
    path = f"{root}/notes/{idea}"
    original = next(i for i in items if i["id"] == idea)
    headers = {"X-Cortex-Revision": original["updated_at"]}
    update = {"title": original["title"], "body": original["body"].replace("[ ]", "[x]")}
    client.put(path, headers=headers, json=update).raise_for_status()
    stale = client.put(path, headers=headers, json={**update, "body": "outdated draft"})
    if stale.status_code != 409 or "[x]" not in client.get(path).raise_for_status().json()["body"]:
        raise AssertionError("Stale edit replaced the completed task")
    print("Completed task persisted and a stale edit returned 409")
    review = path + "/review"
    client.put(review, json={"review_on": None}).raise_for_status()
    items = client.get(root + "/notes").raise_for_status().json()
    if any(i.get("review_on") for i in items):
        raise AssertionError("Review was not cleared")
    for item_id in [idea, first, second, unrelated]:
        client.delete(f"{root}/notes/{item_id}").raise_for_status()
    print("Confirmed retry, two graph links, saved review date and completion")

    # Exercise the real background subprocess and verify the indexed content
    # and original bytes, even when the health probes on their own look fine.
    payload = b"Rainwater reservoir inspection scheduled for Saturday."
    job = client.post(root + "/documents", content=payload,
                      headers={"X-Filename": "inspection.txt"}).raise_for_status().json()
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        job = client.get(f"{root}/documents/{job['id']}").raise_for_status().json()
        if job["state"] == "failed":
            raise AssertionError("Document worker failed")
        if job["state"] == "ready":
            break
        time.sleep(0.5)
    else:
        raise TimeoutError("Document worker did not publish the file")
    document = f"{root}/notes/{job['note_id']}"
    try:
        indexed("rainwater reservoir")
        if client.get(document + "/file").raise_for_status().content != payload:
            raise AssertionError("Downloaded bytes differ")
        if client.get(document).raise_for_status().json()["body"] != payload.decode():
            raise AssertionError("Text extraction failed")
        print("Verified background document processing, search and download")
    finally:
        client.delete(document).raise_for_status()



if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8030)
    parser.add_argument("--seed", type=int, help="Repeat the same room choices")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    with httpx2.Client(base_url=origin, timeout=30, trust_env=False) as connection:
        try:
            check(connection, seed=args.seed)
        finally:
            connection.post("/api/auth/logout").raise_for_status()
