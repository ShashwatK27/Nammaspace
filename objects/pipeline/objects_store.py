"""The ``objects.json`` contract (§7 of the scene contract) + stable IDs,
approach points, aliases, and manual-correction preservation.

On-disk shape (exactly the contract, with an optional ``_meta`` provenance block
and an optional ``manualFields`` list per object that regeneration honours)::

    { "objects": [{
        "id": "obj_003", "label": "sofa", "aliases": ["couch"],
        "confidence": 0.86,
        "aabb": {"min":[x,y,z], "max":[x,y,z]},
        "marker": [x,y,z],
        "approachPoint": [x,y,z],
        "sourceFrames": ["f00017","f00042"],
        "relations": ["near:entrance"],
        "manualFields": [],            # fields a human edited; preserved on regen
        "_meta": {"nObservations": 2, "meanScore": 0.8}
      }] }

**Manual-correction rule (contract §7):** when AI suggestions are regenerated, a
new candidate is matched to an existing object by label + marker proximity, its
``id`` is reused, and any field named in the existing object's ``manualFields``
(e.g. a hand-fixed ``label`` or ``approachPoint``) is carried over untouched.
Existing objects flagged ``"manual": true`` that match no candidate are kept.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from merge import CandidateObject


@dataclass
class SceneObject:
    id: str
    label: str
    aliases: list[str]
    confidence: float
    aabb_min: np.ndarray
    aabb_max: np.ndarray
    marker: np.ndarray
    approach_point: np.ndarray
    source_frames: list[str]
    relations: list[str] = field(default_factory=list)
    manual_fields: list[str] = field(default_factory=list)
    meta: dict[str, Any] = field(default_factory=dict)

    def to_json(self) -> dict[str, Any]:
        def v3(a):
            return [round(float(x), 4) for x in np.asarray(a).reshape(3)]
        d = {
            "id": self.id,
            "label": self.label,
            "aliases": list(self.aliases),
            "confidence": round(float(self.confidence), 4),
            "aabb": {"min": v3(self.aabb_min), "max": v3(self.aabb_max)},
            "marker": v3(self.marker),
            "approachPoint": v3(self.approach_point),
            "sourceFrames": list(self.source_frames),
            "relations": list(self.relations),
        }
        if self.manual_fields:
            d["manualFields"] = list(self.manual_fields)
        if self.meta:
            d["_meta"] = self.meta
        return d

    @staticmethod
    def from_json(d: dict[str, Any]) -> "SceneObject":
        return SceneObject(
            id=d["id"], label=d["label"], aliases=d.get("aliases", []),
            confidence=d.get("confidence", 0.0),
            aabb_min=np.array(d["aabb"]["min"], float),
            aabb_max=np.array(d["aabb"]["max"], float),
            marker=np.array(d["marker"], float),
            approach_point=np.array(d.get("approachPoint", d["marker"]), float),
            source_frames=d.get("sourceFrames", []),
            relations=d.get("relations", []),
            manual_fields=d.get("manualFields", []),
            meta=d.get("_meta", {}))


def compute_approach_point(cand: CandidateObject, cameras: dict[str, Any],
                           floor_y: float, approach_dist: float = 0.8) -> np.ndarray:
    """A reachable spot to stand, distinct from the marker.

    Heuristic: step ``approach_dist`` metres from the object's near face toward the
    mean position of the cameras that observed it, dropped to floor height. This
    keeps the stand point in observed (hence likely free) space, never inside the
    object. Falls back to a horizontal offset if no camera centres are available.
    """
    marker = np.asarray(cand.marker, float)
    centres = []
    for fid in cand.source_frames:
        c = cameras.get(fid)
        if c is not None:
            centres.append(np.asarray(c, float))
    if centres:
        mean_cam = np.mean(centres, axis=0)
        direction = mean_cam - marker
        direction[1] = 0.0                      # stay horizontal
        norm = np.linalg.norm(direction)
        direction = direction / norm if norm > 1e-6 else np.array([1.0, 0.0, 0.0])
    else:
        direction = np.array([1.0, 0.0, 0.0])
    # start at the object's near face along that direction, then step out
    half = (cand.aabb_max - cand.aabb_min) / 2.0
    face = marker + direction * (abs(np.dot(direction, half)) )
    ap = face + direction * approach_dist
    ap[1] = floor_y
    return ap


def _next_id(existing_ids: set[str], used: set[str]) -> str:
    n = 1
    while True:
        cid = f"obj_{n:03d}"
        if cid not in existing_ids and cid not in used:
            return cid
        n += 1


def finalize_objects(candidates: list[CandidateObject], aliases_map: dict[str, list[str]],
                     cameras: dict[str, Any], floor_y: float,
                     existing: list[SceneObject] | None = None,
                     stable_match_m: float = 0.8,
                     approach_dist: float = 0.8) -> list[SceneObject]:
    """Turn merged candidates into contract objects: assign stable IDs, aliases
    and approach points, and preserve manual corrections from ``existing``."""
    existing = existing or []
    existing_ids = {o.id for o in existing}
    used_ids: set[str] = set()
    matched_existing: set[str] = set()
    out: list[SceneObject] = []

    for cand in candidates:
        # Match to an existing object by marker proximity. Prefer a same-label
        # match; allow a different-label match only when that object's label was
        # manually changed (locked), so a hand-fixed label survives regeneration.
        best = None
        best_key = None
        for o in existing:
            if o.id in matched_existing:
                continue
            d = float(np.linalg.norm(o.marker - cand.marker))
            if d > stable_match_m:
                continue
            same = o.label == cand.label
            if not same and "label" not in o.manual_fields:
                continue
            key = (0 if same else 1, d)        # same-label first, then nearest
            if best is None or key < best_key:
                best, best_key = o, key

        if best is not None:
            cid = best.id
            matched_existing.add(best.id)
        else:
            cid = _next_id(existing_ids, used_ids)
        used_ids.add(cid)

        aliases = sorted(set(aliases_map.get(cand.label, [])))
        approach = compute_approach_point(cand, cameras, floor_y, approach_dist)
        obj = SceneObject(
            id=cid, label=cand.label, aliases=aliases, confidence=cand.confidence,
            aabb_min=cand.aabb_min, aabb_max=cand.aabb_max, marker=cand.marker,
            approach_point=approach, source_frames=cand.source_frames,
            relations=[],
            meta={"nObservations": cand.n_observations,
                  "meanScore": round(cand.mean_score, 4)})

        # preserve human-edited fields from the matched existing object
        if best is not None and best.manual_fields:
            obj.manual_fields = list(best.manual_fields)
            for fld in best.manual_fields:
                if fld == "label":
                    obj.label = best.label
                    obj.aliases = sorted(set(aliases_map.get(best.label, [])))
                elif fld == "approachPoint":
                    obj.approach_point = best.approach_point
                elif fld == "marker":
                    obj.marker = best.marker
                elif fld == "aliases":
                    obj.aliases = list(best.aliases)
        out.append(obj)

    # keep fully-manual existing objects that matched no candidate
    for o in existing:
        if o.id not in matched_existing and ("manual" in o.manual_fields
                                             or getattr(o, "_manual_all", False)
                                             or o.meta.get("manual")):
            out.append(o)
    return out


def write_objects(objects: list[SceneObject], path: str, meta: dict[str, Any] | None = None) -> None:
    doc: dict[str, Any] = {"objects": [o.to_json() for o in objects]}
    if meta:
        doc["_meta"] = meta
    with open(path, "w") as f:
        json.dump(doc, f, indent=2)


def read_objects(path: str) -> list[SceneObject]:
    with open(path) as f:
        doc = json.load(f)
    return [SceneObject.from_json(o) for o in doc.get("objects", [])]


def _selftest() -> None:
    import os
    import tempfile
    from merge import _mk_obs, merge_observations

    obs = [_mk_obs("chair", 0.8, "f1", [0, 0.3, 0], seed=1),
           _mk_obs("chair", 0.9, "f2", [0.1, 0.3, 0.05], seed=2),
           _mk_obs("table", 0.7, "f3", [3, 0.4, 0], seed=3)]
    cands = merge_observations(obs, {"centroid_merge_m": 0.5, "iou3d_threshold": 0.1,
                                     "min_observations": 1, "obs_saturation": 4})
    cams = {"f1": [0, 1.5, 2], "f2": [0.2, 1.5, 2], "f3": [3, 1.5, 2]}
    aliases = {"chair": ["seat"], "table": ["desk"]}
    objs = finalize_objects(cands, aliases, cams, floor_y=0.0)
    assert {o.label for o in objs} == {"chair", "table"}
    chair = next(o for o in objs if o.label == "chair")
    # approach point must differ from marker and sit on the floor
    assert abs(chair.approach_point[1] - 0.0) < 1e-9
    assert np.linalg.norm(chair.approach_point - chair.marker) > 0.3
    assert chair.id.startswith("obj_")

    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "objects.json")
        write_objects(objs, p)
        reloaded = read_objects(p)
        assert len(reloaded) == len(objs)

        # --- manual preservation: user fixes chair -> stool, locks label ---
        chair_reloaded = next(o for o in reloaded if o.label == "chair")
        chair_reloaded.label = "stool"
        chair_reloaded.manual_fields = ["label", "approachPoint"]
        chair_reloaded.approach_point = np.array([9.0, 0.0, 9.0])
        # regenerate from the SAME candidates; chair stays 'stool' with its id + AP
        regen = finalize_objects(cands, aliases, cams, floor_y=0.0, existing=reloaded)
        kept = next(o for o in regen if o.id == chair_reloaded.id)
        assert kept.label == "stool", kept.label
        assert np.allclose(kept.approach_point, [9.0, 0.0, 9.0]), "manual AP lost"
    print("objects_store: OK")


if __name__ == "__main__":
    _selftest()
