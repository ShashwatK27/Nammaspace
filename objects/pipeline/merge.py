"""Merge repeated per-frame observations into candidate objects.

A real object is seen from several frames; each sighting is one
:class:`project.Observation`. We merge sightings that (a) share a label and
(b) overlap in 3D — either their AABBs have IoU above ``iou3d_threshold`` or
their centroids are within ``centroid_merge_m``. Merging is greedy with
union-find so a chain of overlapping sightings collapses to one object.

Confidence combines detector score with how often the object was seen:

    confidence = mean_score * (0.5 + 0.5 * min(n_obs / obs_saturation, 1))

so a thing seen once at score 0.8 scores lower than the same thing confirmed
across four frames. Points from all merged sightings are pooled, a final robust
AABB is fit, and the pooled centroid becomes the marker seed.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

import numpy as np

from geometry import aabb_iou, aabb_of
from project import Observation


@dataclass
class CandidateObject:
    label: str
    confidence: float
    aabb_min: np.ndarray
    aabb_max: np.ndarray
    marker: np.ndarray                       # object position (pooled centroid)
    source_frames: list[str]
    n_observations: int
    mean_score: float
    points: np.ndarray = field(repr=False)


def _robust_aabb(points: np.ndarray, pct: float = 2.0) -> tuple[np.ndarray, np.ndarray]:
    """AABB from the ``pct``..``100-pct`` percentile per axis (drops stragglers)."""
    p = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    lo = np.percentile(p, pct, axis=0)
    hi = np.percentile(p, 100 - pct, axis=0)
    return lo, hi


def merge_observations(observations: list[Observation], cfg: dict[str, Any]) -> list[CandidateObject]:
    iou_thr = float(cfg.get("iou3d_threshold", 0.15))
    cen_thr = float(cfg.get("centroid_merge_m", 0.6))
    min_obs = int(cfg.get("min_observations", 1))
    obs_sat = float(cfg.get("obs_saturation", 4))

    # group indices by label
    by_label: dict[str, list[int]] = {}
    for i, o in enumerate(observations):
        by_label.setdefault(o.label, []).append(i)

    candidates: list[CandidateObject] = []
    for label, idxs in by_label.items():
        n = len(idxs)
        parent = list(range(n))

        def find(a: int) -> int:
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        def union(a: int, b: int) -> None:
            ra, rb = find(a), find(b)
            if ra != rb:
                parent[rb] = ra

        for a in range(n):
            oa = observations[idxs[a]]
            for b in range(a + 1, n):
                ob = observations[idxs[b]]
                iou = aabb_iou(oa.aabb_min, oa.aabb_max, ob.aabb_min, ob.aabb_max)
                cdist = float(np.linalg.norm(oa.centroid - ob.centroid))
                if iou >= iou_thr or cdist <= cen_thr:
                    union(a, b)

        groups: dict[int, list[int]] = {}
        for a in range(n):
            groups.setdefault(find(a), []).append(idxs[a])

        for members in groups.values():
            obs = [observations[i] for i in members]
            pts = np.concatenate([o.points for o in obs], axis=0)
            scores = np.array([o.score for o in obs], dtype=np.float64)
            frames = sorted({o.frame_id for o in obs})
            n_obs = len(frames)
            if n_obs < min_obs:
                continue
            mean_score = float(scores.mean())
            conf = float(np.clip(
                mean_score * (0.5 + 0.5 * min(n_obs / obs_sat, 1.0)), 0, 1))
            lo, hi = _robust_aabb(pts)
            candidates.append(CandidateObject(
                label=label, confidence=conf, aabb_min=lo, aabb_max=hi,
                marker=pts.mean(axis=0), source_frames=frames,
                n_observations=n_obs, mean_score=mean_score, points=pts))

    candidates.sort(key=lambda c: c.confidence, reverse=True)
    return candidates


def _mk_obs(label, score, frame, centre, half=0.3, npts=200, seed=0):
    rng = np.random.default_rng(seed)
    pts = np.asarray(centre, float) + rng.uniform(-half, half, size=(npts, 3))
    lo, hi = aabb_of(pts)
    return Observation(frame, label, score, pts, pts.mean(axis=0), lo, hi,
                       npts, npts, {})


def _selftest() -> None:
    cfg = {"iou3d_threshold": 0.1, "centroid_merge_m": 0.5, "min_observations": 1,
           "obs_saturation": 4}
    # two sightings of the same chair (close) + one distinct table far away
    obs = [
        _mk_obs("chair", 0.8, "f1", [0, 0, 0], seed=1),
        _mk_obs("chair", 0.9, "f2", [0.1, 0.0, 0.05], seed=2),
        _mk_obs("table", 0.7, "f1", [5, 0, 0], seed=3),
    ]
    cands = merge_observations(obs, cfg)
    labels = sorted(c.label for c in cands)
    assert labels == ["chair", "table"], labels
    chair = next(c for c in cands if c.label == "chair")
    assert chair.n_observations == 2, chair.n_observations
    # 2 frames at mean score 0.85 -> 0.85*(0.5+0.5*2/4)=0.85*0.75
    assert abs(chair.confidence - 0.85 * 0.75) < 1e-6, chair.confidence

    # two chairs far apart must NOT merge
    obs2 = [_mk_obs("chair", 0.8, "f1", [0, 0, 0], seed=4),
            _mk_obs("chair", 0.8, "f2", [3, 0, 0], seed=5)]
    assert len({id(c) for c in merge_observations(obs2, cfg)}) == 2
    assert len(merge_observations(obs2, cfg)) == 2

    # min_observations filter
    cfg2 = dict(cfg, min_observations=2)
    assert all(c.n_observations >= 2 for c in merge_observations(obs, cfg2))
    print("merge: OK")


if __name__ == "__main__":
    _selftest()
