#!/usr/bin/env python3
"""What an unfinished read on one QGIS layer does to the others.

QGIS reads features through a cursor inside BEGIN READ ONLY … CLOSE; COMMIT,
on a connection of its own. PGlite has one connection for all of them, so this
checks three things:

  open     — a half-read layer A, and whether layer B can read meanwhile
  nested   — iterating A and, inside the loop, B (one thread): a deadlock?
  closed   — B after A's iterator is closed

    python3 qgis-block.py [--port 55432]
"""

import argparse
import gc
import os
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
parser.add_argument("--port", default="55432")
parser.add_argument("--timeout", type=float, default=6.0)
args = parser.parse_args()

app = QgsApplication([], False)
app.initQgis()


def stamp(message):
    print(f"{time.perf_counter():8.3f} {message}", flush=True)


def load(name, schema, table, kind):
    uri = QgsDataSourceUri()
    uri.setConnection("127.0.0.1", args.port, "postgres", "postgres", "postgres", QgsDataSourceUri.SslDisable)
    uri.setDataSource(schema, table, "geometry", "", "place_id" if schema == "gis" else "")
    uri.setSrid("4326")
    uri.setWkbType(kind)
    layer = QgsVectorLayer(uri.uri(), name, "postgres")
    if not layer.isValid():
        stamp(f"{name} is not valid")
    return layer


def read(layer):
    return sum(1 for _ in layer.getFeatures(QgsFeatureRequest()))


points = load("points", "gis", "places_points", QgsWkbTypes.Type.MultiPoint)
raw = load("raw places", "public", "places", QgsWkbTypes.Type.GeometryCollection)
stamp(f"loaded: points={points.isValid()} raw={raw.isValid()}")

# ── open ───────────────────────────────────────────────────────────────────
stamp("open: reading one feature of the points layer, iterator kept open")
iterator = points.getFeatures(QgsFeatureRequest())
next(iterator)
time.sleep(0.3)

result = {}


def read_raw():
    result["raw"] = read(raw)


worker = threading.Thread(target=read_raw)
worker.daemon = True
stamp("open: the raw table starts reading on its own connection")
worker.start()
worker.join(args.timeout)
stamp(f"open: raw table {'finished with ' + str(result.get('raw')) + ' rows' if 'raw' in result else f'DID NOT FINISH within {args.timeout}s'}")

# ── closed ─────────────────────────────────────────────────────────────────
stamp("closed: the points iterator is closed")
iterator = None
gc.collect()
worker.join(args.timeout)
stamp(f"closed: raw table {'finished with ' + str(result.get('raw')) + ' rows' if 'raw' in result else f'still not finished within {args.timeout}s'}")
del worker

# ── nested ─────────────────────────────────────────────────────────────────
stamp("nested: iterating the points layer and, per feature, the raw table (one thread)")
nested = {}


def read_nested():
    rounds = 0
    for _ in points.getFeatures(QgsFeatureRequest().setLimit(3)):
        nested[f"raw rows in round {rounds}"] = read(raw)
        rounds += 1
    nested["done"] = True


worker = threading.Thread(target=read_nested, daemon=True)
worker.start()
worker.join(args.timeout)
stamp(f"nested: {nested if 'done' in nested else f'DID NOT FINISH within {args.timeout}s — ' + str(nested)}")
