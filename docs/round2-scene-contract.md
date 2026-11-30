# NammaSpace — Shared Scene Contract (Round 2)

**Owner:** Team Lord Shashwat. This is the single source of truth every workstream builds
on. Changes are agreed with the Team Lord and reflected immediately in the sample bundle.

> One coordinate system · one metric scale · stable frame & object IDs.

---

## 1. Coordinate system & units
- **Right-handed, Y-up.** +X right, +Y up, −Z forward (matches the viewer / three.js).
- **Units: metres.** Every distance, extent, bound, grid cell and route is in metres.
- The reconstruction comes out of COLMAP **up-to-scale**; we multiply by a single
  `metricScale` (section 4) so the stored scene is already in metres. Downstream code
  never re-scales.

## 2. The bundle (what the Team Lord ships)
```
scenes/<id>/
├── scene.json            # this contract, per scene (schema below)
├── splat/scene.ksplat    # visual asset (3DGS), already in metric coords
├── cameras.json          # per-frame camera poses + intrinsics + preprocessing transform
├── depth/<frameId>.png   # per-frame metric depth (16-bit, millimetres) — model TBD (§6)
└── frames/<frameId>.jpg  # the registered frames (source for masks/objects)
```

## 3. `scene.json` (v3 — adds explicit calibration status to v2)
```jsonc
{
  "id": "apartment",
  "schema": "nammaspace/scene@3",
  "coordinateSystem": "y-up-right-handed",
  "units": "m",                    // "m" ONLY when calibrated; "arbitrary" while uncalibrated
  "metricScale": 1.0,              // 1.0 = coords are already metres; null while uncalibrated
  "calibration": {                 // AUTHORITATIVE flag — gate nav/objects on this, not metricScale
    "status": "calibrated",        // "uncalibrated" | "calibrated"
    "method": "camera-baseline",   // how scale was measured (or null)
    "scaleFactorApplied": 0.1976,  // the raw factor baked into coords at export (audit only; null if uncalibrated)
    "reference": { "frames": ["f00020","f00180"], "knownMetres": 4.0, "modelDistance": 20.24 },
    "date": "2026-11-28"
  },
  "transform": { "quaternion": [x,y,z,w] },   // display up-axis correction
  "bounds": { "min": [x,y,z], "max": [x,y,z] },// metres (when calibrated)
  "spawn":  { "position": [x,y,z], "yaw": 0.0 },
  "player": { "eyeHeight": 1.6, "radius": 0.25, "walkSpeed": 1.4 }, // metres / m·s⁻¹
  "assets": {
    "splat":   "splat/scene.ksplat",
    "cameras": "cameras.json",
    "depthDir":"depth/",
    "framesDir":"frames/",
    "objects": "objects.json",     // produced by Vaidehi (§7)
    "navmap":  "navmap.json"       // produced by Amartya (§8)
  }
}
```
**Calibration gate:** consumers key off `calibration.status`, **never** off `metricScale`
(a placeholder `1.0` and a calibrated `1.0` are indistinguishable). While `uncalibrated`,
`units` is `"arbitrary"` and `metricScale` is `null` so any naive scaling fails loudly.

## 4. Metric scale (how we get real metres)
At capture we place / measure **one known reference distance** (e.g. a 1.000 m tape, a
printed A-series marker, a measured door width, or the real distance between two camera
positions). After COLMAP, compute the factor
`s = known_metres / measured_distance_in_model` and **multiply every splat, point and
camera coordinate by `s` at export** (the Team Lord does this, once). The bundle that ships
is therefore **already in metres**.

**Who applies the scale — unambiguous rule (so the four workstreams stay consistent):**
- The Team Lord bakes `s` into the exported coordinates **one time, at export**.
- **No downstream consumer ever multiplies by `metricScale`** — not the viewer (confirmed: it
  reads `transform`/`bounds`/`spawn`/`player` verbatim and never scales), not the nav grid,
  not the object pipeline. Everyone reads **metres** directly.
- The stored `metricScale` field is a **flag, kept at `1.0`**, meaning "these coords are
  already metres." It is the number a consumer *would* multiply by, and it is `1.0` precisely
  so nobody double-scales. The raw factor `s` that was baked in is recorded in the **capture
  log** (not re-applied) for auditability (R2 wants claims backed by evidence).

## 5. `cameras.json` — poses + preprocessing (critical for projecting masks to 3D)
```jsonc
{
  "cameras": [{
    "frameId": "f00017",                 // STABLE id, shared by frames/ and depth/
    "model": "OPENCV",
    "intrinsics": { "fx":…, "fy":…, "cx":…, "cy":…, "dist":[…] },
    "imageSize": [W, H],                  // size of the frame actually used
    "qvec": [qw,qx,qy,qz], "tvec": [tx,ty,tz],  // world->camera (metres)
    "preprocess": { "srcSize":[W0,H0], "scale":s, "cropXY":[x,y] } // map a detection in
  }]                                      // the processed frame back to the original pixels
}
```
**Rule:** frame IDs never change, and the `preprocess` transform is preserved so Vaidehi's
masks (in processed-frame pixels) can be mapped to original pixels and projected to 3D.

## 6. Depth (model decision — DA3 vs VGGT)
Per-frame **metric** depth, 16-bit PNG in millimetres, aligned to `cameras.json`.
Candidates benchmarked on real frames (frozen by 20 Nov):
- **VGGT** — multi-view, gives geometry + poses + depth in one pass; already self-hosted.
- **DA3 (Depth Anything 3)** — monocular, sharp relative depth; needs scale alignment to our poses.
Decision criteria: metric consistency with COLMAP poses, edge quality, 4 GB-VRAM/Colab fit,
runtime. Result recorded here once frozen.

## 7. `objects.json` (Vaidehi's output — contract defined here)
```jsonc
{ "objects": [{
  "id": "obj_003", "label": "sofa", "aliases": ["couch"],
  "confidence": 0.86,
  "aabb": { "min":[x,y,z], "max":[x,y,z] },   // metres
  "marker": [x,y,z],                           // where the object IS
  "approachPoint": [x,y,z],                     // a REACHABLE spot to stand (separate!)
  "sourceFrames": ["f00017","f00042"],
  "relations": ["near:entrance"]
}] }
```
**Rule:** the object marker and its reachable approach point are stored separately; manual
corrections are preserved when AI suggestions are regenerated.

## 8. `navmap.json` (Amartya's output — contract defined here)
```jsonc
{
  "origin": [x,z], "cellSize": 0.1,            // metres per grid cell
  "size": [cols, rows],
  "grid": "<base64 occupancy>",                // free / obstacle / UNKNOWN(blocked)
  "playerRadius": 0.25
}
```
Routing + movement collision checks respect `playerRadius`; **unknown space stays blocked
until reviewed**; a disconnected destination returns **"No route available."**

## 9. Change control
Any coordinate, unit, ID or schema change goes through the Team Lord and is pushed to the
sample bundle the same day, so the four workstreams never drift apart.
