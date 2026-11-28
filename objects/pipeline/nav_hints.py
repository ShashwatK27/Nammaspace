"""Object-layer -> navigation hints for Amartya's navmap.

Turns ``objects.json`` into obstacle + doorway hints and a floor-height estimate,
so the occupancy grid can be stamped from *observed* geometry rather than from the
reconstruction bounds (which are not walkable boundaries). This is a **hint**
producer, not the navmap: navigation still owns the grid, player-radius inflation,
and the "unknown space stays blocked" rule (contract §8).

Inputs are already-metric (contract §3); **this stage never re-applies scale** —
it only reads extents and reports them. Output (``nav_hints.json``)::

    {
      "schema": "nammaspace/nav-hints@1",
      "coordinateSystem": "y-up-right-handed", "units": "m",
      "floor": { "y": 0.0, "estimatedFrom": "object-bases",
                 "nSamples": 5, "spread": 0.02, "confidence": 0.9 },
      "obstacles": [{
        "id": "obj_003", "label": "chair",
        "footprint": { "min": [x, z], "max": [x, z] },   // horizontal, on the floor plane
        "heightRange": [yMin, yMax],
        "grounded": true,                                 // base within clearance of floor
        "confidence": 0.70 }],
      "doorways": [{
        "id": "obj_005", "label": "door",
        "span": { "min": [x, z], "max": [x, z] },
        "center": [x, z], "width": 0.90, "openingAxis": "x",
        "passable": true,                                 // width >= 2*playerRadius
        "approachPoints": [[x, z]],
        "confidence": 0.63 }]
    }

Footprints/spans are horizontal (X,Z) AABBs; navigation inflates by ``playerRadius``.
``heightRange`` + ``grounded`` let it decide clearance (e.g. ignore a sign above
head height, keep a table that reaches the floor).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from dataclasses import dataclass
from typing import Any

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from objects_store import SceneObject, read_objects          # noqa: E402

DEFAULT_NAV_CFG = {
    "obstacleLabels": ["chair", "table", "monitor", "plant"],
    "doorwayLabels": ["door"],
    "groundedClearanceM": 0.2,
    "minConfidence": 0.3,
    "playerRadius": 0.25,
}


@dataclass
class FloorEstimate:
    y: float
    n_samples: int
    spread: float
    confidence: float

    def to_json(self) -> dict[str, Any]:
        return {"y": round(self.y, 4), "estimatedFrom": "object-bases",
                "nSamples": self.n_samples, "spread": round(self.spread, 4),
                "confidence": round(self.confidence, 3)}


def estimate_floor(objects: list[SceneObject], grounded_labels: set[str]) -> FloorEstimate:
    """Floor height from object bases.

    Objects rest on the floor, so the lowest cluster of AABM-min-y values marks it.
    Uses the **median of the lower half** of the bases (robust to elevated items
    like a monitor on a table, and to a single spuriously low base). Spread of that
    lower half gives a confidence (tight cluster -> confident).
    """
    bases = sorted(float(o.aabb_min[1]) for o in objects
                   if o.label in grounded_labels)
    if not bases:
        return FloorEstimate(0.0, 0, 0.0, 0.0)
    k = max(1, len(bases) // 2)
    low = bases[:k]
    y = float(np.median(low))
    spread = float(np.std(low)) if len(low) > 1 else 0.0
    confidence = float(np.clip(1.0 - spread / 0.3, 0.2, 1.0))
    return FloorEstimate(y, len(bases), spread, confidence)


def _footprint(o: SceneObject) -> dict[str, list[float]]:
    return {"min": [round(float(o.aabb_min[0]), 4), round(float(o.aabb_min[2]), 4)],
            "max": [round(float(o.aabb_max[0]), 4), round(float(o.aabb_max[2]), 4)]}


def compute_nav_hints(objects: list[SceneObject], nav_cfg: dict[str, Any] | None = None,
                      coord_system: str = "y-up-right-handed") -> dict[str, Any]:
    cfg = {**DEFAULT_NAV_CFG, **(nav_cfg or {})}
    obstacle_labels = set(cfg["obstacleLabels"])
    doorway_labels = set(cfg["doorwayLabels"])
    min_conf = float(cfg["minConfidence"])
    clearance = float(cfg["groundedClearanceM"])
    player_r = float(cfg["playerRadius"])

    floor = estimate_floor(objects, obstacle_labels | doorway_labels)

    obstacles = []
    doorways = []
    for o in objects:
        if o.confidence < min_conf:
            continue
        if o.label in doorway_labels:
            dx = float(o.aabb_max[0] - o.aabb_min[0])
            dz = float(o.aabb_max[2] - o.aabb_min[2])
            width = max(dx, dz)                      # the opening span
            opening_axis = "x" if dx >= dz else "z"
            doorways.append({
                "id": o.id, "label": o.label,
                "span": _footprint(o),
                "center": [round(float(o.marker[0]), 4), round(float(o.marker[2]), 4)],
                "width": round(width, 4), "openingAxis": opening_axis,
                "passable": bool(width >= 2 * player_r),
                "approachPoints": [[round(float(o.approach_point[0]), 4),
                                    round(float(o.approach_point[2]), 4)]],
                "confidence": round(float(o.confidence), 4),
            })
        elif o.label in obstacle_labels:
            grounded = bool(o.aabb_min[1] <= floor.y + clearance)
            obstacles.append({
                "id": o.id, "label": o.label,
                "footprint": _footprint(o),
                "heightRange": [round(float(o.aabb_min[1]), 4), round(float(o.aabb_max[1]), 4)],
                "grounded": grounded,
                "confidence": round(float(o.confidence), 4),
            })

    return {
        "schema": "nammaspace/nav-hints@1",
        "coordinateSystem": coord_system, "units": "m",
        "note": "Hints only; navigation owns the grid, playerRadius inflation, and "
                "unknown-space-blocked. Coordinates are already metric; not re-scaled.",
        "playerRadius": player_r,
        "floor": floor.to_json(),
        "obstacles": obstacles,
        "doorways": doorways,
    }


def write_nav_hints(hints: dict[str, Any], path: str) -> None:
    with open(path, "w") as f:
        json.dump(hints, f, indent=2)


# --------------------------------------------------------------------------- #
# Optional top-down debug image (PIL only) — a supporting image for review
# --------------------------------------------------------------------------- #
def render_topdown(hints: dict[str, Any], path: str, bounds=None, px_per_m=60, pad_m=0.6):
    """Draw a top-down (X right, Z down) map: obstacle footprints + doorways.

    Helps the navigation review ("floor limits, furniture and doorways") without
    opening the 3D viewer. Uses Pillow only.
    """
    from PIL import Image, ImageDraw
    foot = []
    for o in hints["obstacles"]:
        foot.append((o["footprint"]["min"], o["footprint"]["max"]))
    for d in hints["doorways"]:
        foot.append((d["span"]["min"], d["span"]["max"]))
    if bounds is None:
        if not foot:
            bounds = ([-1, -1], [1, 1])
        else:
            xs = [p[0] for mn, mx in foot for p in (mn, mx)]
            zs = [p[1] for mn, mx in foot for p in (mn, mx)]
            bounds = ([min(xs) - pad_m, min(zs) - pad_m],
                      [max(xs) + pad_m, max(zs) + pad_m])
    (minx, minz), (maxx, maxz) = bounds
    W = max(64, int((maxx - minx) * px_per_m))
    H = max(64, int((maxz - minz) * px_per_m))
    img = Image.new("RGB", (W, H), (245, 245, 245))
    dr = ImageDraw.Draw(img)

    def to_px(x, z):
        return (int((x - minx) * px_per_m), int((z - minz) * px_per_m))

    # grid
    for gx in range(int(np.floor(minx)), int(np.ceil(maxx)) + 1):
        dr.line([to_px(gx, minz), to_px(gx, maxz)], fill=(225, 225, 225))
    for gz in range(int(np.floor(minz)), int(np.ceil(maxz)) + 1):
        dr.line([to_px(minx, gz), to_px(maxx, gz)], fill=(225, 225, 225))

    for o in hints["obstacles"]:
        mn, mx = o["footprint"]["min"], o["footprint"]["max"]
        p0, p1 = to_px(*mn), to_px(*mx)
        col = (200, 80, 80) if o["grounded"] else (200, 160, 160)
        dr.rectangle([min(p0[0], p1[0]), min(p0[1], p1[1]),
                      max(p0[0], p1[0]), max(p0[1], p1[1])], outline=col, width=2)
        dr.text((min(p0[0], p1[0]) + 2, min(p0[1], p1[1]) + 2), o["label"], fill=col)
    for d in hints["doorways"]:
        mn, mx = d["span"]["min"], d["span"]["max"]
        p0, p1 = to_px(*mn), to_px(*mx)
        col = (60, 140, 220) if d["passable"] else (150, 150, 150)
        dr.rectangle([min(p0[0], p1[0]), min(p0[1], p1[1]),
                      max(p0[0], p1[0]), max(p0[1], p1[1])], outline=col, width=3)
        ap = d["approachPoints"][0]
        apx = to_px(*ap)
        dr.ellipse([apx[0] - 3, apx[1] - 3, apx[0] + 3, apx[1] + 3], fill=(40, 180, 90))
        dr.text((min(p0[0], p1[0]) + 2, min(p0[1], p1[1]) + 2),
                f'{d["label"]} {d["width"]:.2f}m', fill=col)
    img.save(path)


def _selftest() -> None:
    import tempfile

    def mk(id_, label, amin, amax, conf, ap=None):
        amin = np.array(amin, float); amax = np.array(amax, float)
        marker = (amin + amax) / 2
        return SceneObject(id_, label, [], conf, amin, amax, marker,
                           np.array(ap if ap else marker, float), ["f1"])

    objs = [
        mk("obj_001", "door",    [-0.45, 0.0, -0.3], [0.45, 2.0, -0.15], 0.63,
           ap=[0.3, 0.0, -1.0]),
        mk("obj_002", "chair",   [0.9, 0.0, 0.2],   [1.5, 1.0, 0.8], 0.70),
        mk("obj_003", "table",   [1.8, 0.0, 1.0],   [3.2, 0.8, 1.9], 0.64),
        mk("obj_004", "monitor", [2.2, 0.86, 1.9],  [2.8, 1.25, 2.0], 0.77),  # elevated
        mk("obj_005", "plant",   [-1.6, 0.0, 0.8],  [-1.3, 1.2, 1.2], 0.20),  # low conf
    ]
    hints = compute_nav_hints(objs)

    # floor from bases: door/chair/table/plant base ~0, monitor ~0.86 -> floor ~0
    assert abs(hints["floor"]["y"]) < 0.05, hints["floor"]
    assert hints["floor"]["confidence"] > 0.8

    # low-confidence plant dropped (minConfidence 0.3)
    obs_ids = {o["id"] for o in hints["obstacles"]}
    assert "obj_005" not in obs_ids, "low-confidence obstacle not filtered"
    assert {"obj_002", "obj_003", "obj_004"} == obs_ids, obs_ids

    # monitor is elevated -> not grounded; chair/table grounded
    monitor = next(o for o in hints["obstacles"] if o["id"] == "obj_004")
    chair = next(o for o in hints["obstacles"] if o["id"] == "obj_002")
    assert monitor["grounded"] is False and chair["grounded"] is True

    # doorway: width ~0.9 (x span) >= 0.5 -> passable; opening axis x; approach kept
    assert len(hints["doorways"]) == 1
    dw = hints["doorways"][0]
    assert abs(dw["width"] - 0.9) < 1e-6 and dw["passable"] and dw["openingAxis"] == "x"
    assert dw["approachPoints"] == [[0.3, -1.0]]

    # a too-narrow door is impassable
    narrow = compute_nav_hints([mk("d", "door", [0, 0, 0], [0.4, 2, 0.1], 0.9)])
    assert narrow["doorways"][0]["passable"] is False

    with tempfile.TemporaryDirectory() as tmp:
        p = os.path.join(tmp, "nav_hints.json")
        write_nav_hints(hints, p)
        assert json.load(open(p))["schema"] == "nammaspace/nav-hints@1"
        png = os.path.join(tmp, "topdown.png")
        render_topdown(hints, png)
        assert os.path.getsize(png) > 0
    print("nav_hints: OK")


def main() -> None:
    ap = argparse.ArgumentParser(description="objects.json -> navigation hints")
    ap.add_argument("objects", nargs="?", help="path to objects.json")
    ap.add_argument("--out", help="nav_hints.json output (default: beside objects.json)")
    ap.add_argument("--render", help="also write a top-down debug PNG here")
    ap.add_argument("--config", help="objects.config.json (for the 'navigation' block)")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        _selftest(); return
    if not args.objects:
        ap.error("path to objects.json is required (or pass --selftest)")
    nav_cfg = None
    if args.config and os.path.exists(args.config):
        nav_cfg = json.load(open(args.config)).get("navigation")
    objects = read_objects(args.objects)
    hints = compute_nav_hints(objects, nav_cfg)
    out = args.out or os.path.join(os.path.dirname(args.objects) or ".", "nav_hints.json")
    write_nav_hints(hints, out)
    print(f"-> {out}  ({len(hints['obstacles'])} obstacles, "
          f"{len(hints['doorways'])} doorways, floor y={hints['floor']['y']})")
    if args.render:
        render_topdown(hints, args.render)
        print(f"-> {args.render}")


if __name__ == "__main__":
    main()
