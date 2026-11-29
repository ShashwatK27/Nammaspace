"""Simple spatial relations between objects and named landmarks.

Two relation kinds, both horizontal-distance based (metres, Y-up so distance is
over X/Z) and deliberately simple — richer relations are out of scope here:

* ``near:<landmark>``  e.g. ``near:entrance``. Landmark positions come from
  ``config.landmarks`` (a world point), or, when a landmark is left null, from a
  detected object of the matching label (``entrance`` -> a ``door`` object).
* ``near:<objId>``     another object within ``near_threshold_m``.

Relations are written onto each :class:`objects_store.SceneObject`. A relation in
an object's ``manualFields`` would be preserved, but by default relations are AI
suggestions and fully regenerated each run.
"""
from __future__ import annotations

from typing import Any

import numpy as np

from objects_store import SceneObject


def _horizontal(a: np.ndarray, b: np.ndarray) -> float:
    a = np.asarray(a, float); b = np.asarray(b, float)
    return float(np.hypot(a[0] - b[0], a[2] - b[2]))


def resolve_landmarks(objects: list[SceneObject], landmarks: dict[str, Any],
                      label_for: dict[str, str]) -> dict[str, tuple[np.ndarray, str | None]]:
    """Resolve landmark name -> (world point, backing object id or None).

    Explicit coords in ``landmarks`` win (no backing object); otherwise a landmark
    backed by a label (``label_for``, e.g. {"entrance": "door"}) takes the
    highest-confidence object of that label, and that object's id is returned so
    it isn't reported as ``near`` itself.
    """
    resolved: dict[str, tuple[np.ndarray, str | None]] = {}
    for name, pos in landmarks.items():
        if pos:
            resolved[name] = (np.asarray(pos, float), None)
            continue
        label = label_for.get(name, name)
        cands = [o for o in objects if o.label == label]
        if cands:
            best = max(cands, key=lambda o: o.confidence)
            resolved[name] = (np.asarray(best.marker, float), best.id)
    return resolved


def compute_relations(objects: list[SceneObject], cfg: dict[str, Any],
                      landmarks: dict[str, Any] | None = None,
                      landmark_labels: dict[str, str] | None = None) -> None:
    """Fill each object's ``relations`` in place (preserving manual ones)."""
    thr = float(cfg.get("near_threshold_m", 1.5))
    landmarks = landmarks or {}
    landmark_labels = landmark_labels or {"entrance": "door"}
    lm = resolve_landmarks(objects, landmarks, landmark_labels)

    for o in objects:
        if "relations" in o.manual_fields:
            continue
        rels: list[str] = []
        for name, (pt, backing_id) in lm.items():
            if o.id == backing_id:          # the object that *is* the landmark
                continue
            if _horizontal(o.marker, pt) <= thr:
                rels.append(f"near:{name}")
        for other in objects:
            if other.id == o.id:
                continue
            if _horizontal(o.marker, other.marker) <= thr:
                rels.append(f"near:{other.id}")
        # stable order, de-duplicated
        o.relations = sorted(dict.fromkeys(rels))


def _mk(id_, label, marker, conf=0.8):
    return SceneObject(id=id_, label=label, aliases=[], confidence=conf,
                       aabb_min=np.array(marker) - 0.2, aabb_max=np.array(marker) + 0.2,
                       marker=np.array(marker, float), approach_point=np.array(marker, float),
                       source_frames=["f1"])


def _selftest() -> None:
    door = _mk("obj_001", "door", [0, 0.5, 0], conf=0.95)
    chair = _mk("obj_002", "chair", [1.0, 0.5, 0.0])      # 1.0 m from door
    table = _mk("obj_003", "table", [5.0, 0.5, 0.0])      # far
    objs = [door, chair, table]
    compute_relations(objs, {"near_threshold_m": 1.5}, landmarks={"entrance": None})
    assert "near:entrance" in chair.relations, chair.relations
    assert "near:obj_001" in chair.relations
    assert "near:entrance" not in table.relations, table.relations
    assert table.relations == [], table.relations

    # explicit landmark coordinate overrides the door-backed one
    compute_relations(objs, {"near_threshold_m": 1.5},
                      landmarks={"entrance": [5.0, 0.5, 0.0]})
    assert "near:entrance" in table.relations
    assert "near:entrance" not in chair.relations

    # manual relations are preserved
    chair.relations = ["near:custom"]
    chair.manual_fields = ["relations"]
    compute_relations(objs, {"near_threshold_m": 1.5}, landmarks={"entrance": None})
    assert chair.relations == ["near:custom"]
    print("relations: OK")


if __name__ == "__main__":
    _selftest()
