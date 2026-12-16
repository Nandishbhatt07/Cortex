"""Build a private, offline Windows release from an explicit set of inputs."""
import hashlib
import json
import os
import subprocess
import tempfile
import tomllib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from model_files import ANSWER_FILES, FILES, verified
from reason_model import MODEL, SHA

ROOT = Path(__file__).resolve().parent
LOCAL = ROOT / ".local"
RUNTIME = LOCAL / "runtime"
PG = ".local/node_modules/@embedded-postgres/windows-x64"
MODULES = """answer_model answers api auth backup browsing conversations database documents embeddings
extract_document links local_db memory model_files models notes operations
permissions reason_model reflection search sharing start_cortex worker""".split()


def inputs():
    for name in MODULES:
        yield ROOT / f"{name}.py", f"{name}.py"
    for name in ["Start Cortex.cmd", "docs/windows-release.md", f"{PG}/LICENSE.md",
                 ".local/reason/qwen3.gguf"]:
        yield ROOT / name, name
    for folder, files in [("minilm", FILES), ("flan-t5-base", ANSWER_FILES)]:
        for name, (_, expected) in files.items():
            path = LOCAL / folder / name
            if not verified(path, expected):
                raise ValueError(f"Invalid {folder} model asset")
            yield path, path.relative_to(ROOT).as_posix()
    for folder in ["migrations", "web", "frontend/out", ".local/runtime/python",
                   ".local/pg-tools", f"{PG}/native", ".local/reason/runtime",
                   ".local/runtime/release-env/Lib/site-packages"]:
        base = ROOT / folder
        if not base.is_dir():
            raise FileNotFoundError(folder)
        dest = ".local/runtime/python/Lib/site-packages" if folder.endswith("site-packages") else folder
        for path in sorted(base.rglob("*")):
            if path.is_symlink() or path.is_junction():
                raise ValueError(f"Unexpected link in {folder}")
            if not path.is_file() or "__pycache__" in path.parts or path.suffix == ".pyc":
                continue
            if folder == "migrations" and path.suffix != ".sql":
                continue
            if folder.endswith("reason/runtime") and path.suffix == ".exe" and path.name != "llama-completion.exe":
                continue
            yield path, dest + "/" + path.relative_to(base).as_posix()


def check_entry(path, name):
    relative = Path(name)
    if relative.is_absolute() or ".." in relative.parts or relative.drive:
        raise ValueError("Unsafe archive path")
    if (not path.is_file() or path.resolve() != path.absolute()
            or path.name.lower().startswith(".env") or path.suffix.lower() in {".dump", ".log"}
            or path.name.lower() == "admin.txt"):
        raise ValueError(f"Unexpected release input {name}")
    if name.startswith(".local/") and not (
        name.startswith((".local/runtime/python/", PG + "/native/", ".local/pg-tools/",
                         ".local/minilm/", ".local/flan-t5-base/", ".local/reason/runtime/"))
        or name in {PG + "/LICENSE.md", ".local/reason/qwen3.gguf"}
    ):
        raise ValueError(f"Disallowed local file {name}")


def build():
    version = tomllib.loads((ROOT / "pyproject.toml").read_text())["project"]["version"]
    dest = LOCAL / "releases" / f"Cortex-{version}-windows-x64.zip"
    dest.parent.mkdir(exist_ok=True)
    if dest.exists():
        raise FileExistsError("Retain the earlier archive elsewhere or bump the release version")
    if not verified(MODEL, SHA):
        raise ValueError("Invalid Qwen model")
    python = RUNTIME / "python/python.exe"
    env = {**os.environ, "UV_PROJECT_ENVIRONMENT": str(RUNTIME / "release-env")}
    subprocess.run([RUNTIME / "uv.exe", "sync", "--offline", "--no-config", "--locked",
                    "--no-python-downloads", "--no-dev", "--python", python,
                    "--cache-dir", ROOT / ".uv-cache"], cwd=ROOT, env=env, check=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as scratch:
        tmp = Path(scratch) / "release.zip"
        with ZipFile(tmp, "w", compression=ZIP_DEFLATED, compresslevel=1) as archive:
            for path, name in inputs():
                check_entry(path, name)
                archive.write(path, name, compress_type=ZIP_STORED if path.suffix in {".gguf", ".onnx"} else ZIP_DEFLATED)
            archive.writestr("portable-release.json", json.dumps({"version": version}))
            required = {"web/index.html", "frontend/out/index.html", ".local/runtime/python/python.exe",
                        ".local/reason/runtime/llama-completion.exe", f"{PG}/native/bin/pg_ctl.exe"}
            if not required.issubset(archive.namelist()):
                raise RuntimeError("Missing required files")
        with tmp.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        os.link(tmp, dest)
    dest.with_suffix(".zip.sha256").write_text(f"{digest}  {dest.name}\n", encoding="ascii")
    print(dest, dest.stat().st_size, digest)


if __name__ == "__main__":
    build()
