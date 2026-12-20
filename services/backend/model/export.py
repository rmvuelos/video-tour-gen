"""Build-time only (stage `model-export`): turns the verified downloads into /opt/model artifacts.

    python export.py <download dir> <out dir>

Copies the vision tower and the preprocessor config, writes MANIFEST.json with the sha256 of each
artifact, and precomputes text_embeddings.npy: per type,
the mean of the L2-normalised embeddings of its 3 prompts, normalised again (float32, TYPES order).
"""

import hashlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from prompts import NOUNS, TEMPLATES
from tokenizers import Tokenizer

MAX_LEN = 64  # SigLIP2 text length; the last token is pooled, so padding must be exact


def _unit(x: np.ndarray) -> np.ndarray:
    return x / np.linalg.norm(x, axis=-1, keepdims=True)


def text_embeddings(src: Path) -> np.ndarray:
    tok = Tokenizer.from_file(str(src / "tokenizer.json"))
    sess = ort.InferenceSession(
        str(src / "onnx/text_model.onnx"), providers=["CPUExecutionProvider"]
    )
    rows = []
    for noun in NOUNS.values():
        ids = [tok.encode(t.format(noun)).ids for t in TEMPLATES]
        assert all(len(i) == MAX_LEN for i in ids), "tokenizer.json must pad to 64"
        (emb,) = sess.run(["pooler_output"], {"input_ids": np.array(ids, dtype=np.int64)})
        rows.append(_unit(_unit(emb).mean(axis=0)))
    return np.stack(rows).astype(np.float32)


def main(src: Path, out: Path) -> None:
    manifest = json.loads((Path(__file__).parent / "MANIFEST.json").read_text())
    out.mkdir(parents=True, exist_ok=True)
    np.save(out / "text_embeddings.npy", text_embeddings(src))
    shutil.copy(src / "preprocessor_config.json", out)
    shutil.copy(src / manifest["runtime"], out)
    # The runtime checks every artifact against this copy, which the image keeps read-only.
    artifacts = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(out.iterdir())}
    (out / "MANIFEST.json").write_text(json.dumps({**manifest, "artifacts": artifacts}, indent=2))
    print("exported", sorted(artifacts))


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
