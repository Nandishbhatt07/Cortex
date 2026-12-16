import asyncio
import base64
import hashlib
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Event, Thread

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

import answer_model
import answers
import auth
import browsing
import conversations
import documents
import embeddings
import links
import worker
import notes
import memory
import operations
import reflection
import search
import sharing
from database import database_url, migrate

WEB = Path(__file__).with_name("web")
EXPORT = WEB.parent / "frontend" / "out"


def browser_page():
    """Allow exactly the bootstrap scripts in the local static build."""
    path = EXPORT / "index.html"
    html = (path if path.exists() else WEB / "index.html").read_text(encoding="utf-8")
    scripts = re.findall(r"<script[^>]*>(.*?)</script>", html, re.DOTALL)
    hashes = [
        "'sha256-" + base64.b64encode(hashlib.sha256(code.encode()).digest()).decode() + "'"
        for code in scripts if code
    ]
    policy = ("default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; "
              "script-src 'self' " + " ".join(hashes))
    return html, policy.strip()


def create_app(url=None, *, run_worker=False):
    @asynccontextmanager
    async def lifespan(app):
        app.state.url = url or database_url()
        if os.getenv("CORTEX_RELEASE") == "1":
            if not (EXPORT / "index.html").is_file() or not (EXPORT / "_next").is_dir():
                raise RuntimeError("Missing frontend export")
            embeddings.encoder()
            answer_model.generator()
        migrate(app.state.url)
        app.state.workers = []
        app.state.worker_progress = []
        if not run_worker:
            yield
            return
        stop = Event()
        threads = []
        for task in (worker.work, embeddings.work):
            progress = operations.WorkerProgress()
            app.state.worker_progress.append(progress)
            threads.append(Thread(target=task, args=(app.state.url, stop, progress.beat), daemon=True))
        app.state.workers = threads
        for thread in threads:
            thread.start()
        try:
            yield
        finally:
            stop.set()
            await asyncio.gather(*(asyncio.to_thread(thread.join, 30) for thread in threads))

    app = FastAPI(title="Cortex", version="0.19.0", lifespan=lifespan)
    html, policy = browser_page()
    if (EXPORT / "_next").is_dir():
        app.mount("/_next", StaticFiles(directory=EXPORT / "_next"), name="next")
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])

    @app.middleware("http")
    async def browser_policy(request: Request, call_next):
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            origin = request.headers.get("origin")
            if origin and origin != f"{request.url.scheme}://{request.headers.get('host')}":
                return JSONResponse({"detail": "Invalid origin."}, status_code=403)
            if request.headers.get("sec-fetch-site") == "cross-site":
                return JSONResponse({"detail": "Cross-site request rejected."}, status_code=403)
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        if request.url.path == "/":
            response.headers["Content-Security-Policy"] = policy
        return response

    app.add_middleware(operations.RequestTimings)
    app.include_router(operations.router)
    app.include_router(browsing.router)

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        # Never echo a rejected password or note back in a validation error.
        location = exc.errors()[0]["loc"]
        field = location[1] if len(location) > 1 else "request"
        if field not in {"username", "password", "source_url", "title", "tags", "name", "body",
                         "question", "role", "mode", "q", "tag", "kind", "sort", "limit", "offset"}:
            field = "request"
        return JSONResponse({"detail": f"Check the {field} field."}, status_code=422)

    @app.get("/", include_in_schema=False)
    def home():
        return HTMLResponse(html)

    app.include_router(auth.router)
    app.include_router(conversations.router)
    app.include_router(notes.router)
    app.include_router(memory.router)
    app.include_router(search.router)
    app.include_router(answers.router)
    app.include_router(reflection.router)
    app.include_router(documents.router)
    app.include_router(links.router)
    app.include_router(sharing.router)
    app.mount("/static", StaticFiles(directory=WEB), name="static")
    return app


app = create_app(run_worker=True)
