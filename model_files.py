"""Explicit one-time model download. The web app only opens verified local files."""
import argparse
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


ANSWER_MODEL = "Xenova/flan-t5-base"
ANSWER_REVISION = "c6a1b98a4a35e1063d88edaceef4dc52cf3b2784"
ANSWER_ROOT = ROOT.parent / "flan-t5-base"
ANSWER_FILES = {
    "tokenizer.json": ("tokenizer.json", "d7af4599a1914d04aaf44839418757f40ccca4c78033edeba369484978378335"),
    "encoder_model_quantized.onnx": ("onnx/encoder_model_quantized.onnx",
                                     "ea3f6bf594f5e4133311a59d54d3471ae2440bbe613bca398248c2bd32a5b6ec"),
    "decoder_model_quantized.onnx": ("onnx/decoder_model_quantized.onnx",
                                     "da32795e448c704c40a9bfd52eb0aefb3cd976555d0747ed0227c6653bad0410"),
}


def install(root=ROOT, model=MODEL, revision=REVISION, files=FILES):
    root.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=root) as temp:
        for name, (remote, checksum) in files.items():
            destination = root / name
            if not verified(destination, checksum):
                url = f"https://huggingface.co/{model}/resolve/{revision}/{remote}"
                part = Path(temp) / name
                with urllib.request.urlopen(url, timeout=240) as response, part.open("wb") as out:
                    while chunk := response.read(1024 * 1024):
                        if out.tell() + len(chunk) > 170_000_000:
                            raise ValueError(f"Unexpected file size for {name}")
                        out.write(chunk)
                if not verified(part, checksum):
                    raise ValueError(f"Checksum mismatch for {name}")
                part.replace(destination)
            print(f"Verified {model}/{name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--answers", action="store_true", help="Also install local answer generation")
    args = parser.parse_args()
    install()
    if args.answers:
        install(ANSWER_ROOT, ANSWER_MODEL, ANSWER_REVISION, ANSWER_FILES)
