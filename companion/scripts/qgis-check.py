#!/usr/bin/env python3
"""A run-through of the real QGIS against the companion's database.

Phase A of local-postgis-sync-proposal.md (§12): QGIS's PostGIS provider,
without a window, the way the desktop code paths run it — loading, reading,
a spatial filter, rendering, several layers over several connections at once,
editing through the view, and seeing the server's row arrive through the
sync. Against an agent that is running and has applied every stage:

    python3 scripts/qgis-check.py [--port 55432] [--place <uuid>] [--no-restore]

The layers are one per project, subproject and place level, named as the app
names them (src/agent/fieldViews.ts): which there are is the database's to
say, and the script reads them from its catalog. It reads the largest layer
of places' points, moves one place of it — the one named, or the first — and
moves it back; both go through the server's geometry import. Its own QGIS
profile keeps the user's untouched; the images it renders go to a temporary
folder.
"""

import argparse
import json
import os
import sys
import tempfile
import time

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
# a profile of its own: nothing of the user's QGIS configuration is touched
os.environ["QGIS_CUSTOM_CONFIG"] = tempfile.mkdtemp(prefix="ps-companion-qgis-")

from qgis.core import (  # noqa: E402
    Qgis,
    QgsApplication,
    QgsCoordinateReferenceSystem,
    QgsDataSourceUri,
    QgsFeature,
    QgsFeatureRequest,
    QgsGeometry,
    QgsMapRendererCustomPainterJob,
    QgsMapSettings,
    QgsPointXY,
    QgsProject,
    QgsProviderRegistry,
    QgsRectangle,
    QgsVectorDataProvider,
    QgsVectorLayer,
    QgsWkbTypes,
)
from qgis.PyQt.QtCore import QSize  # noqa: E402
from qgis.PyQt.QtGui import QColor, QImage, QPainter  # noqa: E402

parser = argparse.ArgumentParser()
parser.add_argument("--port", default="55432")
parser.add_argument("--place", default=None, help="the place to move; by default the first of the layer read")
parser.add_argument("--no-restore", action="store_true")
parser.add_argument("--out", default=tempfile.mkdtemp(prefix="ps-companion-qgis-out-"))
args = parser.parse_args()
os.makedirs(args.out, exist_ok=True)

result = {"qgis": None, "checks": {}, "timings_ms": {}}


def check(name, ok, **details):
    result["checks"][name] = {"ok": bool(ok), **details}
    print(("PASS " if ok else "FAIL ") + name + ("" if not details else " — " + json.dumps(details, default=str)))
    return ok


class Timer:
    def __enter__(self):
        self.start = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.ms = round((time.perf_counter() - self.start) * 1000)


# ── QGIS, without a window ─────────────────────────────────────────────────

app = QgsApplication.instance()
if app is None:
    QgsApplication.setPrefixPath("/usr", True)
    app = QgsApplication([], False)
    app.initQgis()
result["qgis"] = Qgis.QGIS_VERSION
providers = QgsProviderRegistry.instance().providerList()
if not check("provider", "postgres" in providers, providers=[p for p in providers if p in ("postgres", "ogr")]):
    sys.exit(1)


# ── the layers, from the database's catalog ────────────────────────────────
# One per project, subproject and place level: a layer's key is its first
# column, and its geometry type is the column's. Read with psycopg2, for the
# list only.

import psycopg2  # noqa: E402
import psycopg2.sql  # noqa: E402

WKB = {
    "MultiPoint": QgsWkbTypes.MultiPoint,
    "MultiLineString": QgsWkbTypes.MultiLineString,
    "MultiPolygon": QgsWkbTypes.MultiPolygon,
    "GeometryCollection": QgsWkbTypes.GeometryCollection,
}


def connected():
    return psycopg2.connect(host="127.0.0.1", port=args.port, dbname="postgres", user="postgres", password="postgres")


def catalog():
    """the layers of the gis schema: name, key, geometry type — and how many rows each has"""
    layers = []
    with connected() as connection, connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT c.relname, a.attname,
              (SELECT format_type(g.atttypid, g.atttypmod) FROM pg_attribute g
                 WHERE g.attrelid = c.oid AND g.attname = 'geometry') AS geometry
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = 1 AND NOT a.attisdropped
            WHERE n.nspname = 'gis' AND c.relkind = 'v' AND c.relname <> 'field_columns'
            ORDER BY 1
            """
        )
        for name, key, geometry in cursor.fetchall():
            cursor.execute(psycopg2.sql.SQL("SELECT count(*) FROM gis.{}").format(psycopg2.sql.Identifier(name)))
            layers.append(
                {
                    "name": name,
                    "key": key,
                    "type": geometry[geometry.index("(") + 1 : geometry.index(",")],
                    "rows": cursor.fetchone()[0],
                }
            )
    return layers


def holding(layers, key, value):
    """the layers, in the catalog's order, that have the row of a key's value"""
    found = []
    with connected() as connection, connection.cursor() as cursor:
        for layer in layers:
            cursor.execute(
                psycopg2.sql.SQL("SELECT 1 FROM gis.{} WHERE {} = %s LIMIT 1").format(
                    psycopg2.sql.Identifier(layer["name"]), psycopg2.sql.Identifier(key)
                ),
                (value,),
            )
            if cursor.fetchone() is not None:
                found.append(layer)
    return found


def first_of(layer, key):
    with connected() as connection, connection.cursor() as cursor:
        cursor.execute(
            psycopg2.sql.SQL("SELECT {}::text FROM gis.{} ORDER BY 1 LIMIT 1").format(
                psycopg2.sql.Identifier(key), psycopg2.sql.Identifier(layer["name"])
            )
        )
        return cursor.fetchone()[0]


def uri(layer, key=None, typed=True, schema="gis"):
    """the data source QGIS is given for a layer — or, with a key that is not one, what the dialog faces with a view"""
    u = QgsDataSourceUri()
    u.setConnection("127.0.0.1", args.port, "postgres", "postgres", "postgres", QgsDataSourceUri.SslDisable)
    u.setDataSource(schema, layer["name"], "geometry", "", layer["key"] if key is None else key)
    if typed:
        u.setSrid("4326")
        u.setWkbType(WKB[layer["type"]])
    return u.uri()


def load(name, layer, **kw):
    return QgsVectorLayer(uri(layer, **kw), name, "postgres")


# the synced table itself, as the browser's schema holds it: not a layer, but readable
raw_places = {"name": "places", "key": "place_id", "type": "GeometryCollection"}


layers = catalog()
places_points = [row for row in layers if row["key"] == "place_id" and row["type"] == "MultiPoint" and row["rows"] > 0]
places_polygons = [row for row in layers if row["key"] == "place_id" and row["type"] == "MultiPolygon" and row["rows"] > 0]
if not check("the database has layers of places, as points and as polygons", places_points and places_polygons, layers=layers):
    sys.exit(1)
# read the largest: the most rows for the reading, the rendering and the four at once
largest = max(places_points, key=lambda row: row["rows"])
polygons_of = max(places_polygons, key=lambda row: row["rows"])
# the place to move: the one named, in the layer of points that has it — or
# the first of the layer read
if args.place is None:
    main = largest
    args.place = first_of(main, "place_id")
else:
    with_the_place = {row["name"] for row in holding(places_points, "place_id", args.place)}
    if not check("the place named is in a layer of points", bool(with_the_place), place=args.place):
        sys.exit(1)
    main = next(row for row in places_points if row["name"] in with_the_place)
check("the layer read", main["rows"] > 0, layer=main["name"], rows=main["rows"], place=args.place)


# ── 1. load ────────────────────────────────────────────────────────────────

with Timer() as t_load:
    layer = load(main["name"], main)
valid = layer.isValid()
check(
    "load with the key named",
    valid,
    uri=uri(main)[:60] + "…",
    wkb=QgsWkbTypes.displayString(layer.wkbType()) if valid else None,
    crs=layer.crs().authid() if valid else None,
    errors=[e.message() for e in layer.dataProvider().errors()] if not valid else [],
)
result["timings_ms"]["load_layer"] = t_load.ms

# the same without a key: what the window's dialog faces with a view
nokey = QgsVectorLayer(uri(main, key="", typed=False), "nokey", "postgres")
result["checks"]["view_without_key"] = {
    "valid": nokey.isValid(),
    "errors": [e.message() for e in nokey.dataProvider().errors()],
}

if valid:
    caps = layer.dataProvider().capabilities()
    names = {
        "ChangeGeometries": QgsVectorDataProvider.ChangeGeometries,
        "ChangeAttributeValues": QgsVectorDataProvider.ChangeAttributeValues,
        "AddFeatures": QgsVectorDataProvider.AddFeatures,
        "DeleteFeatures": QgsVectorDataProvider.DeleteFeatures,
    }
    check(
        "capabilities",
        True,
        change_geometries=bool(caps & names["ChangeGeometries"]),
        change_attributes=bool(caps & names["ChangeAttributeValues"]),
        add=bool(caps & names["AddFeatures"]),
        delete=bool(caps & names["DeleteFeatures"]),
    )

    # ── 2. read ────────────────────────────────────────────────────────────

    with Timer() as t_count:
        count = layer.featureCount()
    with Timer() as t_read:
        features = [f for f in layer.getFeatures(QgsFeatureRequest())]
    with_geometry = sum(1 for f in features if f.hasGeometry() and not f.geometry().isNull())
    extents = layer.extent()
    check(
        "read",
        len(features) == main["rows"] and len(features) > 0 and with_geometry == len(features),
        layer=main["name"],
        feature_count=count,
        read=len(features),
        with_geometry=with_geometry,
        extent=[round(v, 4) for v in (extents.xMinimum(), extents.yMinimum(), extents.xMaximum(), extents.yMaximum())],
    )
    result["timings_ms"]["feature_count"] = t_count.ms
    result["timings_ms"]["read_all"] = t_read.ms

    # a spatial filter, as a map at a scale uses it
    center = extents.center()
    small = QgsRectangle(center.x() - 0.05, center.y() - 0.05, center.x() + 0.05, center.y() + 0.05)
    with Timer() as t_rect:
        in_rect = [f for f in layer.getFeatures(QgsFeatureRequest().setFilterRect(small))]
    check("spatial filter", 0 < len(in_rect) < len(features), in_rect=len(in_rect))
    result["timings_ms"]["spatial_filter"] = t_rect.ms

    # ── 3. render ──────────────────────────────────────────────────────────

    def render(layers, path, size=(900, 700)):
        settings = QgsMapSettings()
        settings.setLayers(layers)
        full = QgsRectangle(layers[0].extent())
        for other in layers[1:]:
            full.combineExtentWith(other.extent())
        settings.setExtent(full)
        settings.setOutputSize(QSize(*size))
        settings.setBackgroundColor(QColor("white"))
        settings.setDestinationCrs(layers[0].crs())
        image = QImage(QSize(*size), QImage.Format_ARGB32)
        image.fill(QColor("white"))
        with Timer() as t_render:
            painter = QPainter(image)
            job = QgsMapRendererCustomPainterJob(settings, painter)
            job.start()
            job.waitForFinished()
            painter.end()
        image.save(path)
        return t_render.ms

    ms = render([layer], os.path.join(args.out, "qgis-render-points.png"))
    result["timings_ms"]["render_one_layer"] = ms
    check("render one layer", os.path.exists(os.path.join(args.out, "qgis-render-points.png")), ms=ms)

    # ── 4. several layers at once, over several connections ───────────────

    polygons = load(polygons_of["name"], polygons_of)
    raw = load("places", raw_places, schema="public")
    second_points = load(main["name"] + "_again", main)
    ms = render([layer, second_points, polygons], os.path.join(args.out, "qgis-render-many.png"))
    result["timings_ms"]["render_three_layers_parallel"] = ms
    check(
        "several layers at once",
        polygons.isValid() and second_points.isValid() and raw.isValid(),
        raw_places_valid=raw.isValid(),
        raw_places_rows=raw.featureCount() if raw.isValid() else None,
        ms=ms,
    )

    # an open edit on one layer while the others read
    layer.startEditing()
    fid = None
    for f in layer.getFeatures(QgsFeatureRequest().setFilterExpression(f'"place_id" = \'{args.place}\'')):
        fid = f.id()
        original = f.geometry()
    layer.changeGeometry(fid, QgsGeometry.fromPointXY(QgsPointXY(center.x(), center.y())))
    others = [len([1 for _ in other.getFeatures()]) for other in (second_points, polygons, raw)]
    layer.rollBack()
    check("an open edit does not block the others", others[0] == len(features), counts=others)

    # ── 4b. four layers at the same time, each on its own connection ──────

    import threading

    concurrent = [
        load("c1_points", main),
        load("c2_points", main),
        load("c3_polygons", polygons_of),
        load("c4_raw_places", raw_places, schema="public"),
    ]
    rounds = 8
    totals = [None] * len(concurrent)
    per_round = [[] for _ in concurrent]
    provider_errors = [None] * len(concurrent)

    def read_everything(index, concurrent_layer):
        count = 0
        for _ in range(rounds):
            this_round = 0
            for feature in concurrent_layer.getFeatures(QgsFeatureRequest()):
                if feature.hasGeometry() and not feature.geometry().isNull():
                    this_round += 1
            per_round[index].append(this_round)
            count += this_round
        totals[index] = count
        provider_errors[index] = [e.message()[:160] for e in concurrent_layer.dataProvider().errors()][:6]

    expected = []
    for other in concurrent:
        expected.append(sum(1 for f in other.getFeatures(QgsFeatureRequest()) if f.hasGeometry() and not f.geometry().isNull()))
    workers = [threading.Thread(target=read_everything, args=(i, other)) for i, other in enumerate(concurrent)]
    with Timer() as t_concurrent:
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join()
    result["timings_ms"]["four_layers_concurrently"] = t_concurrent.ms
    check(
        "four layers at the same time",
        totals == [e * rounds for e in expected] and not any(provider_errors),
        per_layer_rows=expected,
        read=totals,
        per_round=per_round,
        provider_errors=provider_errors,
        ms=t_concurrent.ms,
    )

    # ── 5. edit through the view ───────────────────────────────────────────

    target = None
    for f in layer.getFeatures(QgsFeatureRequest().setFilterExpression(f'"place_id" = \'{args.place}\'')):
        target = f
    if target is None:
        check("find the place", False, place=args.place)
    else:
        target = QgsFeature(target)
        pt = target.geometry().asPoint() if not target.geometry().isMultipart() else target.geometry().asMultiPoint()[0]
        moved = QgsGeometry.fromPointXY(QgsPointXY(pt.x() + 0.00005, pt.y() + 0.00005))
        layer.startEditing()
        changed = layer.changeGeometry(target.id(), moved)
        with Timer() as t_commit:
            committed = layer.commitChanges()
        errors = list(layer.commitErrors())
        if not committed:
            layer.rollBack()
        check("move a place, save", changed and committed, ms=t_commit.ms, errors=errors)
        result["timings_ms"]["commit_one_geometry"] = t_commit.ms

        # the view shows the pending edit at once
        invalid = [0]

        def current():
            """the place as the layer sees it now: (edit_state, geometry), or None"""
            layer.reload()
            feature = layer.getFeature(target.id())
            if not feature.isValid() or not feature.hasGeometry() or feature.geometry().isNull():
                invalid[0] += 1
                return None
            return feature["edit_state"], feature.geometry()

        seen = current()
        check(
            "the edit shows at once",
            seen is not None and seen[1].asPoint().distance(moved.asPoint()) < 1e-9,
            edit_state=seen[0] if seen else None,
        )

        # anything but the geometry is refused
        name_index = layer.fields().indexOf("name")
        layer.startEditing()
        layer.changeAttributeValue(target.id(), name_index, "changed from QGIS")
        committed_attributes = layer.commitChanges()
        attribute_errors = list(layer.commitErrors())
        if not committed_attributes:
            layer.rollBack()
        check("an attribute change is refused", not committed_attributes, errors=[m for m in attribute_errors][:2])

        layer.startEditing()
        layer.deleteFeature(target.id())
        committed_delete = layer.commitChanges()
        delete_errors = list(layer.commitErrors())
        if not committed_delete:
            layer.rollBack()
        check("a delete is refused", not committed_delete, errors=[m for m in delete_errors][:2])

        def no_edit_pending(state):
            return state is None or (not isinstance(state, str) and state.isNull())

        # wait for the server's row: the view's edit_state is NULL again
        waited_from = time.perf_counter()
        arrived_ms = None
        while time.perf_counter() - waited_from < 30:
            seen = current()
            if seen is not None and no_edit_pending(seen[0]):
                arrived_ms = round((time.perf_counter() - waited_from) * 1000)
                break
            time.sleep(0.25)
        seen = current()
        check(
            "the server's row arrives while QGIS is connected",
            arrived_ms is not None and seen is not None and seen[1].asPoint().distance(moved.asPoint()) < 1e-9,
            waited_ms=arrived_ms,
            reads_without_the_feature=invalid[0],
        )

        # ── 6. back again: the same path restores the place ────────────────

        if not args.no_restore:
            layer.startEditing()
            layer.changeGeometry(target.id(), QgsGeometry.fromPointXY(pt))
            restored_commit = layer.commitChanges()
            if not restored_commit:
                layer.rollBack()
            restored_ms = None
            waited_from = time.perf_counter()
            while time.perf_counter() - waited_from < 30:
                seen = current()
                if (
                    seen is not None
                    and no_edit_pending(seen[0])
                    and seen[1].asPoint().distance(pt) < 1e-9
                ):
                    restored_ms = round((time.perf_counter() - waited_from) * 1000)
                    break
                time.sleep(0.25)
            check("restored", restored_commit and restored_ms is not None, waited_ms=restored_ms)

with open(os.path.join(args.out, "qgis-result.json"), "w") as handle:
    json.dump(result, handle, indent=2, default=str)

failed = [name for name, c in result["checks"].items() if isinstance(c, dict) and c.get("ok") is False]
print("\nsummary:", "all passed" if not failed else f"FAILED: {failed}")
print("timings (ms):", json.dumps(result["timings_ms"]))
app.exitQgis()
sys.exit(1 if failed else 0)
