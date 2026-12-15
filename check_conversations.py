"""Probe local conversations with fresh synthetic inputs in a temporary sample account."""
import secrets
import time

import httpx2


def check(client):
    client.post("/api/auth/demo").raise_for_status()
    note = None
    try:
        space = client.post("/api/workspaces", json={"name": "Recall test"}).raise_for_status().json()
        base = "/api/workspaces/" + str(space["id"])
        chats = base + "/chats"

        def ask(question, mode="general", **kwargs):
            start = time.monotonic()
            response = client.post(chats, json=dict(question=question, mode=mode, **kwargs))
            if response.status_code != 200:
                raise RuntimeError((response.status_code, response.text))
            row = response.json()
            print(mode, row["turn"]["answer"], round(time.monotonic()-start, 2), "seconds", flush=True)
            return row

        name = secrets.choice(["Juniper", "Orchid", "Cedar", "Tulip"])
        first = ask(f"My project codename is {name}. How does a stack differ from a queue?")
        answer = first["turn"]["answer"].lower()
        assert "stack" in answer and "queue" in answer
        thread = client.get(chats).raise_for_status().json()[0]["id"]
        saved = client.get(f"{chats}/{thread}").raise_for_status().json()
        assert saved == [first["turn"]]
        second = ask("What was the project codename I chose?", thread=thread, after=saved[0]["id"])
        assert name.lower() in second["turn"]["answer"].lower()
        assert second["turn"]["sources"] == []

        item = client.post(base+"/notes", json={"title": "Train booking",
                           "body": "I reserved the visiting team a train to Brighton for Tuesday."})
        note = base+"/notes/"+str(item.raise_for_status().json()["id"])
        result = ask("Where is the visiting team going by train?", "notes")
        assert "brighton" in result["turn"]["answer"].lower()
        assert "Brighton" in result["turn"]["sources"][0]["quote"]
        client.put(note, json={"title":"Train booking", "body":"The trip was cancelled."}).raise_for_status()
        turn = client.get(chats+"/"+str(result["thread"])).raise_for_status().json()[0]
        assert turn["answer"] is None and turn["sources"] == []
        print("Verified chat recall, note citation and invalidation", flush=True)
    finally:
        if note:
            client.delete(note).raise_for_status()
        if 'chats' in locals():
            for row in client.get(chats).raise_for_status().json():
                client.delete(chats+"/"+str(row["id"])).raise_for_status()
        client.post("/api/auth/logout").raise_for_status()


if __name__ == "__main__":
    with httpx2.Client(base_url="http://127.0.0.1:8030", timeout=150, trust_env=False) as client:
        check(client)
