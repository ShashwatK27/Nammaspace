"""Mask export format + helpers.

Every detection is exported with its **frame id** and **image dimensions** so the
mask can later be mapped back to the original pixels (via cameras.json
``preprocess``) and projected to 3D. Masks are stored column-major... no — we use
row-major RLE (COCO-style) over the processed-frame grid so the file stays small
and is trivial to reconstruct.

On-disk format (``masks/<frameId>.json``)::

    {
      "frameId": "f00017",
      "imageSize": [W, H],          # of the processed frame the mask is in
      "detector": "fallback|sam3",
      "instances": [
        {"maskId": 0, "label": "chair", "score": 0.91,
         "bbox": [x, y, w, h], "rle": {"size": [H, W], "counts": [...]}}
      ]
    }
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

import numpy as np


# --------------------------------------------------------------------------- #
# Binary-mask RLE (row-major, run lengths alternating starting with 0s)
# --------------------------------------------------------------------------- #
def encode_rle(mask: np.ndarray) -> dict[str, Any]:
    m = np.asarray(mask, dtype=bool)
    h, w = m.shape
    flat = m.reshape(-1).astype(np.int8)
    # run-length over the flat array; counts start with the count of 0s.
    counts: list[int] = []
    prev = 0
    run = 0
    for v in flat:
        if v == prev:
            run += 1
        else:
            counts.append(run)
            prev = v
            run = 1
    counts.append(run)
    return {"size": [int(h), int(w)], "counts": counts}


def decode_rle(rle: dict[str, Any]) -> np.ndarray:
    h, w = rle["size"]
    flat = np.zeros(h * w, dtype=bool)
    idx = 0
    val = False
    for c in rle["counts"]:
        if val:
            flat[idx:idx + c] = True
        idx += c
        val = not val
    return flat.reshape(h, w)


def bbox_of(mask: np.ndarray) -> list[int]:
    ys, xs = np.where(mask)
    if xs.size == 0:
        return [0, 0, 0, 0]
    x0, x1 = int(xs.min()), int(xs.max())
    y0, y1 = int(ys.min()), int(ys.max())
    return [x0, y0, x1 - x0 + 1, y1 - y0 + 1]


# --------------------------------------------------------------------------- #
# Records
# --------------------------------------------------------------------------- #
@dataclass
class MaskInstance:
    mask_id: int
    label: str
    score: float
    mask: np.ndarray = field(repr=False)        # bool HxW (processed frame)

    def to_json(self) -> dict[str, Any]:
        return {
            "maskId": self.mask_id,
            "label": self.label,
            "score": round(float(self.score), 4),
            "bbox": bbox_of(self.mask),
            "rle": encode_rle(self.mask),
        }


@dataclass
class FrameMasks:
    frame_id: str
    image_size: tuple[int, int]                 # (W, H) of the processed frame
    detector: str
    instances: list[MaskInstance]

    def to_json(self) -> dict[str, Any]:
        return {
            "frameId": self.frame_id,
            "imageSize": [int(self.image_size[0]), int(self.image_size[1])],
            "detector": self.detector,
            "instances": [i.to_json() for i in self.instances],
        }

    def save(self, path: str) -> None:
        with open(path, "w") as f:
            json.dump(self.to_json(), f, indent=2)

    @staticmethod
    def load(path: str) -> "FrameMasks":
        with open(path) as f:
            d = json.load(f)
        insts = []
        for it in d["instances"]:
            insts.append(MaskInstance(
                mask_id=it["maskId"], label=it["label"], score=it["score"],
                mask=decode_rle(it["rle"])))
        w, h = d["imageSize"]
        return FrameMasks(d["frameId"], (w, h), d.get("detector", "unknown"), insts)


# --------------------------------------------------------------------------- #
# Connected-component labelling (4-connectivity, numpy, no scipy)
# --------------------------------------------------------------------------- #
def connected_components(mask: np.ndarray) -> tuple[np.ndarray, int]:
    """Label 4-connected True regions. Returns (labels HxW int, n_components)."""
    m = np.asarray(mask, dtype=bool)
    h, w = m.shape
    labels = np.zeros((h, w), dtype=np.int32)
    parent: list[int] = [0]        # union-find; index 0 unused (= background)

    def find(a: int) -> int:
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)

    nxt = 1
    for y in range(h):
        row = m[y]
        for x in range(w):
            if not row[x]:
                continue
            up = labels[y - 1, x] if y > 0 else 0
            left = labels[y, x - 1] if x > 0 else 0
            if up and left:
                labels[y, x] = min(up, left)
                union(up, left)
            elif up:
                labels[y, x] = up
            elif left:
                labels[y, x] = left
            else:
                labels[y, x] = nxt
                parent.append(nxt)
                nxt += 1

    # second pass: flatten to root, then compact ids to 1..k
    remap: dict[int, int] = {}
    out = np.zeros_like(labels)
    k = 0
    nz = np.argwhere(labels > 0)
    for y, x in nz:
        r = find(int(labels[y, x]))
        if r not in remap:
            k += 1
            remap[r] = k
        out[y, x] = remap[r]
    return out, k


def _selftest() -> None:
    rng = np.random.default_rng(3)
    for _ in range(30):
        m = rng.random((20, 25)) > 0.5
        rle = encode_rle(m)
        assert np.array_equal(decode_rle(rle), m), "RLE round trip failed"

    # two separate blobs -> two components
    m = np.zeros((10, 10), dtype=bool)
    m[1:3, 1:3] = True
    m[6:9, 6:9] = True
    lab, n = connected_components(m)
    assert n == 2, f"expected 2 components, got {n}"
    assert lab[1, 1] != lab[7, 7]

    # one L-shaped blob -> one component
    m = np.zeros((10, 10), dtype=bool)
    m[2:8, 2] = True
    m[7, 2:8] = True
    _, n = connected_components(m)
    assert n == 1, f"expected 1 component, got {n}"

    fm = FrameMasks("f00001", (25, 20), "fallback",
                    [MaskInstance(0, "chair", 0.9, rng.random((20, 25)) > 0.6)])
    import os
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "m.json")
        fm.save(p)
        fm2 = FrameMasks.load(p)
    assert fm2.frame_id == "f00001" and fm2.image_size == (25, 20)
    assert np.array_equal(fm.instances[0].mask, fm2.instances[0].mask)
    print("masks: OK")


if __name__ == "__main__":
    _selftest()
