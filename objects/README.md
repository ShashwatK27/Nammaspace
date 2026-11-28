# NammaSpace — Object Layer (`objects/`)

The **semantic object layer** of NammaSpace. It sits on top of a reconstructed
scene bundle (the other workstreams' output) and produces **`objects.json`** — the
queryable list of real-world objects, with 3D extents, confidence, source frames,
aliases and relations — that the navigation (Amartya) and viewer/UI (Suhani)
workstreams consume.

It is a **decoupled stage** joined to the rest only by the
[scene contract](../docs/round2-scene-contract.md): it reads `scene.json`,
`cameras.json`, `frames/` and `depth/`, and writes `objects.json` (contract §7).
The viewer and reconstruction never change because of it.

```
scene bundle                         objects/ pipeline                      output
────────────                         ────────────────                       ──────
frames/<fid>.jpg  ─┐   ┌─ detect + segment (SAM 3 | fallback)  ─ masks/<fid>.json
depth/<fid>.png   ─┼──▶┤  project masks → 3D  (reject bad pts)                 │
cameras.json      ─┘   │  merge repeated sightings → candidates                ▼
scene.json  ───────────┘  ids · aliases · approach pts · relations  ──▶  objects.json
```

## Quick start (no SAM weights, no capture needed)

Everything runs on a **synthetic scene** with known ground truth, using only
`numpy` + `Pillow`:

```bash
cd objects
pip install -r requirements.txt            # numpy, pillow

# 1. make a synthetic scene bundle (frames + metric depth + posed cameras + GT)
python synth/make_synthetic_scene.py --out /tmp/room --scene room --variant room

# 2. build objects.json from it
python pipeline/build_objects.py --scene-dir /tmp/room --config config/objects.config.json

# 3. query it (confidence-filtered)
python pipeline/retrieval.py /tmp/room/objects.json --q chair --min-conf 0.5

# 4. score it against ground truth (the second-scene trial metrics)
python eval/trial.py --scene-dir /tmp/room
```

Or run the whole thing end-to-end for both scenes:

```bash
bash run_demo.sh                           # writes examples/demo/{room,room2}/
```

## Running the real detector (SAM 3)

The fallback detector keys off the colour-coded synthetic frames. For real
captures, point the config at a SAM 3 checkpoint and the pipeline uses it
automatically (torch imported lazily; never required just to import the layer):

```jsonc
// config/objects.config.json
"detector": {
  "backend": "auto",                 // auto -> SAM 3 if a checkpoint is set, else fallback
  "sam3": { "checkpoint": "/models/sam3.pt", "model_type": "sam3_hiera_l",
            "device": "cuda",
            "prompts": { "chair": "a chair", "table": "a table or desk", ... } }
}
```

`Sam3Detector` wraps the text-promptable concept API with the five project
categories as prompts. If `backend: "sam3"` is forced but the checkpoint/package
is missing, it raises a clear error rather than silently degrading.

## The five categories

`chair · table · door · monitor · plant` — set in `config/objects.config.json`
(`categories`), each with `aliases` used by retrieval. Add or change categories
there; the fallback detector also needs a palette entry in `pipeline/detect.py`
(`PALETTE`) for synthetic testing.

## `objects.json` (contract §7)

```jsonc
{ "objects": [{
    "id": "obj_003", "label": "chair", "aliases": ["office chair","seat"],
    "confidence": 0.70,
    "aabb": { "min": [x,y,z], "max": [x,y,z] },   // metres, Y-up
    "marker": [x,y,z],                             // where the object IS
    "approachPoint": [x,y,z],                      // a REACHABLE spot to stand
    "sourceFrames": ["f00001", ...],
    "relations": ["near:entrance", "near:obj_005"],
    "manualFields": [],                            // fields a human edited (preserved on regen)
    "_meta": { "nObservations": 11, "meanScore": 0.70 }
}] }
```

* **marker vs approachPoint** are stored separately (contract rule): the marker is
  the object; the approach point is a floor-height, reachable stand-off derived
  from the observing cameras, so navigation can route *to* an object without
  routing *into* it.
* **Manual corrections are preserved.** List a hand-edited field name in an
  object's `manualFields` (e.g. `["label"]`) and re-running the pipeline keeps
  that field, reusing the same `id` by matching on position. See
  `pipeline/objects_store.py`.
* **Confidence** = `mean_detector_score × (0.5 + 0.5·min(n_obs/4, 1))` — rewards
  objects confirmed across multiple frames.

## Navigation hints (`nav_hints.json`) — for Amartya's navmap

`build_objects.py` also emits `nav_hints.json` beside `objects.json`, turning the
objects into navigation inputs so the occupancy grid is stamped from **observed
geometry** (not from reconstruction bounds, which are not walkable boundaries):

* **floor estimate** from object bases (median of the lowest half of AABB-min-y,
  robust to items resting on furniture like a monitor on a table);
* **obstacles** — furniture footprints (horizontal X/Z AABBs) with height range and
  a `grounded` flag (base near the floor), so navigation can judge clearance;
* **doorways** — door spans with opening width, a `passable` flag
  (`width ≥ 2·playerRadius`), and the object's floor-height approach point.

```bash
python pipeline/nav_hints.py <scene>/objects.json --config config/objects.config.json \
    --out <scene>/nav_hints.json --render <scene>/nav_hints_topdown.png
```

The optional `--render` writes a top-down debug image (obstacle footprints,
doorways, approach points on a 1 m grid) as a supporting view for the floor/grid
review. These are **hints only**: navigation still owns the grid, `playerRadius`
inflation, and the "unknown space stays blocked" rule — and, like the rest of the
layer, this stage **never re-applies scale** (it reads already-metric extents).

## Modules (`pipeline/`)

| file | role |
|---|---|
| `geometry.py` | camera model, quaternions, back-projection, AABB/IoU |
| `depth_io.py` | 16-bit mm depth PNG ↔ float metres |
| `masks.py` | mask export format (RLE + frame id + image dims), connected components |
| `detect.py` | `Sam3Detector` + `FallbackDetector` behind one interface |
| `project.py` | mask + depth + pose → 3D points, with unreliable-point rejection |
| `merge.py` | merge repeated sightings → candidate objects |
| `objects_store.py` | `objects.json` I/O, stable ids, approach points, manual preservation |
| `relations.py` | `near:entrance` and `near:<id>` relations |
| `retrieval.py` | query by label/alias with confidence filtering (CLI) |
| `nav_hints.py` | obstacle + doorway hints + floor estimate for the navmap (CLI) |
| `build_objects.py` | orchestrator (`--selftest` runs the whole thing synthetically) |

Supporting: `synth/make_synthetic_scene.py` (test data + ground truth),
`eval/trial.py` (second-scene scoring), `examples/` (worked mask→object example +
demo output), `docs/limitations.md`.

## Tests

Every module has a `--selftest`. Run them all:

```bash
bash tests/run_all.sh
```

The orchestrator's self-test builds a synthetic scene, runs the full pipeline, and
asserts all five categories are found with markers near ground truth, relations
are correct, masks are exported, and manual corrections survive regeneration.
