#!/usr/bin/env bash
# Run every module's --selftest. Exits non-zero on the first failure.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== pipeline =="
for m in geometry depth_io masks detect project merge objects_store relations; do
  python3 "pipeline/$m.py"
done
python3 pipeline/nav_hints.py --selftest
python3 pipeline/retrieval.py --selftest
python3 pipeline/build_objects.py --selftest

echo "== synth =="
python3 synth/make_synthetic_scene.py --selftest

echo "== eval =="
python3 eval/trial.py --selftest

echo
echo "ALL SELFTESTS PASSED"
