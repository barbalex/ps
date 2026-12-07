#!/usr/bin/env python3
"""What QGIS itself picks for the companion's layers — through the Browser panel's code.

The window tells a user that QGIS takes each layer's key by itself
(src/renderer/texts.ts, "In QGIS"). This is the check behind that sentence:
the model the Browser panel shows, asked for every view of the `gis` schema,
the way the panel lists them — the key and the geometry type QGIS puts into
each layer's data source — and whether a layer made from that loads. With the
connection's SSL mode left at its default, as a user leaves it.

    python3 scripts/qgis-browser-check.py [--port 55432]

Against an agent that is running and has applied every stage. It reads only.
Its own QGIS profile keeps the user's untouched. The layers are one per
project, subproject and place level, named as the app names them
(src/agent/fieldViews.ts): which there are is read from the database's catalog,
and the Browser panel's list is held to it. Each layer's key, type and load
are tried — of more than fifty layers, the first and the last five and every
fiftieth between them.
"""

import argparse
import json
import os
import sys
import tempfile
import time

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
# a profile of its own: nothing of the user's QGIS configuration is touched
os.environ["QGIS_CUSTOM_CONFIG"] = tempfile.mkdtemp(prefix="ps-companion-qgis-browser-")

from qgis.core import (  # noqa: E402
    Qgis,
    QgsApplication,
    QgsBrowserModel,
    QgsDataItem,
    QgsDataSourceUri,
    QgsLayerItem,
    QgsSettings,
    QgsVectorLayer,
    QgsWkbTypes,
)
from qgis.PyQt.QtCore import QCoreApplication, QModelIndex  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--port", default="55432")
args = parser.parse_args()

result = {"qgis": Qgis.QGIS_VERSION, "checks": {}}


def check(name, ok, **details):
    result["checks"][name] = {"ok": bool(ok), **details}
    print(("PASS " if ok else "FAIL ") + name + ("" if not details else " — " + json.dumps(details, default=str)))
    return ok


# what the views are, from the database's catalog: the key is each view's
# first column, its type is its geometry column's
import psycopg2  # noqa: E402

with psycopg2.connect(
    host="127.0.0.1", port=args.port, dbname="postgres", user="postgres", password="postgres"
) as connection, connection.cursor() as cursor:
    cursor.execute(
        """
        SELECT c.relname, a.attname,
          (SELECT format_type(g.atttypid, g.atttypmod) FROM pg_attribute g
             WHERE g.attrelid = c.oid AND g.attname = 'geometry') AS geometry
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = 1 AND NOT a.attisdropped
        WHERE n.nspname = 'gis' AND c.relkind = 'v' AND c.relname <> 'field_columns'
        """
    )
    EXPECTED = {
        name: (key, geometry[geometry.index("(") + 1 : geometry.index(",")])
        for name, key, geometry in cursor.fetchall()
    }

app = QgsApplication([], False)
app.initQgis()

settings = QgsSettings()
for key, value in (
    ("host", "127.0.0.1"),
    ("port", args.port),
    ("database", "postgres"),
    ("username", "postgres"),
    ("password", "postgres"),
    # as the connection dialog leaves it
    ("sslmode", QgsDataSourceUri.SslPrefer),
):
    settings.setValue(f"PostgreSQL/connections/companion/{key}", value)

model = QgsBrowserModel()


def settle(parent, seconds=120.0, at_least=0):
    """lets the model fill a parent's rows; how many there are. Until it has
    `at_least`, is filling no more and the count holds: with many layers QGIS
    takes its time, and a schema shows nothing for seconds while it asks —
    a count that does not change says nothing yet"""
    end = time.time() + seconds
    seen, still = -1, 0
    while time.time() < end:
        QCoreApplication.processEvents()
        time.sleep(0.02)
        if model.canFetchMore(parent):
            model.fetchMore(parent)
            still = 0
            continue
        count = model.rowCount(parent)
        if count != seen:
            seen, still = count, 0
            continue
        item = model.dataItem(parent)
        if count < at_least or (
            item is not None and item.state() == QgsDataItem.Populating
        ):
            still = 0
            continue
        still += 1
        if still > 25:
            return count
    return seen


# the connection's children, by name: schemas, and their layers
connection = None
try:
    model.initialize()
    settle(QModelIndex())
    for row in range(model.rowCount()):
        index = model.index(row, 0)
        if model.dataItem(index) is not None and str(model.data(index)) == "PostgreSQL":
            settle(index)
            for inner in range(model.rowCount(index)):
                if str(model.data(model.index(inner, 0, index))) == "companion":
                    connection = model.index(inner, 0, index)
except Exception as error:  # noqa: BLE001
    check("the browser reaches the connection", False, error=str(error))

layers = {}
schemas = {}
if connection is not None:
    settle(connection)
    for row in range(model.rowCount(connection)):
        schema_index = model.index(row, 0, connection)
        schema = str(model.data(schema_index))
        # every layer the catalog has, or the wait was in vain
        settle(schema_index, at_least=len(EXPECTED) if schema == "gis" else 1)
        schemas[schema] = model.rowCount(schema_index)
        if schema != "gis":
            continue
        for inner in range(model.rowCount(schema_index)):
            item = model.dataItem(model.index(inner, 0, schema_index))
            if isinstance(item, QgsLayerItem):
                for mime in item.mimeUris():
                    uri = QgsDataSourceUri(mime.uri)
                    layers[item.name()] = uri

if layers:
    check("the connection lists the layers of gis, and nothing else", sorted(layers) == sorted(EXPECTED),
          layers=sorted(layers))
    check("the other schemas are listed too, public among them", "public" in schemas, schemas=schemas)

    # every layer's key, type and load — of very many, a sample: the first
    # and the last five, and every fiftieth between them
    names = sorted(layers)
    looked_at = names if len(names) <= 50 else sorted(set(names[:5] + names[-5:] + names[::50]))
    wrong = {}
    loaded = {}
    for name in looked_at:
        uri = layers[name]
        key, wkb = EXPECTED[name]
        layer = QgsVectorLayer(uri.uri(), name, "postgres")
        seen = (
            uri.keyColumn().strip('"'),
            QgsWkbTypes.displayString(uri.wkbType()),
            layer.isValid(),
            QgsWkbTypes.displayString(layer.wkbType()) if layer.isValid() else None,
            layer.crs().authid() if layer.isValid() else None,
        )
        loaded[name] = {"features": layer.featureCount(), "crs": seen[4]}
        if seen[:3] != (key, wkb, True) or seen[3] != wkb or seen[4] != "EPSG:4326":
            wrong[name] = {"key": seen[0], "type": seen[1], "valid": seen[2], "wkbType": seen[3], "crs": seen[4]}
        layer.deleteLater()
    check("QGIS takes each layer's key by itself, and its type", not wrong, wrong=wrong,
          looked_at=len(looked_at), of=len(names))
    check("each layer looked at loads, with the SSL mode a user leaves", all(row["features"] >= 0 for row in loaded.values()),
          looked_at=len(loaded),
          features={name: row["features"] for name, row in sorted(loaded.items())} if len(loaded) <= 50 else None)
else:
    check("the browser lists the layers of gis", False, schemas=schemas)

# the model lets go of its items before QGIS goes: left to QGIS with a
# thousand of them, QGIS crashed on exit
index = connection = schema_index = None
model = None
end = time.time() + 2
while time.time() < end:
    QCoreApplication.processEvents()
    time.sleep(0.02)
app.exitQgis()
failed = [name for name, c in result["checks"].items() if c.get("ok") is False]
print("\nsummary:", "all passed" if not failed else f"FAILED: {failed}")
sys.exit(1 if failed else 0)
