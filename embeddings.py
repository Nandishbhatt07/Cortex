"""Local CPU inference and revision-safe passage indexing for the active library."""
import logging
import threading
from functools import cache

import numpy as np

from database import connect
from model_files import FILES, ROOT, verified

log = logging.getLogger(__name__)
DIMENSIONS = 384
WINDOW = 192
OVERLAP = 32
BATCH = 8
_model_lock = threading.Lock()


class ModelUnavailable(Exception):
    pass


class Encoder:
    def __init__(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer

        if not all(verified(ROOT / name, checksum) for name, (_, checksum) in FILES.items()):
            raise ModelUnavailable()
        self.tokenizer = Tokenizer.from_file(str(ROOT / "tokenizer.json"))
        # The exported tokenizer defaults to a fixed 128 tokens. Chunk before padding.
        self.tokenizer.no_truncation()
        self.tokenizer.no_padding()
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = ort.InferenceSession(str(ROOT / "model.onnx"), sess_options=options,
                                            providers=["CPUExecutionProvider"])

    def tokens(self, text):
        return self.tokenizer.encode(text, add_special_tokens=False)

    def passages(self, note):
        meta = " ".join([note["title"], *note["tags"], note["source_url"] or ""])
        prefix = self.tokens(meta).ids[:60]
        body = self.tokens(note["body"])
        ids, offsets = body.ids, body.offsets
        start = 0
        while True:
            end = min(start + WINDOW, len(ids))
            content = note["body"][offsets[start][0]:offsets[end-1][1]] if ids else ""
            yield content, prefix + ids[start:end]
            if end == len(ids):
                return
            start = end - OVERLAP

    def encode(self, sequences):
        # MiniLM uses BERT's CLS, SEP and zero padding. Pool only unmasked positions.
        width = max(map(len, sequences)) + 2
        ids = np.zeros((len(sequences), width), dtype=np.int64)
        mask = np.zeros_like(ids)
        for i, seq in enumerate(sequences):
            ids[i, :len(seq)+2] = [101, *seq, 102]
            mask[i, :len(seq)+2] = 1
        states = self.session.run(None, {"input_ids": ids, "attention_mask": mask,
                                         "token_type_ids": np.zeros_like(ids)})[0]
        pooled = (states * mask[:, :, None].astype(np.float32)).sum(axis=1)
        norms = np.linalg.norm(pooled, axis=1, keepdims=True)
        if pooled.shape[1] != DIMENSIONS or not np.isfinite(norms).all() or (norms == 0).any():
            raise ModelUnavailable()
        # Normalizing the sum has the same direction as normalizing the mean.
        return (pooled / norms).tolist()

    def query(self, text):
        return self.encode([self.tokens(text).ids[:254]])[0]


@cache
def _load():
    return Encoder()


def encoder():
    with _model_lock:
        try:
            return _load()
        except Exception as exc:
            raise ModelUnavailable() from exc


def publish(db, job, passages):
    with db.transaction():
        # Lock in the same order as edits. Never attach old text to a newer item.
        db.execute("SELECT id FROM notes WHERE id=%s FOR UPDATE", (job["note_id"],))
        current = db.execute("""DELETE FROM embedding_queue WHERE note_id=%s AND ticket=%s
                                RETURNING note_id""", (job["note_id"], job["ticket"])).fetchone()
        if not current:
            return False
        with db.cursor() as cur:
            cur.executemany("""INSERT INTO passages(note_id,position,content,embedding)
                               VALUES (%s,%s,%s,%s::real[])""",
                            [(job["note_id"], i, text, vector)
                             for i, (text, vector) in enumerate(passages)])
        return True


def process_batch(db):
    # Inference happens outside the transaction. Duplicate computation across
    # processes is harmless because publishing consumes the exact ticket once.
    with db.transaction():
        jobs = db.execute("""SELECT q.ticket,q.note_id,n.title,n.body,n.tags,n.source_url
                             FROM embedding_queue q JOIN notes n ON n.id=q.note_id
                             WHERE available_at<=now() ORDER BY q.ticket LIMIT %s""",
                          (BATCH,)).fetchall()
    if not jobs:
        return 0
    try:
        model = encoder()
        pending = [(j, text, tokens) for j, job in enumerate(jobs)
                   for text, tokens in model.passages(job)]
        output = [[] for _ in jobs]
        for start in range(0, len(pending), BATCH):
            chunk = pending[start:start+BATCH]
            vectors = model.encode([seq for _, _, seq in chunk])
            for (j, text, _), vector in zip(chunk, vectors, strict=True):
                output[j].append((text, vector))
        for job, passages in zip(jobs, output, strict=True):
            publish(db, job, passages)
    except Exception:
        with db.transaction():
            db.execute("""UPDATE embedding_queue SET available_at=now()+interval '30 seconds'
                          WHERE ticket=ANY(%s)""", ([job["ticket"] for job in jobs],))
        raise
    return len(jobs)


def work(url, stop, heartbeat):
    while not stop.is_set():
        try:
            encoder()
            with connect(url) as db:
                db.autocommit = True
                while not stop.is_set():
                    processed = process_batch(db)
                    heartbeat()
                    if not processed:
                        stop.wait(1.5)
        except ModelUnavailable:
            log.warning("Semantic search unavailable. Verify files with python model_files.py")
            stop.wait(60)
        except Exception as exc:
            log.warning("Embedding worker will retry after %s", type(exc).__name__)
            stop.wait(3)
