#!/usr/bin/env python3
"""Reads several QGIS layers at the same time, again and again.

Four layers, each on its own connection, read in four threads; every round
must return the layer's full row count. One early run of qgis-check.py lost a
round on one layer, so this looks for how often that happens and what QGIS
reports when it does.

    python3 qgis-stress.py [--iterations 30] [--rounds 8] [--port 55432]
"""

import argparse
import json
import os
import sys
import tempfile
import threading
import time

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ["QGIS_CUSTOM_CONFIG"] = tempfile.mkdtemp(prefix="ps-spike-qgis-")

from qgis.core import (  # noqa: E402
    QgsApplication,
    QgsDataSourceUri,
    QgsFeatureRequest,
    QgsVectorLayer,
    QgsWkbTypes,
)

parser = argparse.ArgumentParser()
parser.add_argument("--iterations", type=int, default=30)
parser.add_argument("--rounds", type=int, default=8)
parser.add_argument("--port", default="55432")
args = parser.parse_args()

app = QgsApplication([], False)
app.initQgis()


def load(name, schema, table, kind):
    uri = QgsDataSourceUri()
    uri.setConnection("127.0.0.1", args.port, "postgres", "postgres", "postgres", QgsDataSourceUri.SslDisable)
    uri.setDataSource(schema, table, "geometry", "", "place_id" if schema == "gis" else "")
    uri.setSrid("4326")
    uri.setWkbType(kind)
    layer = QgsVectorLayer(uri.uri(), name, "postgres")
    if not layer.isValid():
        print(f"{name} is not valid: {[e.message() for e in layer.dataProvider().errors()]}")
        sys.exit(1)
    return layer


layers = [
    load("points 1", "gis", "places_points", QgsWkbTypes.Type.MultiPoint),
    load("points 2", "gis", "places_points", QgsWkbTypes.Type.MultiPoint),
    load("polygons", "gis", "places_polygons", QgsWkbTypes.Type.MultiPolygon),
    load("raw places", "public", "places", QgsWkbTypes.Type.GeometryCollection),
]
expected = [
    sum(1 for f in layer.getFeatures(QgsFeatureRequest()) if f.hasGeometry() and not f.geometry().isNull())
    for layer in layers
]
print("rows per layer:", expected, flush=True)

per_round = [[] for _ in layers]
errors = [[] for _ in layers]
zero_rounds = []
messages = []
QgsApplication.messageLog().messageReceived.connect(
    lambda message, tag, level: messages.append(f"[{tag}] {message}"[:300])
)


def read_everything(index):
    layer = layers[index]
    for round_number in range(args.rounds):
        count = 0
        started = time.time()
        try:
            for feature in layer.getFeatures(QgsFeatureRequest()):
                if feature.hasGeometry() and not feature.geometry().isNull():
                    count += 1
        except Exception as error:  # noqa: BLE001
            errors[index].append(f"{type(error).__name__}: {error}"[:200])
        per_round[index].append(count)
        if count != expected[index]:
            zero_rounds.append(
                {
                    "layer": index,
                    "round": round_number,
                    "rows": count,
                    "took_ms": round((time.time() - started) * 1000),
                    "utc": time.strftime("%H:%M:%S", time.gmtime(started)),
                }
            )
    errors[index].extend(e.message()[:200] for e in layer.dataProvider().errors())


bad_iterations = []
times = []
for iteration in range(args.iterations):
    per_round = [[] for _ in layers]
    errors = [[] for _ in layers]
    workers = [threading.Thread(target=read_everything, args=(i,)) for i in range(len(layers))]
    started = time.perf_counter()
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    times.append(round((time.perf_counter() - started) * 1000))
    wrong = {i: rounds for i, rounds in enumerate(per_round) if any(r != expected[i] for r in rounds)}
    if wrong or any(errors) or messages:
        bad_iterations.append(
            {
                "iteration": iteration,
                "wrong": wrong,
                "errors": {i: e for i, e in enumerate(errors) if e},
                "qgis_messages": list(messages),
            }
        )
        messages.clear()

times.sort()
print(
    json.dumps(
        {
            "iterations": args.iterations,
            "rounds": args.rounds,
            "threads": len(layers),
            "bad_iterations": bad_iterations,
            "wrong_rounds": zero_rounds,
            "time_per_iteration_ms": {"min": times[0], "median": times[len(times) // 2], "max": times[-1]},
        },
        indent=2,
    )
)
sys.exit(1 if bad_iterations else 0)
