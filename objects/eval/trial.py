"""Second-scene trial: score a produced ``objects.json`` against ground truth.

Records exactly the numbers the trial calls for — **label errors, missed objects,
duplicates, and correction effort** — plus false positives, by matching produced
objects to ground-truth objects on 3D overlap/proximity (label-agnostic), then
inspecting each match:

* **correct**        matched 1:1 with the right label
* **label error**    matched, but the predicted label is wrong
* **missed**         a GT object nothing matched
* **duplicate**      a GT object matched by >1 produced object (extra ones count)
* **false positive** a produced object matching no GT object

**Correction effort** estimates the manual edits to fix the map: one edit per
label error, missed object, extra duplicate, and false positive. Reported as a
raw count and normalised per GT object (0 = nothing to fix).

    python trial.py --scene-dir <bundle>          # uses objects.json + objects_gt.json
    python trial.py --pred objects.json --gt objects_gt.json --report report.json
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "pipeline"))
from geometry import aabb_iou                                   # noqa: E402


def _centroid(aabb):
    return (np.array(aabb["min"], float) + np.array(aabb["max"], float)) / 2.0


def match(pred: list[dict], gt: list[dict], match_dist=0.8, iou_thr=0.05):
    """Greedy produced->GT assignment on proximity/overlap (label-agnostic).

    Returns a list of (pred_index or None, gt_index or None) pairs covering every
    matched pair, plus unmatched predictions (gt=None) and unmatched GT (pred=None).
    """
    pairs = []
    for pi, p in enumerate(pred):
        pc = _centroid(p["aabb"])
        for gi, g in enumerate(gt):
            gc = _centroid(g["aabb"])
            dist = float(np.linalg.norm(pc - gc))
            iou = aabb_iou(p["aabb"]["min"], p["aabb"]["max"],
                           g["aabb"]["min"], g["aabb"]["max"])
            if dist <= match_dist or iou >= iou_thr:
                # score: prefer high IoU, then small distance
                pairs.append((iou, -dist, pi, gi))
    pairs.sort(reverse=True)

    matched_pred: dict[int, int] = {}
    gt_hits: dict[int, list[int]] = {gi: [] for gi in range(len(gt))}
    for _iou, _nd, pi, gi in pairs:
        if pi in matched_pred:
            continue
        matched_pred[pi] = gi
        gt_hits[gi].append(pi)
    return matched_pred, gt_hits


def evaluate(pred: list[dict], gt: list[dict], match_dist=0.8) -> dict:
    """Partition every GT and every prediction into disjoint buckets, so the
    counts don't double-count a duplicate as also 'correct'.

    Each GT's highest-IoU match is its *primary*; extra matches are duplicates.
      GT:   correct | label error | missed   (exactly one each)
      pred: correct | label error | duplicate | false positive  (exactly one each)
    """
    matched_pred, gt_hits = match(pred, gt, match_dist)

    correct = label_errors = 0
    label_error_items = []
    duplicates: dict[str, int] = {}
    missed = []
    for gi, hits in gt_hits.items():
        if not hits:
            missed.append(gt[gi]["label"])
            continue
        primary = hits[0]                       # highest-IoU assigned prediction
        if pred[primary]["label"] == gt[gi]["label"]:
            correct += 1
        else:
            label_errors += 1
            label_error_items.append(
                {"id": pred[primary].get("id"), "predicted": pred[primary]["label"],
                 "truth": gt[gi]["label"]})
        if len(hits) > 1:
            duplicates[gt[gi]["label"]] = duplicates.get(gt[gi]["label"], 0) + len(hits) - 1

    extra_dupes = sum(duplicates.values())
    false_positives = [pred[pi].get("id", pi) for pi in range(len(pred))
                       if pi not in matched_pred]

    correction_effort = len(missed) + label_errors + extra_dupes + len(false_positives)
    n_gt = max(1, len(gt))
    return {
        "nPredicted": len(pred),
        "nGroundTruth": len(gt),
        "correct": correct,
        "labelErrors": label_errors,
        "labelErrorDetails": label_error_items,
        "missed": missed,
        "nMissed": len(missed),
        "duplicates": duplicates,
        "nExtraDuplicates": extra_dupes,
        "falsePositives": false_positives,
        "nFalsePositives": len(false_positives),
        "correctionEffort": correction_effort,
        "correctionEffortPerObject": round(correction_effort / n_gt, 3),
        "recall": round(correct / n_gt, 3),
        "precision": round(correct / max(1, len(pred)), 3),
    }


def render_markdown(rep: dict, scene: str = "") -> str:
    lines = [f"# Second-scene trial{(' — ' + scene) if scene else ''}", "",
             "| metric | value |", "| --- | --- |",
             f"| ground-truth objects | {rep['nGroundTruth']} |",
             f"| produced objects | {rep['nPredicted']} |",
             f"| correct (label + position) | {rep['correct']} |",
             f"| label errors | {rep['labelErrors']} |",
             f"| missed objects | {rep['nMissed']} |",
             f"| duplicates (extra) | {rep['nExtraDuplicates']} |",
             f"| false positives | {rep['nFalsePositives']} |",
             f"| **correction effort (edits)** | **{rep['correctionEffort']}** |",
             f"| correction effort / object | {rep['correctionEffortPerObject']} |",
             f"| recall | {rep['recall']} |",
             f"| precision | {rep['precision']} |", ""]
    if rep["missed"]:
        lines.append(f"- Missed: {', '.join(rep['missed'])}")
    if rep["labelErrorDetails"]:
        for e in rep["labelErrorDetails"]:
            lines.append(f"- Label error: {e['id']} predicted **{e['predicted']}**, truth **{e['truth']}**")
    if rep["duplicates"]:
        lines.append(f"- Duplicates: {rep['duplicates']}")
    return "\n".join(lines) + "\n"


def _selftest() -> None:
    import tempfile
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "pipeline"))
    sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "synth"))
    from build_objects import build_objects, load_config
    from make_synthetic_scene import build_synthetic_scene

    # Hand-built case with one of each error type.
    gt = [
        {"label": "chair", "aabb": {"min": [0, 0, 0], "max": [1, 1, 1]}},
        {"label": "table", "aabb": {"min": [5, 0, 0], "max": [6, 1, 1]}},
        {"label": "door",  "aabb": {"min": [9, 0, 0], "max": [10, 1, 1]}},
    ]
    pred = [
        {"id": "o1", "label": "chair", "aabb": {"min": [0, 0, 0], "max": [1, 1, 1]}},   # correct
        {"id": "o2", "label": "desk",  "aabb": {"min": [5, 0, 0], "max": [6, 1, 1]}},   # label error
        {"id": "o3", "label": "chair", "aabb": {"min": [0.1, 0, 0], "max": [1.1, 1, 1]}},  # duplicate of chair
        {"id": "o4", "label": "plant", "aabb": {"min": [20, 0, 0], "max": [21, 1, 1]}},  # false positive
        # 'door' missed entirely
    ]
    rep = evaluate(pred, gt)
    assert rep["correct"] == 1, rep
    assert rep["labelErrors"] == 1, rep
    assert rep["nMissed"] == 1 and rep["missed"] == ["door"], rep
    assert rep["nExtraDuplicates"] == 1, rep
    assert rep["nFalsePositives"] == 1, rep
    assert rep["correctionEffort"] == 4, rep   # 1 missed +1 label +1 dupe +1 fp

    # End-to-end on the harder room2 scene.
    with tempfile.TemporaryDirectory() as tmp:
        sd = os.path.join(tmp, "room2"); os.makedirs(sd)
        build_synthetic_scene(sd, "room2", "room2")
        build_objects(sd, load_config(None), verbose=False)
        pred2 = json.load(open(os.path.join(sd, "objects.json")))["objects"]
        gt2 = json.load(open(os.path.join(sd, "objects_gt.json")))["objects"]
        rep2 = evaluate(pred2, gt2)
        assert rep2["nGroundTruth"] == 7, rep2
        assert 0.0 <= rep2["recall"] <= 1.0
        assert rep2["correctionEffort"] >= 0
    print("trial: OK")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scene-dir")
    ap.add_argument("--pred")
    ap.add_argument("--gt")
    ap.add_argument("--report", help="write the JSON report here")
    ap.add_argument("--match-dist", type=float, default=0.8)
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        _selftest(); return
    if args.scene_dir:
        pred_path = os.path.join(args.scene_dir, "objects.json")
        gt_path = os.path.join(args.scene_dir, "objects_gt.json")
    else:
        pred_path, gt_path = args.pred, args.gt
    if not (pred_path and gt_path):
        ap.error("provide --scene-dir, or both --pred and --gt")
    pred = json.load(open(pred_path))["objects"]
    gt = json.load(open(gt_path))["objects"]
    rep = evaluate(pred, gt, args.match_dist)
    print(render_markdown(rep, os.path.basename(args.scene_dir or "")))
    if args.report:
        with open(args.report, "w") as f:
            json.dump(rep, f, indent=2)
        print(f"(report -> {args.report})")


if __name__ == "__main__":
    main()
