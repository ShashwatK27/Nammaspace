# NammaSpace: scene handoff and navigation workflow

This update extends your existing viewer. It does not replace the original navigation folder or room assets, and needs no additional npm dependencies.

## Start here on Windows

Stop the dev server with Ctrl+C. Save `add-scene-workflow.txt` inside your existing **viewer** folder, then rename it to **add-scene-workflow.mjs**. Enable Windows “File name extensions” so it does not remain `.mjs.txt`.

From that viewer folder:

```bat
node add-scene-workflow.mjs
npm test
npm run workflow:demo
npm run build
npm run dev
```

Open your terminal's Local URL with `?scene=workflow-demo&debug=1` appended. Usually:

```text
http://localhost:5173/?scene=workflow-demo&debug=1
```

Choose Objects, search **study table**, select **Test Desk**, then Navigate. Toggle Map. The route must avoid the wall. Walk uses WASD; Escape leaves Walk mode. The banner explicitly identifies this as synthetic.

The updater backs up changed code and package.json under `workflow-backups`. It stops before writing if it detects an unfamiliar edit in a file it needs to replace. It preserves dependency versions and package-lock.json. Running it again with the same installed files is safe. `workflow:demo` creates only the clearly named workflow-demo scene and keeps a backup if that scene already exists.

## What the update implements

- Scene bundle validation, including geometry files, metadata, navigation map, object catalogue and optional camera metadata.
- Import of a reconstruction bundle into `public/scenes/<scene-id>`, with staged validation and explicit replacement/backups.
- Explicit uncalibrated status for legacy exports. No downstream scaling.
- Scene version and configuration matching, so a map from a different export cannot enable navigation.
- Reviewed-draft export. Unknown cells stay blocked. Floor support, full body clearance and alignment need explicit review.
- Explicit object AABBs independent of label-marker position, alias search and source-frame preservation.
- Object corrections translate the AABB, preserve the original collision footprint during the session, and are isolated by scene export version and catalogue geometry.
- A failed geometry load blocks grounded navigation.
- A configured object catalogue that fails to load/validate blocks grounded navigation instead of silently discarding its obstacle footprints.
- A workflow demonstration with a real GLB file generated from its test grid, exercising the normal metric-scene path rather than the legacy scene-units exception.
- A wrapper around the existing video reconstruction entry point. It checks that a real output bundle exists and imports it after reconstruction succeeds.

The report's `navigationReady` means the supplied review/metadata and navigation checks passed. It is not independent certification of physical geometry or a guarantee of reconstruction accuracy.

## When you have another reconstruction export

Keep a unique scene ID and sceneVersion for each geometry export. Never reuse a sceneVersion for changed geometry. The new import command also records file hashes to detect later edits to an installed bundle.

If the export folder contains scene.json and its referenced geometry:

```bat
npm run scene:ingest -- --source "C:\path\to\exported-room" --scene-id capture-002
```

An old arbitrary-scale export becomes an explicit schema @3 **Explore-only** bundle; the command does not calibrate it. Missing geometry is an error, never a placeholder “success”.

Inspect it:

```text
http://localhost:5173/?scene=capture-002&review=1
```

Use the actual Local URL if your dev server chose a different port. Inspect the geometry and draft floor/obstacles. Blank point-cloud regions are not evidence of free space; leave them unknown. Rendered splats/points are appearance references, not collision meshes or proof of full body clearance.

For an already reviewed metric bundle, require navigation readiness at import:

```bat
npm run scene:ingest -- --source "C:\path\to\exported-room" --scene-id capture-002 --require-navigation --require-objects
```

`--require-objects` requires a nonempty catalogue and a reachable approach from spawn for **every supplied object**. Omit it if you intentionally have unreachable targets; the normal report lists their reasons. To replace an existing installed scene, use `--replace`; the old directory is backed up.

## Real metric coordinates: required export contract

```json
{
  "schema": "nammaspace/scene@3",
  "id": "capture-002",
  "sceneVersion": "capture-002-export-01",
  "coordinateSystem": "y-up",
  "units": "m",
  "metricScale": 1.0,
  "calibration": {
    "status": "calibrated",
    "method": "measured-reference",
    "scaleFactorApplied": 0.2,
    "reference": { "description": "Example structure only: record the actual measured endpoints and real distance here" },
    "date": "2026-11-28"
  }
}
```

The factor 0.2 above illustrates the field format ONLY. Do not copy it as calibration. A genuine measured reference must establish the applied factor. The geometry, camera positions, bounds, spawn and physical player settings must already agree in metres. The viewer, map exporter and object converter apply **no scale factor**.

While uncalibrated use `units:"arbitrary"`, `metricScale:null` and `calibration.status:"uncalibrated"` with null measurement fields. A label claiming metres does not establish calibration.

The visual splat may retain its original axes if `transform.quaternion` rotates it into Y-up, exactly once by the viewer. Bounds, map and objects are already in the resulting **scene-root** frame. GLB meshes must have their Y-up orientation baked in; the current loader does not apply the splat quaternion to meshes.

## Review and install navigation for a metric export

1. Import the metric bundle before drafting, so the draft is bound to this exact sceneVersion/configuration.
2. Open Review map and inspect the actual geometry and capture evidence.
3. Paint only supported floor with adequate body clearance as Proposed free. Paint walls/furniture Blocked. Keep unsupported areas Unknown.
4. Open “Review & export navigation”. Enter the reviewed floor Y, body height, eye height **above floor**, player radius, reviewer and evidence references. Tick the three checks only after doing the review. No default body height or radius is approved for you.
5. Export the reviewed-navigation JSON. It does not activate navigation by itself.
6. Apply it from the viewer terminal, using the path where your browser downloaded it:

```bat
npm run scene:apply-review -- --scene "public/scenes/capture-002" --review "%USERPROFILE%\Downloads\capture-002-reviewed-navigation.json"
npm run scene:validate -- --scene "public/scenes/capture-002" --require-navigation
```

This validates the source version, map and spawn, including supplied object obstacles, then backs up and replaces the scene bundle. Reload the scene. The map and updated player settings are installed together. `player.eyeHeight` is absolute camera Y; `player.heightAboveFloor` is a positive height above the reviewed floor.

Calibration, geometry/frame or bounds changes invalidate an old draft. Do not multiply an arbitrary-scale draft by an estimated scalar and call it approved; review the actual metric export again. Current implementation supports one horizontal floor/body slab per scene map; stairs, ramps and multi-level navigation require additional work.

## Object data without waiting for the AI pipeline

You can manually author objects from verified 3D coordinates in the scene, or accept the same data from a detection pipeline later. This is a data interface, not automatic object detection. A 2D video bounding box is insufficient; object coordinates must be mapped into this scene's 3D frame first.

Create an input JSON with this wrapper and real entries (replace the example values):

```json
{
  "schema": "nammaspace/objects@1",
  "sceneId": "capture-002",
  "sceneVersion": "capture-002-export-01",
  "units": "m",
  "coordinateSpace": "scene-root",
  "objects": [
    {
      "id": "desk-1",
      "name": "Desk",
      "position": [2.0, 0.9, 3.0],
      "aabb": { "min": [1.5, 0.0, 2.5], "max": [2.5, 1.0, 3.5] },
      "aliases": ["study table"],
      "sourceFrames": ["f00020", "f00021"],
      "confidence": null
    }
  ]
}
```

The position is the label marker; the AABB is the obstacle's actual axis-aligned extent. They need not share a centre. A valid AABB can supply its centre if position is omitted. Do not fabricate a confidence score. The legacy centre/dimensions convention is accepted only when explicitly configured in scene.navigation.objectBoundsConvention.

Convert and validate every entry:

```bat
npm run objects:convert -- --input "C:\path\objects-input.json" --scene "public/scenes/capture-002/scene.json" --output "C:\path\objects-canonical.json"
```

The converter requires input metadata to already match the scene; it does not infer a coordinate transform or relabel foreign coordinates. It rejects invalid/duplicate entries. It does not overwrite an existing output file.

To install a changed catalogue, work on a copy of the bundle outside public/scenes, replace objects.json there, and point `assets.objects` to it. Re-import the copied bundle with `--replace`. If you copied bundle-manifest.json too, remove that old manifest **from the edited copy only** so import can create a new record for your intentional edits. Keep the original installed bundle intact. Use a new sceneVersion and re-review when geometry or coordinates change. Changed catalogue geometry also changes the browser correction key, so older corrections are not silently reused.

Reload and run:

```bat
npm run scene:validate -- --scene "public/scenes/capture-002" --require-navigation --require-objects
```

Known obstacles outside target objects still belong in the reviewed occupancy grid. A catalogue is not a replacement for reviewing walls, chairs, bed legs, unknown regions or overhead clearance.

## Feeding a new real video

Your extracted `Nammaspace-nammaspace_project_setup` repository already contains `scripts/reconstruct.py`. The wrapper calls it; it does not install its reconstruction toolchain or replace its training code.

From viewer, print the planned command first:

```bat
npm run video:process -- --video "C:\captures\room.mp4" --scene-id capture-003 --backend-root "..\Nammaspace-nammaspace_project_setup"
```

After the existing backend and its configured tools are installed and working on your machine, add `--run`:

```bat
npm run video:process -- --video "C:\captures\room.mp4" --scene-id capture-003 --backend-root "..\Nammaspace-nammaspace_project_setup" --run
```

Use your actual backend path. `--python` can specify a virtual environment's python.exe; `--config` can select a pipeline JSON. The default only prints the command and checks the input/entry-point paths. It does not verify that ffmpeg, COLMAP or the chosen trainer are installed. Execution uses argument arrays rather than shell interpolation, including paths with spaces.

The wrapper refuses a reused backend output folder, so an old result cannot be mistaken for a new video. Choose a new capture ID. On successful backend execution it imports only a valid scene bundle. A backend exit code 0 with missing scene.json/geometry is an error. Its legacy output remains Explore-only until a measured metric export and reviewed map are available.

For future captures, include a measured reference visible in several frames and record its endpoints/distance. Capture overlapping views and inspect coverage. There is no honest way to guarantee successful reconstruction, complete obstacle detection or true physical scale for every arbitrary video. This update makes the receiving workflow deterministic and testable; a real-video end-to-end trial on your installed reconstruction toolchain remains necessary.

## Verification performed for this update

- 106 automated tests passed, including the existing engine tests plus review promotion, wrong/stale metadata, object bounds/corrections, missing/corrupt files, hash mismatch, blocked spawn, staged imports and replacements.
- Video wrapper tested using a mock backend for success/failure/stale-output handling; no new real video was reconstructed during this update.
- Production build passed. The existing large-bundle warning remains a performance warning.
- Browser checked: generated GLB scene, alias search, object selection, route rendering, blocked wall crossing, reviewed JSON download, original synthetic scene and room2's uncalibrated lock.

Keep room2 Explore-only for now. You can finish and demonstrate these software paths independently today. Physical calibration and evidence-backed review remain necessary before enabling metric navigation in a captured scene.
