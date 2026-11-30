#!/usr/bin/env bash
# End-to-end demo: synthesise two scenes, build objects.json for each, run the
# second-scene trial, and show a retrieval query. No SAM weights needed.
set -euo pipefail
cd "$(dirname "$0")"

DEMO="examples/demo"
CFG="config/objects.config.json"
rm -rf "$DEMO"; mkdir -p "$DEMO"

for v in room room2; do
  sd="$DEMO/$v"; mkdir -p "$sd"
  echo "### scene '$v' ######################################################"
  python3 synth/make_synthetic_scene.py --out "$sd" --scene "$v" --variant "$v"
  python3 pipeline/build_objects.py --scene-dir "$sd" --config "$CFG"
  # top-down navmap hint image (obstacles + doorways + approach points)
  python3 pipeline/nav_hints.py "$sd/objects.json" --config "$CFG" \
      --out "$sd/nav_hints.json" --render "$sd/nav_hints_topdown.png"
  python3 eval/trial.py --scene-dir "$sd" --report "$sd/trial_report.json" \
      | tee "$sd/trial_report.md"
  echo
done

echo "### retrieval: 'chair' with confidence >= 0.5 (room) ###################"
python3 pipeline/retrieval.py "$DEMO/room/objects.json" --q chair --min-conf 0.5
echo
echo "Done. Artifacts in $DEMO/{room,room2}/ (objects.json, masks/, trial_report.*)."
