"""Read/write per-frame metric depth as 16-bit PNG in millimetres.

Matches the scene contract:  ``depth/<frameId>.png`` is a 16-bit single-channel
PNG where each pixel is depth in **millimetres** (0 = no/invalid depth). We load
it as float metres; 0 stays as NaN so projection can reject it.
"""
from __future__ import annotations

import numpy as np
from PIL import Image

MM_PER_M = 1000.0


def read_depth_png(path: str) -> np.ndarray:
    """Load a 16-bit mm PNG as float **metres**; invalid (0) pixels become NaN."""
    img = Image.open(path)
    arr = np.asarray(img)
    if arr.dtype != np.uint16:
        # Tolerate 8-bit or float PNGs, but warn via dtype promotion.
        arr = arr.astype(np.float64)
    mm = arr.astype(np.float64)
    depth = mm / MM_PER_M
    depth[mm <= 0] = np.nan
    return depth


def write_depth_png(depth_m: np.ndarray, path: str) -> None:
    """Save float-metre depth as a 16-bit mm PNG (NaN/<=0 -> 0 = invalid)."""
    d = np.asarray(depth_m, dtype=np.float64).copy()
    d[~np.isfinite(d)] = 0.0
    mm = np.clip(np.round(d * MM_PER_M), 0, 65535).astype(np.uint16)
    Image.fromarray(mm, mode="I;16").save(path)


def _selftest() -> None:
    import os
    import tempfile
    rng = np.random.default_rng(1)
    d = rng.uniform(0.3, 8.0, size=(32, 40))
    d[0, 0] = np.nan           # invalid pixel must survive the round trip
    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "f0.png")
        write_depth_png(d, p)
        back = read_depth_png(p)
    assert np.isnan(back[0, 0]), "invalid pixel not preserved"
    good = np.isfinite(back) & np.isfinite(d)
    # 16-bit mm quantisation -> ~1mm tolerance
    assert np.max(np.abs(back[good] - d[good])) < 2e-3, "depth round trip error"
    print("depth_io: OK")


if __name__ == "__main__":
    _selftest()
