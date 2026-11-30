"""Project a 2D mask + metric depth + camera pose into 3D, rejecting unreliable
points, and summarise each detection as a single 3D **observation**.

Rejection stages (all configurable, see config/objects.config.json ``projection``):
  1. mask erosion            — drop boundary pixels that bleed onto other surfaces
  2. invalid depth           — NaN / <= 0 (no depth)
  3. depth range             — closer than ``depth_min_m`` or beyond ``depth_max_m``
  4. depth-edge / gradient   — pixels whose local depth jump exceeds ``edge_grad_drop_mm``
                               (mask straddling a depth discontinuity => mixed surfaces)
  5. 3D statistical outliers — points > ``outlier_std`` robust-sigmas from the
                               median (removes stragglers before the AABB is fit)

An observation that keeps too few points (``min_points``) is dropped as unreliable.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import numpy as np

from geometry import Camera, aabb_of, unproject


@dataclass
class Observation:
    """One detection, projected to world space."""
    frame_id: str
    label: str
    score: float
    points: np.ndarray                 # (M,3) kept world points
    centroid: np.ndarray               # (3,)
    aabb_min: np.ndarray               # (3,)
    aabb_max: np.ndarray               # (3,)
    n_input: int                       # mask pixels before rejection
    n_kept: int                        # points after rejection
    reject_counts: dict[str, int]


def map_processed_to_intrinsics(uv: np.ndarray, preprocess: dict[str, Any] | None) -> np.ndarray:
    """Map pixels in the processed/detection frame to the intrinsics frame.

    ``preprocess`` = {"scale": s, "cropXY": [cx, cy]} means the processed frame was
    produced by cropping (cx,cy) off the intrinsics frame then scaling by s, so the
    inverse is ``uv_intrinsics = uv_processed / s + cropXY``. Identity if omitted.
    """
    if not preprocess:
        return np.asarray(uv, dtype=np.float64)
    s = float(preprocess.get("scale", 1.0)) or 1.0
    crop = np.asarray(preprocess.get("cropXY", [0.0, 0.0]), dtype=np.float64)
    return np.asarray(uv, dtype=np.float64) / s + crop


def _erode(mask: np.ndarray, iterations: int) -> np.ndarray:
    """Binary erosion (4-connectivity), numpy-only, no scipy."""
    m = np.asarray(mask, dtype=bool)
    for _ in range(max(0, iterations)):
        e = m.copy()
        e[1:, :] &= m[:-1, :]
        e[:-1, :] &= m[1:, :]
        e[:, 1:] &= m[:, :-1]
        e[:, :-1] &= m[:, 1:]
        # border pixels have missing neighbours -> treat as eroded away
        e[0, :] = False; e[-1, :] = False; e[:, 0] = False; e[:, -1] = False
        m = e
        if not m.any():
            break
    return m


def _depth_gradient_mag(depth_m: np.ndarray) -> np.ndarray:
    """Max abs difference to 4-neighbours, in metres (NaN-aware)."""
    d = depth_m
    g = np.zeros_like(d)
    def diff(a, b):
        r = np.abs(a - b)
        r[~np.isfinite(r)] = 0.0
        return r
    g[1:, :] = np.maximum(g[1:, :], diff(d[1:, :], d[:-1, :]))
    g[:-1, :] = np.maximum(g[:-1, :], diff(d[:-1, :], d[1:, :]))
    g[:, 1:] = np.maximum(g[:, 1:], diff(d[:, 1:], d[:, :-1]))
    g[:, :-1] = np.maximum(g[:, :-1], diff(d[:, :-1], d[:, 1:]))
    return g


def project_mask(mask: np.ndarray, depth_m: np.ndarray, cam: Camera,
                 cfg: dict[str, Any], preprocess: dict[str, Any] | None = None,
                 scene_quat_xyzw=None) -> Observation | None:
    """Project one mask to world; return an :class:`Observation` or None if unreliable.

    ``mask`` and ``depth_m`` are in the processed/intrinsics frame respectively.
    When they differ in size, the mask is assumed to be in the processed frame and
    pixel coords are mapped via ``preprocess`` before back-projection against the
    intrinsics. ``scene_quat_xyzw`` (optional) applies the scene up-correction.
    """
    from geometry import rotate_points_quat_xyzw

    m = np.asarray(mask, dtype=bool)
    reject = {"invalid_depth": 0, "range": 0, "edge": 0, "outlier3d": 0}
    n_input = int(m.sum())
    if n_input == 0:
        return None

    erode_it = int(cfg.get("erode_mask_px", 2))
    m_er = _erode(m, erode_it) if erode_it > 0 else m
    # Erosion assumes a reasonably solid mask; for thin/sparse masks it removes
    # too much, so fall back to the original rather than lose the detection.
    if m_er.sum() < 0.3 * max(1, n_input):
        m_er = m

    ys, xs = np.where(m_er)

    # depth-edge rejection (compute on full depth, sample at mask pixels)
    edge_thr_m = float(cfg.get("edge_grad_drop_mm", 150)) / 1000.0
    if edge_thr_m > 0 and depth_m.shape == m.shape:
        grad = _depth_gradient_mag(depth_m)
        edge_hit = grad[ys, xs] > edge_thr_m
        reject["edge"] = int(edge_hit.sum())
        keep = ~edge_hit
        ys, xs = ys[keep], xs[keep]

    if ys.size == 0:
        return None

    # sample depth at (intrinsics-frame) pixels
    d = depth_m[ys, xs]
    valid = np.isfinite(d)
    reject["invalid_depth"] = int((~valid).sum())
    ys, xs, d = ys[valid], xs[valid], d[valid]

    dmin = float(cfg.get("depth_min_m", 0.2))
    dmax = float(cfg.get("depth_max_m", 12.0))
    in_range = (d >= dmin) & (d <= dmax)
    reject["range"] = int((~in_range).sum())
    ys, xs, d = ys[in_range], xs[in_range], d[in_range]
    if ys.size == 0:
        return None

    # subsample for speed
    max_pts = int(cfg.get("max_points_per_mask", 2000))
    if ys.size > max_pts:
        sel = np.random.default_rng(0).choice(ys.size, max_pts, replace=False)
        ys, xs, d = ys[sel], xs[sel], d[sel]

    uv = np.stack([xs.astype(np.float64), ys.astype(np.float64)], axis=1)
    uv = map_processed_to_intrinsics(uv, preprocess)
    world = unproject(cam, uv, d)
    if scene_quat_xyzw is not None:
        world = rotate_points_quat_xyzw(world, scene_quat_xyzw)

    # 3D statistical outlier rejection (robust: median + MAD)
    n_std = float(cfg.get("outlier_std", 2.5))
    if n_std > 0 and world.shape[0] >= 8:
        med = np.median(world, axis=0)
        dist = np.linalg.norm(world - med, axis=1)
        mad = np.median(np.abs(dist - np.median(dist))) * 1.4826 + 1e-9
        keep = dist <= np.median(dist) + n_std * mad
        reject["outlier3d"] = int((~keep).sum())
        world = world[keep]

    min_pts = int(cfg.get("min_points", 10))
    if world.shape[0] < min_pts:
        return None

    lo, hi = aabb_of(world)
    return Observation(
        frame_id=cam.frame_id, label="", score=0.0, points=world,
        centroid=world.mean(axis=0), aabb_min=lo, aabb_max=hi,
        n_input=n_input, n_kept=int(world.shape[0]), reject_counts=reject)


def _selftest() -> None:
    from geometry import Camera, project as geo_project
    rng = np.random.default_rng(5)

    # Camera at the origin looking +Z. A flat 1m x 1m patch facing it at z=3m;
    # a single depth map sees exactly this surface, so the recovered centroid
    # should match the patch centre (a solid object would bias toward its front
    # face, which is physically correct but harder to assert on).
    cam = Camera("f0", fx=400, fy=400, cx=160, cy=120, width=320, height=240,
                 qvec=(1, 0, 0, 0), tvec=(0, 0, 0))
    patch = rng.uniform(-0.5, 0.5, size=(3000, 3))
    patch[:, 2] = 3.0                              # flat, 3m ahead (+Z)
    cube = patch
    uv, z = geo_project(cam, cube)
    u = np.round(uv[:, 0]).astype(int); v = np.round(uv[:, 1]).astype(int)
    ok = (u >= 0) & (u < 320) & (v >= 0) & (v < 240) & (z > 0)
    u, v, z = u[ok], v[ok], z[ok]

    depth = np.full((240, 320), np.nan)
    mask = np.zeros((240, 320), dtype=bool)
    # z-buffer nearest, splatting 3x3 so the mask is a filled blob (as a real
    # detector mask would be), not scattered single pixels.
    order = np.argsort(-z)
    u, v, z = u[order], v[order], z[order]
    for du in (-1, 0, 1):
        for dv in (-1, 0, 1):
            uu = np.clip(u + du, 0, 319); vv = np.clip(v + dv, 0, 239)
            closer = ~np.isfinite(depth[vv, uu]) | (z < depth[vv, uu])
            depth[vv[closer], uu[closer]] = z[closer]
            mask[vv, uu] = True

    cfg = {"erode_mask_px": 1, "depth_min_m": 0.2, "depth_max_m": 12.0,
           "edge_grad_drop_mm": 300, "outlier_std": 3.0, "min_points": 10,
           "max_points_per_mask": 5000}
    obs = project_mask(mask, depth, cam, cfg)
    assert obs is not None
    # world == camera here (identity pose), so centroid ~ (0,0,3)
    assert np.linalg.norm(obs.centroid - np.array([0, 0, 3.0])) < 0.1, obs.centroid
    size = obs.aabb_max - obs.aabb_min
    assert 0.7 < size[0] < 1.2 and 0.7 < size[1] < 1.2, size   # ~1m patch in x,y
    assert size[2] < 0.1, size                                 # flat in z

    # Inject an invalid-depth hole and a spurious far spike; both must be rejected
    # (the hole as invalid depth, the spike as an edge or out-of-range point).
    depth2 = depth.copy()
    depth2[v[0], u[0]] = np.nan
    depth2[v[1], u[1]] = 50.0
    obs2 = project_mask(mask, depth2, cam, cfg)
    assert obs2.reject_counts["invalid_depth"] >= 1, obs2.reject_counts
    assert obs2.reject_counts["edge"] + obs2.reject_counts["range"] >= 1, obs2.reject_counts

    # With edge rejection disabled, an out-of-range pixel is caught by the range
    # stage specifically.
    cfg_no_edge = dict(cfg, edge_grad_drop_mm=0)
    depth3 = depth.copy()
    depth3[v[2], u[2]] = 20.0          # beyond depth_max_m=12
    obs3 = project_mask(mask, depth3, cam, cfg_no_edge)
    assert obs3.reject_counts["range"] >= 1, obs3.reject_counts
    print("project: OK")


if __name__ == "__main__":
    _selftest()
