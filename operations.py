"""Process and dependency probes, plus request timings without request contents."""
import json
import logging
import time

import psycopg
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from database import connect

# A healthy worker completes a queue check even when idle. Allow a document
# parse timeout (25 s) and several reconnects before withdrawing readiness.
WORKER_DEADLINE = 120


class WorkerProgress:
    def __init__(self):
        self.last_success = None

    def beat(self):
        self.last_success = time.monotonic()

    def fresh(self):
        return self.last_success is not None and time.monotonic() - self.last_success < WORKER_DEADLINE


router = APIRouter()
log = logging.getLogger("uvicorn.error.cortex")


@router.get("/health/live")
async def live(request: Request):
    return {"status": "live", "version": request.app.version}


@router.get("/health/ready")
def ready(request: Request):
    state = request.app.state
    if (not all(thread.is_alive() for thread in state.workers)
            or not all(progress.fresh() for progress in state.worker_progress)):
        return JSONResponse({"status": "unavailable"}, status_code=503)
    try:
        with connect(state.url) as db:
            db.execute("SET LOCAL statement_timeout = '2s'")
            db.execute("SELECT 1 FROM library_items LIMIT 1")
    except psycopg.Error:
        return JSONResponse({"status": "unavailable"}, status_code=503)
    return {"status": "ready", "version": request.app.version}


class RequestTimings:
    """Use the matched route template. Paths, query strings and bodies can contain private data."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        start = time.perf_counter()
        status = 500

        async def capture(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        try:
            await self.app(scope, receive, capture)
        finally:
            route = getattr(scope.get("route"), "path", "unmatched")
            if status >= 400 or not route.startswith("/health/"):
                log.info(json.dumps({
                    "event": "http", "method": scope["method"], "route": route,
                    "status": status, "elapsed_ms": round((time.perf_counter() - start) * 1000, 2),
                }))
