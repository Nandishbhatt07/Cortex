"""Single-user CPU runtime for the pinned FLAN-T5 model. No network or tool access."""
from contextlib import contextmanager
import threading
import time
from functools import cache

import numpy as np

from model_files import ANSWER_FILES, ANSWER_ROOT, verified


class Unavailable(Exception):
    pass


class Busy(Exception):
    pass


@contextmanager
def reserve():
    if not _lock.acquire(blocking=False):
        raise Busy()
    try:
        yield
    finally:
        _lock.release()


class Generator:
    def __init__(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        if not all(verified(ANSWER_ROOT / name, digest) for name, (_, digest) in ANSWER_FILES.items()):
            raise Unavailable()
        self.tokenizer = Tokenizer.from_file(str(ANSWER_ROOT / "tokenizer.json"))
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1

        def session(kind):
            path = ANSWER_ROOT / f"{kind}_model_quantized.onnx"
            return ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])

        self.encoder = session("encoder")
        self.decoder = session("decoder")

    def decode(self, prompt, deadline):
        ids = self.tokenizer.encode(prompt).ids
        if len(ids) > 512:
            return ""
        inputs = np.array([ids], dtype=np.int64)
        mask = np.ones_like(inputs)
        hidden = self.encoder.run(None, {"input_ids": inputs, "attention_mask": mask})[0]
        # Greedy decoding, with T5's start token 0 and end token 1.
        output = [0]
        for _ in range(48):
            if time.monotonic() > deadline:
                raise TimeoutError()
            logits = self.decoder.run(["logits"], {
                "input_ids": np.array([output], dtype=np.int64),
                "encoder_attention_mask": mask, "encoder_hidden_states": hidden,
            })[0]
            token = int(logits[0, -1].argmax())
            if token == 1:
                return self.tokenizer.decode(output[1:]).strip()
            output.append(token)
        return ""


_lock = threading.Lock()


@cache
def generator():
    return Generator()


def generate(prompt, deadline):
    try:
        return generator().decode(prompt, deadline)
    except TimeoutError:
        raise
    except Exception as exc:
        # Keep runtime diagnostics and possible input data out of API responses.
        raise Unavailable() from exc
