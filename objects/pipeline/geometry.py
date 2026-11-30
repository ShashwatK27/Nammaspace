"""Camera + 3D geometry for the object layer.

Conventions (match the Round-2 scene contract and reconstruction/pipeline):
  * Camera pose in ``cameras.json`` is ``qvec = (qw, qx, qy, qz)`` and
    ``tvec = (tx, ty, tz)``, giving **world -> camera**:  X_cam = R @ X_world + t
    with R = quat_to_rotmat(qvec). (Same order COLMAP / colmap_io.py use.)
  * Camera frame is OpenCV pinhole: +X right, +Y down, +Z forward (into scene);
    a pixel's depth is its camera-space Z in metres.
  * The stored scene is right-handed, Y-up, metres. ``scene.json.transform``
    carries a *display* up-correction as a three.js quaternion ``[x, y, z, w]``;
    projected points are rotated by it so objects.json lives in the same frame
    the viewer renders (and the frame Amartya's navmap uses).

Everything here is numpy; no SAM / torch needed.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence

import numpy as np


# --------------------------------------------------------------------------- #
# Quaternions
# --------------------------------------------------------------------------- #
def quat_to_rotmat(qvec: Sequence[float]) -> np.ndarray:
    """(qw, qx, qy, qz) -> 3x3 rotation matrix (world->cam, COLMAP order)."""
    w, x, y, z = (float(v) for v in qvec)
    n = np.sqrt(w * w + x * x + y * y + z * z) or 1.0
    w, x, y, z = w / n, x / n, y / n, z / n
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w),     2 * (x * z + y * w)],
        [2 * (x * y + z * w),     1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w),     2 * (y * z + x * w),     1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)


def rotmat_to_quat_wxyz(R: np.ndarray) -> list[float]:
    """3x3 rotation -> (qw, qx, qy, qz). Inverse of quat_to_rotmat."""
    R = np.asarray(R, dtype=np.float64)
    tr = R[0, 0] + R[1, 1] + R[2, 2]
    if tr > 0:
        s = np.sqrt(tr + 1.0) * 2
        w = 0.25 * s
        x = (R[2, 1] - R[1, 2]) / s
        y = (R[0, 2] - R[2, 0]) / s
        z = (R[1, 0] - R[0, 1]) / s
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = np.sqrt(1.0 + R[0, 0] - R[1, 1] - R[2, 2]) * 2
        w = (R[2, 1] - R[1, 2]) / s
        x = 0.25 * s
        y = (R[0, 1] + R[1, 0]) / s
        z = (R[0, 2] + R[2, 0]) / s
    elif R[1, 1] > R[2, 2]:
        s = np.sqrt(1.0 + R[1, 1] - R[0, 0] - R[2, 2]) * 2
        w = (R[0, 2] - R[2, 0]) / s
        x = (R[0, 1] + R[1, 0]) / s
        y = 0.25 * s
        z = (R[1, 2] + R[2, 1]) / s
    else:
        s = np.sqrt(1.0 + R[2, 2] - R[0, 0] - R[1, 1]) * 2
        w = (R[1, 0] - R[0, 1]) / s
        x = (R[0, 2] + R[2, 0]) / s
        y = (R[1, 2] + R[2, 1]) / s
        z = 0.25 * s
    return [float(w), float(x), float(y), float(z)]


def rotate_points_quat_xyzw(points: np.ndarray, q_xyzw: Sequence[float]) -> np.ndarray:
    """Rotate Nx3 ``points`` by a three.js-order quaternion ``[x, y, z, w]``.

    Used to apply ``scene.json.transform.quaternion`` (the viewer's up-axis
    correction) to projected points. Identity quaternion returns points as-is.
    """
    x, y, z, w = (float(v) for v in q_xyzw)
    n = np.sqrt(x * x + y * y + z * z + w * w) or 1.0
    x, y, z, w = x / n, y / n, z / n, w / n
    R = np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w),     2 * (x * z + y * w)],
        [2 * (x * y + z * w),     1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w),     2 * (y * z + x * w),     1 - 2 * (x * x + y * y)],
    ], dtype=np.float64)
    pts = np.asarray(points, dtype=np.float64)
    return pts @ R.T


# --------------------------------------------------------------------------- #
# Camera model
# --------------------------------------------------------------------------- #
@dataclass
class Camera:
    """A posed pinhole camera for one registered frame."""
    frame_id: str
    fx: float
    fy: float
    cx: float
    cy: float
    width: int
    height: int
    qvec: tuple[float, float, float, float]   # (qw,qx,qy,qz) world->cam
    tvec: tuple[float, float, float]
    dist: tuple[float, ...] = ()              # OPENCV distortion (unused in projection)

    @property
    def K(self) -> np.ndarray:
        return np.array([[self.fx, 0, self.cx],
                         [0, self.fy, self.cy],
                         [0, 0, 1]], dtype=np.float64)

    @property
    def R(self) -> np.ndarray:
        return quat_to_rotmat(self.qvec)

    @property
    def t(self) -> np.ndarray:
        return np.asarray(self.tvec, dtype=np.float64)

    @property
    def center(self) -> np.ndarray:
        """Camera centre in world coords:  C = -R^T t."""
        return -self.R.T @ self.t


def unproject(cam: Camera, uv: np.ndarray, depth_m: np.ndarray) -> np.ndarray:
    """Back-project pixels to **world** points.

    ``uv`` is (N,2) float pixel coords in the intrinsics frame; ``depth_m`` is
    (N,) metric depth (camera-space Z). Returns (N,3) world points.
    """
    uv = np.asarray(uv, dtype=np.float64).reshape(-1, 2)
    d = np.asarray(depth_m, dtype=np.float64).reshape(-1)
    x = (uv[:, 0] - cam.cx) / cam.fx
    y = (uv[:, 1] - cam.cy) / cam.fy
    cam_pts = np.stack([x * d, y * d, d], axis=1)          # (N,3) camera frame
    world = (cam.R.T @ (cam_pts - cam.t).T).T              # X_w = R^T (X_c - t)
    return world


def project(cam: Camera, world_pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Project world points into the image. Returns (uv (N,2), depth (N,)).

    Points behind the camera get depth <= 0; callers filter those.
    """
    w = np.asarray(world_pts, dtype=np.float64).reshape(-1, 3)
    cam_pts = (cam.R @ w.T).T + cam.t                      # X_c = R X_w + t
    z = cam_pts[:, 2]
    safe = np.where(np.abs(z) < 1e-9, 1e-9, z)
    u = cam.fx * cam_pts[:, 0] / safe + cam.cx
    v = cam.fy * cam_pts[:, 1] / safe + cam.cy
    return np.stack([u, v], axis=1), z


# --------------------------------------------------------------------------- #
# Axis-aligned boxes
# --------------------------------------------------------------------------- #
def aabb_of(points: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    p = np.asarray(points, dtype=np.float64).reshape(-1, 3)
    return p.min(axis=0), p.max(axis=0)


def aabb_iou(a_min, a_max, b_min, b_max) -> float:
    """3D intersection-over-union of two axis-aligned boxes."""
    a_min, a_max = np.asarray(a_min), np.asarray(a_max)
    b_min, b_max = np.asarray(b_min), np.asarray(b_max)
    lo = np.maximum(a_min, b_min)
    hi = np.minimum(a_max, b_max)
    inter_dims = np.clip(hi - lo, 0, None)
    inter = float(np.prod(inter_dims))
    va = float(np.prod(np.clip(a_max - a_min, 0, None)))
    vb = float(np.prod(np.clip(b_max - b_min, 0, None)))
    union = va + vb - inter
    return inter / union if union > 1e-12 else 0.0


# --------------------------------------------------------------------------- #
# Self-test
# --------------------------------------------------------------------------- #
def _selftest() -> None:
    rng = np.random.default_rng(0)
    # Round-trip: a random pose, random world points in front of the camera,
    # project then unproject must recover the originals.
    for _ in range(50):
        q = rng.normal(size=4)
        q /= np.linalg.norm(q)
        cam = Camera("f0", fx=600, fy=600, cx=320, cy=240, width=640, height=480,
                     qvec=tuple(q), tvec=tuple(rng.normal(scale=0.5, size=3)))
        pts = rng.normal(size=(20, 3))
        uv, z = project(cam, pts)
        front = z > 0.05
        rec = unproject(cam, uv[front], z[front])
        assert np.allclose(rec, pts[front], atol=1e-6), "project/unproject mismatch"

    # quat <-> rotmat round trip
    for _ in range(50):
        q = rng.normal(size=4); q /= np.linalg.norm(q)
        if q[0] < 0:
            q = -q
        R = quat_to_rotmat(q)
        q2 = np.array(rotmat_to_quat_wxyz(R))
        if q2[0] < 0:
            q2 = -q2
        assert np.allclose(q, q2, atol=1e-6), "quat round trip"

    # identity scene-transform leaves points unchanged
    pts = rng.normal(size=(10, 3))
    assert np.allclose(rotate_points_quat_xyzw(pts, [0, 0, 0, 1]), pts)

    # IoU sanity
    assert abs(aabb_iou([0, 0, 0], [1, 1, 1], [0, 0, 0], [1, 1, 1]) - 1.0) < 1e-9
    assert aabb_iou([0, 0, 0], [1, 1, 1], [2, 2, 2], [3, 3, 3]) == 0.0
    print("geometry: OK")


if __name__ == "__main__":
    _selftest()
