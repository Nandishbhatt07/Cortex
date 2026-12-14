from pathlib import Path

from fastapi import FastAPI, HTTPException, Response
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from notes import Note, NoteStore

WEB = Path(__file__).with_name("web")


class NoteInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(max_length=200)
    body: str = Field(max_length=100_000)


def create_app() -> FastAPI:
    app = FastAPI(title="Cortex", version="0.1.0")
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    store = NoteStore()

    @app.get("/", include_in_schema=False)
    async def home() -> FileResponse:
        return FileResponse(WEB / "index.html")

    @app.get("/api/notes")
    async def list_notes() -> list[Note]:
        return store.list_notes()

    @app.post("/api/notes", status_code=201)
    async def create_note(data: NoteInput, response: Response) -> Note:
        try:
            key = store.create(data.title, data.body)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        response.headers["Location"] = f"/api/notes/{key}"
        return await get_note(key)

    @app.get("/api/notes/{note_id}")
    async def get_note(note_id: int) -> Note:
        note = store.get(note_id)
        if note is None:
            raise HTTPException(404, "Note not found.")
        return note

    @app.put("/api/notes/{note_id}")
    async def update_note(note_id: int, data: NoteInput) -> Note:
        try:
            note = store.update(note_id, data.title, data.body)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        if note is None:
            raise HTTPException(404, "Note not found.")
        return note

    @app.delete("/api/notes/{note_id}", status_code=204)
    async def delete_note(note_id: int) -> Response:
        if not store.delete(note_id):
            raise HTTPException(404, "Note not found.")
        return Response(status_code=204)

    app.mount("/static", StaticFiles(directory=WEB), name="static")
    return app


app = create_app()
