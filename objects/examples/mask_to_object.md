# Worked example: from a 2D mask to a 3D object

This traces one object end to end, using the bundled synthetic `room` scene
(regenerate with `bash run_demo.sh`; exact numbers vary slightly with the seed).

## 1. Detection → mask (per frame)

The detector segments each frame and the mask is exported with its **frame id**
and **image dimensions** to `masks/<frameId>.json` (RLE, COCO-style):

```jsonc
// masks/f00001.json  (excerpt)
{
  "frameId": "f00001",
  "imageSize": [320, 240],
  "detector": "fallback",
  "instances": [
    { "maskId": 2, "label": "chair", "score": 0.632,
      "bbox": [96, 170, 20, 18],            // x, y, w, h in the processed frame
      "rle": { "size": [240, 320], "counts": [ ... ] } }
  ]
}
```

That one sighting is a **180-pixel** region in frame `f00001`. On its own it is
just a 2D blob with a label and a score.

## 2. Mask + depth + pose → 3D points

For every mask pixel we read the metric depth (`depth/f00001.png`, 16-bit mm),
back-project through the camera intrinsics, and transform to world coordinates
using the frame's pose (`cameras.json`). Unreliable points are rejected along the
way (invalid/edge/out-of-range depth, 3D outliers — see
[`pipeline/project.py`](../pipeline/project.py)). The chair is seen in **11
frames**, so there are 11 such point sets.

## 3. Merge sightings → one object

Sightings that share a label and overlap in 3D are merged
([`pipeline/merge.py`](../pipeline/merge.py)). The 11 chair sightings collapse to
one candidate; confidence rises because it was confirmed across many frames:

> `confidence = mean_score × (0.5 + 0.5·min(11/4, 1)) = mean_score × 1.0`

## 4. Finalise → `objects.json` entry

Stable id, aliases, a floor-height approach point, and relations are attached:

```jsonc
{
  "id": "obj_003",
  "label": "chair",
  "aliases": ["office chair", "seat"],
  "confidence": 0.70,
  "aabb": { "min": [0.895, -0.003, 0.198], "max": [1.505, 1.006, 0.734] },
  "marker": [1.215, 0.537, 0.419],          // where the chair IS
  "approachPoint": [1.244, 0.0, -0.641],    // reachable, on the floor, offset toward the cameras
  "sourceFrames": ["f00001", "f00002", ... , "f00011"],
  "relations": ["near:entrance", "near:obj_005"],
  "_meta": { "nObservations": 11, "meanScore": 0.70 }
}
```

The true chair is a 0.6 m box centred at `(1.2, 0.5, 0.5)`; the recovered AABB is
~0.61 m wide and the marker is within a few centimetres. The chair sits one metre
from the door, so it correctly carries `near:entrance` (the door backs the
`entrance` landmark) and `near:obj_005` (the door object).

## 5. Use it

```bash
python pipeline/retrieval.py examples/demo/room/objects.json --q "office chair" --min-conf 0.5
# → obj_003, matchedOn "alias:office chair", with marker + approachPoint for routing
```

Downstream, Amartya's navigation routes to `approachPoint`; Suhani's UI labels the
`marker` and shows the relations.
