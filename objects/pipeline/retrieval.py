"""Object retrieval with confidence filtering.

Downstream (Amartya's navigation, Suhani's UI) asks "where is the <thing>?". This
resolves a free-text query against object labels **and aliases** (case-insensitive,
whole-word or substring), drops anything below ``min_confidence``, and returns
matches ranked by confidence. Each hit carries the marker (where it is) and the
approach point (where to stand), so a caller can route straight to it.

CLI::

    python retrieval.py <objects.json> --q chair --min-conf 0.5
"""
from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from typing import Any

from objects_store import SceneObject, read_objects


@dataclass
class QueryHit:
    id: str
    label: str
    confidence: float
    matched_on: str              # 'label' | 'alias:<alias>'
    marker: list[float]
    approach_point: list[float]
    relations: list[str]

    def to_json(self) -> dict[str, Any]:
        return {
            "id": self.id, "label": self.label, "confidence": self.confidence,
            "matchedOn": self.matched_on,
            "marker": self.marker, "approachPoint": self.approach_point,
            "relations": self.relations,
        }


class ObjectIndex:
    def __init__(self, objects: list[SceneObject]):
        self.objects = objects

    @staticmethod
    def load(path: str) -> "ObjectIndex":
        return ObjectIndex(read_objects(path))

    def query(self, text: str, min_confidence: float = 0.0,
              limit: int | None = None) -> list[QueryHit]:
        q = (text or "").strip().lower()
        hits: list[QueryHit] = []
        for o in self.objects:
            if o.confidence < min_confidence:
                continue
            matched = None
            if q and (q == o.label.lower() or q in o.label.lower()):
                matched = "label"
            else:
                for a in o.aliases:
                    if q and (q == a.lower() or q in a.lower()):
                        matched = f"alias:{a}"
                        break
            if q and matched is None:
                continue
            hits.append(QueryHit(
                id=o.id, label=o.label, confidence=round(float(o.confidence), 4),
                matched_on=matched or "label",
                marker=[round(float(x), 4) for x in o.marker],
                approach_point=[round(float(x), 4) for x in o.approach_point],
                relations=list(o.relations)))
        # exact-label matches first, then by confidence
        hits.sort(key=lambda h: (h.matched_on != "label", -h.confidence))
        return hits[:limit] if limit else hits


def _selftest() -> None:
    import numpy as np
    def mk(id_, label, aliases, conf):
        return SceneObject(id_, label, aliases, conf,
                           np.zeros(3), np.ones(3), np.zeros(3), np.zeros(3), ["f1"])
    idx = ObjectIndex([
        mk("obj_001", "chair", ["seat", "office chair"], 0.9),
        mk("obj_002", "chair", ["seat"], 0.4),
        mk("obj_003", "monitor", ["screen", "display"], 0.75),
    ])
    # confidence filter drops the 0.4 chair
    hits = idx.query("chair", min_confidence=0.5)
    assert [h.id for h in hits] == ["obj_001"], [h.id for h in hits]
    # alias match
    hits = idx.query("screen", min_confidence=0.0)
    assert hits and hits[0].id == "obj_003" and hits[0].matched_on == "alias:screen"
    # ranking: both chairs, exact-label ordering by confidence
    hits = idx.query("chair", min_confidence=0.0)
    assert [h.id for h in hits] == ["obj_001", "obj_002"]
    # empty query returns everything above threshold
    assert len(idx.query("", min_confidence=0.5)) == 2
    print("retrieval: OK")


def main() -> None:
    ap = argparse.ArgumentParser(description="Query objects.json by label/alias.")
    ap.add_argument("objects", nargs="?", help="path to objects.json")
    ap.add_argument("--q", "--query", dest="q", default="", help="search text")
    ap.add_argument("--min-conf", type=float, default=0.0)
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--selftest", action="store_true")
    args = ap.parse_args()
    if args.selftest:
        _selftest(); return
    if not args.objects:
        ap.error("path to objects.json is required (or pass --selftest)")
    idx = ObjectIndex.load(args.objects)
    hits = idx.query(args.q, args.min_conf, args.limit)
    print(json.dumps([h.to_json() for h in hits], indent=2))


if __name__ == "__main__":
    main()
