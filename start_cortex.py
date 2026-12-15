"""Start the installed local release in the foreground. No network downloads."""
import os
from pathlib import Path

import uvicorn


def main():
    root = Path(__file__).resolve().parent
    if not (root / "frontend" / "out" / "index.html").is_file():
        raise SystemExit("Build the frontend first. See README.md.")
    if os.name == "nt" and (root / ".local" / "data" / "PG_VERSION").is_file():
        from local_db import start
        start()
    os.environ["CORTEX_RELEASE"] = "1"
    uvicorn.run("api:app", host="127.0.0.1", port=8030, access_log=False, proxy_headers=False)


if __name__ == "__main__":
    main()
