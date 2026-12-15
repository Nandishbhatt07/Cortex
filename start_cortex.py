"""Start the installed local release in the foreground. No network downloads."""
import os
from pathlib import Path

import uvicorn


def main():
    root = Path(__file__).resolve().parent
    if not (root / "frontend" / "out" / "index.html").is_file():
        raise SystemExit("Build the frontend first. See README.md.")
    portable = (root / "portable-release.json").is_file()
    port = int(os.environ.get("CORTEX_PORT", "8030"))
    if not 1024 <= port <= 65535:
        raise SystemExit("Invalid local HTTP port")
    if portable:
        # A clean installation must never attach to the developer's database.
        os.environ.pop("DATABASE_URL", None)
    if os.name == "nt" and (portable or (root / ".local" / "data" / "PG_VERSION").is_file()):
        from local_db import start
        start()
    os.environ["CORTEX_RELEASE"] = "1"
    uvicorn.run("api:app", host="127.0.0.1", port=port, access_log=False, proxy_headers=False)


if __name__ == "__main__":
    main()
