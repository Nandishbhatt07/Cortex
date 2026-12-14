from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

import auth
import notes
from database import database_url, migrate

WEB = Path(__file__).with_name("web")


def create_app(url=None):
    @asynccontextmanager
    async def lifespan(app):
        app.state.url = url or database_url()
        migrate(app.state.url)
        yield

    app = FastAPI(title="Cortex", version="0.2.0", lifespan=lifespan)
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
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'"
            )
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_input(request, exc):
        # Never echo a rejected password or note back in a validation error.
        location = exc.errors()[0]["loc"]
        field = location[1] if len(location) > 1 else "request"
        if field not in {"username", "password", "source_url", "title", "tags", "name", "body"}:
            field = "request"
        return JSONResponse({"detail": f"Check the {field} field."}, status_code=422)

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(WEB / "index.html")

    app.include_router(auth.router)
    app.include_router(notes.router)
    app.mount("/static", StaticFiles(directory=WEB), name="static")
    return app


app = create_app()
