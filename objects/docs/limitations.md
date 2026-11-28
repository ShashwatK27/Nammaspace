# Object layer — known limitations

Honest limits of the current object layer, so downstream workstreams and
reviewers know what to trust. Several are illustrated by the harder `room2`
synthetic scene, whose [trial report](../examples/demo/room2/trial_report.md)
records the resulting errors.

## Detection / segmentation
- **Fallback detector is colour-keyed, not semantic.** It segments the project's
  colour-coded frames (synthetic or externally pre-masked). It is *not* a real
  recogniser — on ordinary RGB captures it will not find objects. Real captures
  need the SAM 3 backend and its weights.
- **Fixed category list.** Only the five configured categories are detected;
  anything else is invisible to the map. Open-vocabulary prompting with SAM 3
  widens this but still depends on the prompt wording.
- **Score is a proxy for quality, not calibrated probability.** The fallback's
  score reflects colour/area match; SAM 3's reflects its own concept confidence.
  Treat `confidence` as a ranking signal, not a true probability.

## Depth & projection
- **Single-view markers are biased toward the camera-facing surface.** A depth
  map only sees front surfaces, so a lone sighting's centroid sits on the near
  face, not the volumetric centre. Multi-view merging corrects this; objects seen
  from one angle (e.g. `room2`'s once-seen far plant) keep the bias.
- **Depth quality bounds everything.** Noisy/low metric depth inflates AABBs and
  shifts markers. The depth-edge and 3D-outlier filters catch gross errors, not a
  systematic metric-scale error — if the bundle's `metricScale` is wrong, every
  extent is wrong by that factor.
- **Lens distortion is ignored** in back-projection (the pinhole model only). Fine
  for the modest fields of view here; a strongly distorted wide-angle lens would
  bow extents near the frame edges. `dist` is carried in `cameras.json` for a
  future undistort step.

## Merging into objects
- **One distance/overlap threshold can't separate every case.** The same merge
  setting that keeps a tall object whole can fuse two *adjacent* instances, and
  vice-versa. In `room2` this shows up as both failure modes at once:
  - **Adjacent same-class instances merge.** Two chairs ~0.5 m apart collapse into
    one object → the second is reported *missed*.
  - **Large/thin objects over-segment.** A 2 m door seen from sparse angles can
    split into fragments whose per-frame sightings don't overlap enough to merge →
    reported as *duplicates* / *false positives*.
  These are exactly the errors `eval/trial.py` is built to quantify; they are not
  silently hidden. Mitigations (instance-aware merging, floor/height priors,
  class-specific thresholds) are future work.

## Relations
- **Only `near` is implemented** (`near:entrance`, `near:<objId>`), on horizontal
  distance with a single threshold. No `on`, `inside`, `left-of`, orientation, or
  room membership. `entrance` resolves to the highest-confidence `door` (or an
  explicit coordinate); with no door and no coordinate, `near:entrance` is simply
  never emitted.

## Approach point
- **A geometric heuristic, not a validated free-space check.** The approach point
  steps toward the mean observing-camera direction at floor height. It does not
  consult Amartya's occupancy grid, so it can land on an obstacle. It is a
  *suggestion*; navigation should still validate it against `navmap.json`.

## Navigation hints (`nav_hints.json`)
- **Hints, not a navmap.** Footprints/doorways/floor are suggestions for Amartya's
  grid; they do not enforce `playerRadius` inflation, connectivity, or the
  "unknown space stays blocked" rule. Navigation must still validate them.
- **Only detected objects become obstacles.** Walls, loose clutter, steps and any
  untracked geometry are invisible here — so this does **not** replace a dense
  floor/obstacle map from reconstruction; it augments it with labelled furniture
  and doorways. Unobserved free space is not asserted.
- **Floor is a single horizontal plane** inferred from object bases. Multi-level
  floors, ramps and raised platforms are not modelled; a bad base (over-segmented
  or outlier object) can bias it, though the robust lower-half median resists one
  stray value.
- **Doorway width is the object's horizontal AABB span**, which can under- or
  over-estimate the true clear opening if the door leaf is open/angled or the
  detection is partial. Narrow fragments (e.g. an over-segmented door) correctly
  fall out as `passable: false`, but a genuinely partial detection could too.

## Scope
- The layer assumes the scene bundle already satisfies the contract (one metric
  scale, stable frame ids, poses aligned to depth). It does not reconstruct,
  estimate scale, or fix misaligned depth — those belong to the reconstruction
  workstream.
