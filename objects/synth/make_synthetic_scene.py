"""Generate a synthetic NammaSpace scene bundle with known ground truth.

Writes a full, contract-shaped bundle so the object layer runs end to end with
**no SAM weights and no real capture**::

    scenes/<id>/
      scene.json          # schema v2 (identity transform; coords already metres)
      cameras.json        # posed OPENCV cameras (qvec world->cam, tvec)
      frames/<fid>.jpg     # colour-keyed frames (one flat colour per category)
      depth/<fid>.png      # 16-bit metric depth in millimetres
      objects_gt.json      # ground-truth objects, for eval/trial.py

The frames are colour-keyed to the detector palette so FallbackDetector can
segment them; depth is rendered consistently with the camera poses, so
projection recovers the true 3D boxes. The ``room2`` variant is deliberately
harder (depth noise, sparse coverage, a near-duplicate, a once-seen object) so
the second-scene trial produces real error numbers.

    python make_synthetic_scene.py --out <dir> --scene room --variant room
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "pipeline"))
from depth_io import write_depth_png           # noqa: E402
from detect import BACKGROUND_RGB, PALETTE      # noqa: E402
from geometry import Camera, project, rotmat_to_quat_wxyz  # noqa: E402


# --------------------------------------------------------------------------- #
# Ground-truth object definitions (world frame, Y-up, metres)
# --------------------------------------------------------------------------- #
def _box(label, center, size):
    c = np.asarray(center, float); h = np.asarray(size, float) / 2
    return {"label": label, "center": c, "size": np.asarray(size, float),
            "min": c - h, "max": c + h}


def gt_objects(variant: str) -> list[dict]:
    base = [
        _box("door",    [0.0, 1.00, -0.2], [0.9, 2.0, 0.15]),   # the entrance
        _box("chair",   [1.2, 0.50, 0.5],  [0.6, 1.0, 0.6]),
        _box("table",   [2.5, 0.40, 1.5],  [1.4, 0.8, 0.9]),
        _box("monitor", [2.5, 1.05, 1.95], [0.6, 0.4, 0.1]),    # on the table
        _box("plant",   [-1.5, 0.60, 1.0], [0.4, 1.2, 0.4]),
    ]
    if variant == "room2":
        base += [
            _box("chair", [1.7, 0.50, 0.6], [0.6, 1.0, 0.6]),   # 2nd chair, near 1st
            _box("plant", [3.6, 0.60, 0.2], [0.4, 1.2, 0.4]),   # far corner (once-seen)
        ]
    return base


def _surface_points(box: dict, n: int, rng) -> np.ndarray:
    """Sample ~n points on the 6 faces of an axis-aligned box."""
    lo, hi = box["min"], box["max"]
    pts = []
    per = max(1, n // 6)
    for axis in range(3):
        for side in (lo[axis], hi[axis]):
            p = rng.uniform(lo, hi, size=(per, 3))
            p[:, axis] = side
            pts.append(p)
    return np.concatenate(pts, axis=0)


# --------------------------------------------------------------------------- #
# Cameras
# --------------------------------------------------------------------------- #
def _look_at_camera(frame_id, C, target, fx, fy, W, H):
    C = np.asarray(C, float); target = np.asarray(target, float)
    up = np.array([0.0, 1.0, 0.0])
    f = target - C; f /= np.linalg.norm(f)                 # +Z forward
    x = np.cross(f, up); x /= np.linalg.norm(x)            # +X right
    y = np.cross(f, x)                                     # +Y down
    R_c2w = np.stack([x, y, f], axis=1)                    # columns are cam axes
    R_w2c = R_c2w.T
    q = rotmat_to_quat_wxyz(R_w2c)
    t = -R_w2c @ C
    return Camera(frame_id, fx, fy, W / 2, H / 2, W, H, tuple(q), tuple(t))


def make_cameras(variant: str, W=320, H=240, fx=300.0):
    center = np.array([1.0, 0.9, 1.0])
    n = 12 if variant != "room2" else 8
    radius = 4.2
    cams = []
    for i in range(n):
        ang = -0.9 + 1.8 * (i / (n - 1))          # arc in front of the room
        C = center + np.array([radius * np.sin(ang), 0.65, -radius * np.cos(ang)])
        cams.append(_look_at_camera(f"f{i:05d}", C, center + [0, -0.1, 0], fx, fx, W, H))
    return cams


# --------------------------------------------------------------------------- #
# Render one frame (colour-keyed RGB + metric depth)
# --------------------------------------------------------------------------- #
def render_frame(cam: Camera, boxes: list[dict], rng, depth_noise_m=0.0,
                 visible_labels=None):
    W, H = cam.width, cam.height
    depth = np.full((H, W), np.inf)
    color = np.zeros((H, W, 3), dtype=np.uint8)
    color[:, :] = BACKGROUND_RGB
    for box in boxes:
        if visible_labels is not None and box["label"] not in visible_labels:
            continue
        pts = _surface_points(box, 9000, rng)
        uv, z = project(cam, pts)
        u = np.round(uv[:, 0]).astype(int); v = np.round(uv[:, 1]).astype(int)
        ok = (z > 0.05) & (u >= 0) & (u < W) & (v >= 0) & (v < H)
        u, v, z = u[ok], v[ok], z[ok]
        rgb = PALETTE[box["label"]]
        # painter's z-buffer: nearest wins
        order = np.argsort(-z)
        u, v, z = u[order], v[order], z[order]
        for uu, vv, zz in zip(u, v, z):
            if zz < depth[vv, uu]:
                depth[vv, uu] = zz
                color[vv, uu] = rgb
    depth[~np.isfinite(depth)] = np.nan
    if depth_noise_m > 0:
        mask = np.isfinite(depth)
        depth[mask] += rng.normal(0, depth_noise_m, size=mask.sum())
    return color, depth


# --------------------------------------------------------------------------- #
# Bundle writer
# --------------------------------------------------------------------------- #
def build_synthetic_scene(out_dir: str, scene_id: str, variant: str, seed: int = 0):
    rng = np.random.default_rng(seed)
    boxes = gt_objects(variant)
    cams = make_cameras(variant)
    os.makedirs(os.path.join(out_dir, "frames"), exist_ok=True)
    os.makedirs(os.path.join(out_dir, "depth"), exist_ok=True)

    # room2: the far plant is visible from only the first camera; add depth noise
    depth_noise = 0.015 if variant == "room2" else 0.0

    cam_json = {"cameras": []}
    for i, cam in enumerate(cams):
        visible = None
        if variant == "room2":
            visible = {b["label"] for b in boxes}
            if i != 0:
                visible.discard("plant")          # the far plant: seen once only
        color, depth = render_frame(cam, boxes, rng, depth_noise, visible)
        Image.fromarray(color, "RGB").save(
            os.path.join(out_dir, "frames", f"{cam.frame_id}.jpg"), quality=95)
        write_depth_png(depth, os.path.join(out_dir, "depth", f"{cam.frame_id}.png"))
        cam_json["cameras"].append({
            "frameId": cam.frame_id, "model": "OPENCV",
            "intrinsics": {"fx": cam.fx, "fy": cam.fy, "cx": cam.cx, "cy": cam.cy,
                           "dist": [0, 0, 0, 0]},
            "imageSize": [cam.width, cam.height],
            "qvec": list(cam.qvec), "tvec": list(cam.t),
            "preprocess": {"srcSize": [cam.width, cam.height], "scale": 1.0,
                           "cropXY": [0, 0]},
        })

    with open(os.path.join(out_dir, "cameras.json"), "w") as f:
        json.dump(cam_json, f, indent=2)

    all_min = np.min([b["min"] for b in boxes], axis=0) - 1.0
    all_max = np.max([b["max"] for b in boxes], axis=0) + 1.0
    scene = {
        "id": scene_id, "schema": "nammaspace/scene@2",
        "coordinateSystem": "y-up-right-handed", "units": "m", "metricScale": 1.0,
        "transform": {"quaternion": [0, 0, 0, 1]},
        "bounds": {"min": [round(float(x), 3) for x in all_min],
                   "max": [round(float(x), 3) for x in all_max]},
        "spawn": {"position": [float(cams[0].center[0]), 0.0, float(cams[0].center[2])],
                  "yaw": 0.0},
        "player": {"eyeHeight": 1.6, "radius": 0.25, "walkSpeed": 1.4},
        "assets": {"splat": None, "cameras": "cameras.json", "depthDir": "depth/",
                   "framesDir": "frames/", "objects": "objects.json",
                   "navmap": "navmap.json"},
        "_synthetic": {"variant": variant, "seed": seed, "floorY": 0.0},
    }
    with open(os.path.join(out_dir, "scene.json"), "w") as f:
        json.dump(scene, f, indent=2)

    gt = {"objects": [{
        "label": b["label"],
        "aabb": {"min": [round(float(x), 4) for x in b["min"]],
                 "max": [round(float(x), 4) for x in b["max"]]},
        "marker": [round(float(x), 4) for x in b["center"]],
    } for b in boxes]}
    with open(os.path.join(out_dir, "objects_gt.json"), "w") as f:
        json.dump(gt, f, indent=2)

    return out_dir


def _selftest() -> None:
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        d = build_synthetic_scene(tmp, "t", "room")
        for name in ("scene.json", "cameras.json", "objects_gt.json"):
            assert os.path.exists(os.path.join(d, name)), name
        cams = json.load(open(os.path.join(d, "cameras.json")))["cameras"]
        assert len(cams) == 12
        # a rendered frame must contain several category colours (objects visible)
        from detect import FallbackDetector
        img = np.asarray(Image.open(os.path.join(d, "frames", cams[5]["frameId"] + ".jpg")))
        det = FallbackDetector(list(PALETTE.keys()))
        labels = {x.label for x in det.detect(img)}
        assert len(labels) >= 3, f"only saw {labels}"
    print("make_synthetic_scene: OK")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=False)
    ap.add_argument("--scene", default="room")
    ap.add_argument("--variant", default="room", choices=["room", "room2"])
    ap.add_argument("--seed", type=int, default=0)
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        _selftest(); return
    if not args.out:
        ap.error("--out is required")
    build_synthetic_scene(args.out, args.scene, args.variant, args.seed)
    print(f"wrote synthetic scene '{args.scene}' ({args.variant}) to {args.out}")


if __name__ == "__main__":
    main()
