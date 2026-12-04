#!/usr/bin/env python3
"""What QGIS sends to the server: loads one layer, reads, idles, reads again.
Used with server.mjs --debug, to see the statements in the server's log."""

import os
import sys
import tempfile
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

port = sys.argv[1] if len(sys.argv) > 1 else "55432"
idle_seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 4
edit = "--edit" in sys.argv

app = QgsApplication([], False)
app.initQgis()


def stamp(message):
    print(f"{time.perf_counter():.3f} {message}", flush=True)


uri = QgsDataSourceUri()
uri.setConnection("127.0.0.1", port, "postgres", "postgres", "postgres", QgsDataSourceUri.SslDisable)
uri.setDataSource("gis", "places_points", "geometry", "", "place_id")
uri.setSrid("4326")
uri.setWkbType(QgsWkbTypes.Type.MultiPoint)

stamp("load")
layer = QgsVectorLayer(uri.uri(), "points", "postgres")
stamp(f"loaded valid={layer.isValid()}")
stamp(f"count={layer.featureCount()}")
n = sum(1 for _ in layer.getFeatures(QgsFeatureRequest()))
stamp(f"read {n}")
stamp(f"idle {idle_seconds}s")
time.sleep(idle_seconds)
n = sum(1 for _ in layer.getFeatures(QgsFeatureRequest()))
stamp(f"read again {n}")
if edit:
    for feature in layer.getFeatures(QgsFeatureRequest().setLimit(1)):
        stamp("startEditing")
        layer.startEditing()
        stamp("changeGeometry")
        layer.changeGeometry(feature.id(), feature.geometry())
        time.sleep(1)
        stamp("commit")
        stamp(f"commit result {layer.commitChanges()} errors {list(layer.commitErrors())}")
stamp("idle again")
time.sleep(idle_seconds)
stamp("exit")
