"""Orchestrator: a scene bundle -> ``objects.json`` (Vaidehi's output, contract §7).

Pipeline per scene::

    scene.json + cameras.json + frames/ + depth/
        -> detect + segment each frame        (detect.py; SAM 3 or fallback)
        -> export masks/<frameId>.json         (masks.py; frame id + image dims)
        -> project each mask to 3D, reject      (project.py)
        -> merge repeated sightings             (merge.py)
        -> assign stable ids, aliases, approach (objects_store.py)
        -> simple relations (near:entrance ...) (relations.py)
        -> objects.json  (manual corrections preserved across re-runs)

Run on the bundled synthetic scenes (no SAM, no capture needed)::

    python build_objects.py --selftest
    python build_objects.py --scene-dir <bundle> --config ../config/objects.config.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from detect import build_detector, export_frame_masks          # noqa: E402
from depth_io import read_depth_png                             # noqa: E402
from geometry import Camera                                     # noqa: E402
from masks import FrameMasks                                    # noqa: E402
from merge import merge_observations                            # noqa: E402
from nav_hints import compute_nav_hints, write_nav_hints        # noqa: E402
from objects_store import (SceneObject, finalize_objects,       # noqa: E402
                           read_objects, write_objects)
from project import project_mask                                # noqa: E402
from relations import compute_relations                         # noqa: E402


def load_config(path: str | None) -> dict:
    if path and os.path.exists(path):
        with open(path) as f:
            return json.load(f)
    default = os.path.join(os.path.dirname(__file__), "..", "config", "objects.config.json")
    with open(default) as f:
        return json.load(f)


def _camera_from_json(c: dict) -> Camera:
    k = c["intrinsics"]
    w, h = c["imageSize"]
    return Camera(c["frameId"], k["fx"], k["fy"], k["cx"], k["cy"], w, h,
                  tuple(c["qvec"]), tuple(c["tvec"]), tuple(k.get("dist", ())))


def build_objects(scene_dir: str, config: dict, write_masks: bool = True,
                  verbose: bool = False) -> dict:
    with open(os.path.join(scene_dir, "scene.json")) as f:
        scene = json.load(f)
    with open(os.path.join(scene_dir, "cameras.json")) as f:
        cameras = json.load(f)["cameras"]

    categories = config["categories"]
    detector = build_detector(categories, config.get("detector", {}))
    proj_cfg = config.get("projection", {})
    scene_quat = scene.get("transform", {}).get("quaternion")   # [x,y,z,w] or None
    floor_y = scene.get("_synthetic", {}).get("floorY",
                                              scene.get("bounds", {}).get("min", [0, 0, 0])[1])

    masks_dir = os.path.join(scene_dir, "masks")
    if write_masks:
        os.makedirs(masks_dir, exist_ok=True)

    observations = []
    cam_centres: dict[str, list[float]] = {}
    stats = {"frames": 0, "detections": 0, "observations": 0,
             "rejected_points": {"invalid_depth": 0, "range": 0, "edge": 0, "outlier3d": 0}}

    for c in cameras:
        cam = _camera_from_json(c)
        cam_centres[cam.frame_id] = [float(x) for x in cam.center]
        frame_path = os.path.join(scene_dir, "frames", f"{cam.frame_id}.jpg")
        depth_path = os.path.join(scene_dir, "depth", f"{cam.frame_id}.png")
        if not (os.path.exists(frame_path) and os.path.exists(depth_path)):
            continue
        img = np.asarray(Image.open(frame_path).convert("RGB"))
        depth = read_depth_png(depth_path)
        dets = detector.detect(img)
        stats["frames"] += 1
        stats["detections"] += len(dets)

        if write_masks:
            fm = export_frame_masks(dets, cam.frame_id,
                                    (cam.width, cam.height), detector.name)
            fm.save(os.path.join(masks_dir, f"{cam.frame_id}.json"))

        preprocess = c.get("preprocess")
        for inst in dets:
            obs = project_mask(inst.mask, depth, cam, proj_cfg, preprocess, scene_quat)
            if obs is None:
                continue
            obs.label = inst.label
            obs.score = inst.score
            observations.append(obs)
            for k in stats["rejected_points"]:
                stats["rejected_points"][k] += obs.reject_counts.get(k, 0)

    stats["observations"] = len(observations)

    candidates = merge_observations(observations, config.get("merge", {}))
    obj_cfg = config.get("objects", {})
    existing = None
    objects_path = os.path.join(scene_dir, "objects.json")
    if os.path.exists(objects_path):
        try:
            existing = read_objects(objects_path)
        except Exception:
            existing = None
    objects = finalize_objects(
        candidates, config.get("aliases", {}), cam_centres, floor_y,
        existing=existing,
        stable_match_m=float(obj_cfg.get("stable_match_m", 0.8)),
        approach_dist=float(obj_cfg.get("approach_dist_m", 0.8)))

    compute_relations(objects, config.get("relations", {}),
                      landmarks=config.get("landmarks", {}),
                      landmark_labels=config.get("landmarkLabels", {}))

    write_objects(objects, objects_path, meta={
        "scene": scene.get("id"), "detector": detector.name,
        "frames": stats["frames"], "nObjects": len(objects)})

    # Navigation hints for Amartya's navmap (obstacles + doorways + floor).
    coord = scene.get("coordinateSystem", "y-up-right-handed")
    hints = compute_nav_hints(objects, config.get("navigation"), coord_system=coord)
    nav_path = os.path.join(scene_dir, "nav_hints.json")
    write_nav_hints(hints, nav_path)

    if verbose:
        print(json.dumps(stats, indent=2))
        print(f"-> {objects_path}  ({len(objects)} objects)")
        print(f"-> {nav_path}  ({len(hints['obstacles'])} obstacles, "
              f"{len(hints['doorways'])} doorways, floor y={hints['floor']['y']})")
    return {"objects_path": objects_path, "objects": objects, "stats": stats,
            "nav_hints": hints, "nav_hints_path": nav_path}


# --------------------------------------------------------------------------- #
# Self-test: synthetic scene -> full pipeline -> assert against ground truth
# --------------------------------------------------------------------------- #
def _selftest() -> None:
    import tempfile
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "synth"))
    from make_synthetic_scene import build_synthetic_scene

    config = load_config(None)
    with tempfile.TemporaryDirectory() as tmp:
        scene_dir = os.path.join(tmp, "room")
        os.makedirs(scene_dir)
        build_synthetic_scene(scene_dir, "room", "room")
        res = build_objects(scene_dir, config, verbose=False)
        objects = res["objects"]
        labels = sorted(o.label for o in objects)
        gt = json.load(open(os.path.join(scene_dir, "objects_gt.json")))["objects"]
        gt_labels = sorted({g["label"] for g in gt})

        # every ground-truth category must be found
        assert set(gt_labels).issubset(set(labels)), f"missing: {set(gt_labels) - set(labels)}"
        # marker of each found object must land near the true centre
        for g in gt:
            matches = [o for o in objects if o.label == g["label"]]
            near = [o for o in matches
                    if np.linalg.norm(o.marker - np.array(g["marker"])) < 0.6]
            assert near, f"{g['label']} marker off: {[o.marker.tolist() for o in matches]}"
        # a door exists => chair near it should carry near:entrance
        chairs = [o for o in objects if o.label == "chair"]
        assert any("near:entrance" in o.relations for o in chairs), \
            [o.relations for o in chairs]
        # navigation hints emitted: a passable door + grounded furniture + floor~0
        hints = res["nav_hints"]
        assert os.path.exists(res["nav_hints_path"])
        assert abs(hints["floor"]["y"]) < 0.2, hints["floor"]
        assert any(d["passable"] for d in hints["doorways"]), hints["doorways"]
        assert any(o["grounded"] for o in hints["obstacles"]), hints["obstacles"]

        # masks were exported with frame id + dims
        mfiles = os.listdir(os.path.join(scene_dir, "masks"))
        assert mfiles, "no masks exported"
        fm = FrameMasks.load(os.path.join(scene_dir, "masks", mfiles[0]))
        assert fm.image_size == (320, 240) and fm.frame_id

        # idempotent + manual preservation across a second run
        chair = chairs[0]
        chair_id = chair.id
        objs = read_objects(res["objects_path"])
        tgt = next(o for o in objs if o.id == chair_id)
        tgt.label = "armchair"; tgt.manual_fields = ["label"]
        write_objects(objs, res["objects_path"])
        res2 = build_objects(scene_dir, config, verbose=False)
        kept = next((o for o in res2["objects"] if o.id == chair_id), None)
        assert kept is not None and kept.label == "armchair", "manual label not preserved"
    print("build_objects: OK")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scene-dir", help="scene bundle directory")
    ap.add_argument("--config", help="objects.config.json (default: objects/config/...)")
    ap.add_argument("--no-masks", action="store_true", help="skip writing masks/")
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        _selftest(); return
    if not args.scene_dir:
        ap.error("--scene-dir is required")
    build_objects(args.scene_dir, load_config(args.config),
                  write_masks=not args.no_masks, verbose=True)


if __name__ == "__main__":
    main()
