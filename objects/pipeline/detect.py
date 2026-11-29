"""Detection + segmentation: produce labelled masks for a frame.

Two backends behind one interface:

* :class:`Sam3Detector` — the real detector. Promptable with the project's five
  category names; needs the SAM 3 weights + torch (imports are lazy and guarded,
  so importing this module never requires them). When the checkpoint or package
  is missing it raises a clear error and the pipeline falls back.

* :class:`FallbackDetector` — dependency-free. It segments the project's
  **color-keyed** frames (each category rendered in a known flat colour by the
  synthetic scene generator, and a reasonable stand-in for masks exported from an
  external tool) using connected components. This is what makes the whole layer
  runnable and self-testable with no model weights.

Both emit :class:`masks.MaskInstance` objects, so ``build_objects`` / mask export
don't care which ran. ``build_detector(cfg)`` picks SAM 3 when it is configured
and importable, else the fallback.
"""
from __future__ import annotations

from typing import Any

import numpy as np

from masks import FrameMasks, MaskInstance, connected_components

# Shared category -> RGB palette. The synthetic generator paints objects with
# these colours and the fallback detector keys off them. Keep in sync.
PALETTE: dict[str, tuple[int, int, int]] = {
    "chair":   (220, 50, 50),
    "table":   (50, 160, 220),
    "door":    (240, 200, 40),
    "monitor": (60, 200, 90),
    "plant":   (150, 70, 200),
}
BACKGROUND_RGB = (30, 30, 30)


class Detector:
    """Interface: map an RGB frame to a list of MaskInstance."""

    name = "base"

    def detect(self, image_rgb: np.ndarray) -> list[MaskInstance]:  # pragma: no cover
        raise NotImplementedError


# --------------------------------------------------------------------------- #
# Fallback: color-keyed connected components
# --------------------------------------------------------------------------- #
class FallbackDetector(Detector):
    name = "fallback"

    def __init__(self, categories: list[str], min_area_px: int = 60,
                 color_tol: int = 40):
        self.categories = categories
        self.min_area_px = int(min_area_px)
        self.color_tol = int(color_tol)

    def detect(self, image_rgb: np.ndarray) -> list[MaskInstance]:
        img = np.asarray(image_rgb)[:, :, :3].astype(np.int32)
        h, w = img.shape[:2]
        out: list[MaskInstance] = []
        mid = 0
        for label in self.categories:
            color = PALETTE.get(label)
            if color is None:
                continue
            dist = np.abs(img - np.array(color, dtype=np.int32)).sum(axis=2)
            hit = dist <= self.color_tol
            if not hit.any():
                continue
            comp, n = connected_components(hit)
            for ci in range(1, n + 1):
                m = comp == ci
                area = int(m.sum())
                if area < self.min_area_px:
                    continue
                # score: how cleanly the region matches the colour, plus a mild
                # area term — bounded to (0,1]. Deterministic, no model.
                mean_dist = float(dist[m].mean())
                color_score = max(0.0, 1.0 - mean_dist / (self.color_tol + 1e-6))
                area_score = min(1.0, area / (0.02 * h * w))
                score = float(np.clip(0.4 + 0.4 * color_score + 0.2 * area_score, 0, 1))
                out.append(MaskInstance(mid, label, score, m))
                mid += 1
        return out


# --------------------------------------------------------------------------- #
# SAM 3 backend (lazy, guarded)
# --------------------------------------------------------------------------- #
class Sam3Detector(Detector):
    """Promptable SAM 3 detector. Imports torch / SAM lazily.

    Expected config (``detector.sam3``)::

        {"checkpoint": "/path/sam3.pt", "model_type": "sam3_hiera_l",
         "device": "cuda", "prompts": {"chair": "a chair", ...}}

    This wraps the text-promptable concept-segmentation entry point; the exact
    class name differs between SAM releases, so the import is tried against a few
    known module paths and a clear error is raised if none resolve.
    """
    name = "sam3"

    def __init__(self, categories: list[str], cfg: dict[str, Any]):
        self.categories = categories
        self.cfg = cfg
        self.prompts = cfg.get("prompts") or {c: c for c in categories}
        self.min_score = float(cfg.get("min_score", 0.3))
        self._model = None

    @staticmethod
    def available(cfg: dict[str, Any]) -> bool:
        """True only if a checkpoint is configured and torch is importable."""
        if not cfg.get("checkpoint"):
            return False
        try:
            import importlib.util
            return importlib.util.find_spec("torch") is not None
        except Exception:
            return False

    def _load(self):
        if self._model is not None:
            return
        import torch  # noqa: F401
        ckpt = self.cfg["checkpoint"]
        model = None
        errors = []
        for modpath, builder in (
            ("sam3", "build_sam3"),
            ("segment_anything_3", "build_sam3"),
            ("sam2.build_sam", "build_sam2"),
        ):
            try:
                mod = __import__(modpath, fromlist=[builder])
                model = getattr(mod, builder)(self.cfg.get("model_type"), ckpt)
                break
            except Exception as e:  # keep trying the next known entry point
                errors.append(f"{modpath}.{builder}: {e}")
        if model is None:
            raise RuntimeError(
                "Could not construct a SAM 3 model. Install SAM 3 and set "
                "detector.sam3.checkpoint. Tried:\n  " + "\n  ".join(errors))
        self._model = model

    def detect(self, image_rgb: np.ndarray) -> list[MaskInstance]:
        self._load()
        img = np.asarray(image_rgb)[:, :, :3]
        out: list[MaskInstance] = []
        mid = 0
        for label in self.categories:
            prompt = self.prompts.get(label, label)
            # The concept API returns (masks, scores) for the text prompt.
            masks, scores = self._model.predict_concept(img, prompt)  # type: ignore[attr-defined]
            for m, s in zip(masks, scores):
                s = float(s)
                if s < self.min_score:
                    continue
                out.append(MaskInstance(mid, label, s, np.asarray(m, dtype=bool)))
                mid += 1
        return out


def build_detector(categories: list[str], cfg: dict[str, Any]) -> Detector:
    """Pick SAM 3 if configured+importable, else the fallback detector."""
    backend = (cfg.get("backend") or "auto").lower()
    sam_cfg = cfg.get("sam3", {})
    if backend in ("sam3", "auto") and Sam3Detector.available(sam_cfg):
        return Sam3Detector(categories, {**sam_cfg, "min_score": cfg.get("min_score", 0.3)})
    if backend == "sam3":
        raise RuntimeError(
            "detector.backend=sam3 but SAM 3 is unavailable "
            "(set detector.sam3.checkpoint and install torch + SAM 3).")
    return FallbackDetector(categories,
                            min_area_px=int(cfg.get("min_area_px", 60)),
                            color_tol=int(cfg.get("color_tol", 40)))


def export_frame_masks(detections: list[MaskInstance], frame_id: str,
                       image_size: tuple[int, int], detector_name: str) -> FrameMasks:
    """Wrap detections with the frame id + image dimensions for on-disk export."""
    return FrameMasks(frame_id, image_size, detector_name, detections)


def _selftest() -> None:
    cats = list(PALETTE.keys())
    img = np.zeros((60, 80, 3), dtype=np.uint8)
    img[:, :] = BACKGROUND_RGB
    img[5:20, 5:25] = PALETTE["chair"]       # one chair blob
    img[30:50, 40:70] = PALETTE["table"]     # one table blob
    img[5:15, 60:70] = PALETTE["plant"]      # one plant blob
    det = build_detector(cats, {"backend": "fallback"})
    assert isinstance(det, FallbackDetector)
    res = det.detect(img)
    found = sorted({d.label for d in res})
    assert found == ["chair", "plant", "table"], found
    for d in res:
        assert 0.0 < d.score <= 1.0
    # SAM 3 must be reported unavailable without a checkpoint, and 'sam3' must raise
    assert not Sam3Detector.available({})
    try:
        build_detector(cats, {"backend": "sam3", "sam3": {}})
        raise AssertionError("expected RuntimeError for unavailable sam3")
    except RuntimeError:
        pass
    print("detect: OK")


if __name__ == "__main__":
    _selftest()
