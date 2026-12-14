"""Explicit one-time model download. The web app only opens verified local files."""
import hashlib
import tempfile
import urllib.request
from pathlib import Path

MODEL = "sentence-transformers/all-MiniLM-L6-v2"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
ROOT = Path(__file__).resolve().parent / ".local" / "minilm"
FILES = {
    "tokenizer.json": ("tokenizer.json", "be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037"),
    "model.onnx": ("onnx/model_quint8_avx2.onnx", "b941bf19f1f1283680f449fa6a7336bb5600bdcd5f84d10ddc5cd72218a0fd21"),
}


def verified(path, expected):
    if not path.is_file():
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == expected


def install():
    ROOT.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        for name, (remote, checksum) in FILES.items():
            destination = ROOT / name
            if not verified(destination, checksum):
                url = f"https://huggingface.co/{MODEL}/resolve/{REVISION}/{remote}"
                part = Path(temp) / name
                with urllib.request.urlopen(url, timeout=90) as response:
                    part.write_bytes(response.read(25_000_000))
                if not verified(part, checksum):
                    raise ValueError(f"Checksum mismatch for {name}")
                part.replace(destination)
            print(f"Verified {name}")


if __name__ == "__main__":
    install()
