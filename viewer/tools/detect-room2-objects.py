"""
Detect the real objects in the room2 capture frames and write an aggregated
inventory to viewer/public/scenes/room2/detections.json.

Runs a pretrained YOLOv8 (COCO) detector locally over the capture frames — the
images never leave the machine — and tallies, per class, how many frames it
appears in plus detector confidences. build-room2-nav.mjs consumes that
inventory to label the scene's navigable objects with real, evidence-backed
names/confidences (3D positions are anchored to the reconstructed furniture
clusters; this step provides identity, not geometry).

Usage:
    pip install ultralytics
    python viewer/tools/detect-room2-objects.py \
        data/processed/room2/images \
        viewer/public/scenes/room2/detections.json

Notes:
  * 'person' is the operator/reflection and is excluded from the catalogue.
  * Every 2nd frame is scanned (walkthrough frames are highly redundant).
"""
import sys, os, json, glob
from collections import defaultdict
from ultralytics import YOLO

IMG_DIR = sys.argv[1] if len(sys.argv) > 1 else "data/processed/room2/images"
OUT = sys.argv[2] if len(sys.argv) > 2 else "viewer/public/scenes/room2/detections.json"
CONF = 0.35
EXCLUDE = {"person"}            # operator / reflections, not room contents
KEEP_MIN_FRAME_PCT = 0.015     # drop one-off false positives

imgs = sorted(glob.glob(os.path.join(IMG_DIR, "*.jpg")))[::2]
print(f"scanning {len(imgs)} frames from {IMG_DIR}")
model = YOLO("yolov8s.pt")      # ~22 MB, downloaded on first run
names = model.names

frames_with, maxconf, sumconf, ndet, total = (defaultdict(int), defaultdict(float),
                                              defaultdict(float), defaultdict(int), 0)
for i in range(0, len(imgs), 16):
    for r in model(imgs[i:i + 16], conf=CONF, verbose=False):
        total += 1
        seen = set()
        for b in r.boxes:
            label = names[int(b.cls[0])]; c = float(b.conf[0])
            ndet[label] += 1; sumconf[label] += c
            maxconf[label] = max(maxconf[label], c); seen.add(label)
        for label in seen:
            frames_with[label] += 1

inv = []
for label in sorted(frames_with, key=lambda k: -frames_with[k]):
    if label in EXCLUDE or frames_with[label] / total < KEEP_MIN_FRAME_PCT:
        continue
    inv.append({
        "label": label, "frames": frames_with[label],
        "framePct": round(frames_with[label] / total, 3),
        "detections": ndet[label], "maxConf": round(maxconf[label], 3),
        "meanConf": round(sumconf[label] / ndet[label], 3),
    })

out = {
    "schema": "nammaspace/detections@1", "sceneId": "room2",
    "detector": "YOLOv8s (COCO), ultralytics", "framesScanned": total,
    "confThreshold": CONF,
    "note": ("Real 2D object detections aggregated across the capture frames. "
             "'frames' = number of frames the class appears in; confidences are "
             "detector scores. Operator/reflection class 'person' excluded."),
    "inventory": inv,
}
json.dump(out, open(OUT, "w"), indent=2)
print(f"wrote {OUT}: {len(inv)} classes over {total} frames")
for o in inv:
    print(f"  {o['label']:12} frames={o['frames']:>3} maxConf={o['maxConf']}")
