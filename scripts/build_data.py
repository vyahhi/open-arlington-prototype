"""Build a versioned Arlington atlas from MassGIS, USGS and OSM snapshots."""
from collections import defaultdict, Counter
from datetime import datetime, timezone
import gzip
import hashlib
import io
import json
import math
from pathlib import Path
import urllib.parse
import zipfile

import numpy as np
from pyproj import Transformer
import shapefile
import shapely
from shapely.geometry import shape, LineString, Polygon
from shapely.ops import polygonize, unary_union

from fetch_sources import ROOT, SOURCES, download, shape_archive, town_boundary
from geometry import project, rings

PUBLIC = ROOT / "public/data"
SNAPSHOT = "arlington-2026-12-28"
FEET_PER_M = 3937 / 1200
ORIGIN = (746000, 2977000)


def read_table(bundle, suffix, fields):
    name = next(n for n in bundle.namelist() if n.endswith(suffix+".dbf"))
    reader = shapefile.Reader(dbf=io.BytesIO(bundle.read(name)))
    return [r.as_dict() for r in reader.iterRecords(fields=fields)]


def read_geometries(path, suffix, fields):
    reader = shape_archive(path, suffix)
    attributes = [r.as_dict() for r in reader.iterRecords(fields=fields)]
    geometries = []
    for s in reader.iterShapes():
        geometry = shapely.make_valid(shape(s.__geo_interface__))
        if geometry.geom_type == "GeometryCollection":
            geometry = shapely.union_all([g for g in geometry.geoms if g.geom_type in ("Polygon", "MultiPolygon")])
        if geometry.is_empty:
            raise ValueError("Empty source geometry")
        geometries.append(project(geometry, 26986, 2249))
    return attributes, geometries


def imagery_date(value):
    value = str(value or "")
    if len(value) != 8:
        return "Unknown"
    year, month, day = value[:4], value[4:6], value[6:]
    return year if month == "00" else year+"-"+month if day == "00" else year+"-"+month+"-"+day


def terrain(boundary):
    west, south, east, north = boundary.bounds
    west, south, east, north = [math.floor(west/100)*100-600, math.floor(south/100)*100-600,
                                math.ceil(east/100)*100+600, math.ceil(north/100)*100+600]
    size = 1025  # A coarse export falls outside this project's mosaic scale range.
    url = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?" + urllib.parse.urlencode({
        "bbox": f"{west},{south},{east},{north}", "bboxSR": 2249, "imageSR": 2249,
        "size": f"{size},{size}", "format": "bsq", "pixelType": "F32", "f": "image",
        "adjustAspectRatio": "false",
        "interpolation": "RSP_BilinearInterpolation", "mosaicRule": json.dumps({
            "mosaicMethod": "esriMosaicNorthwest", "where": "Name = 'MA_CentralEastern_2021_B21'"})})
    raw = download(url, "terrain-georef.bsq").read_bytes()
    n = size*size
    if len(raw) != 4*n + math.ceil(n/8):
        raise ValueError(f"Unexpected USGS terrain response: {len(raw)} bytes")
    mask = np.unpackbits(np.frombuffer(raw[4*n:], dtype=np.uint8))[:n]
    if not mask.all():
        raise ValueError("Terrain contains missing pixels")
    values = np.frombuffer(raw[:4*n], dtype="<f4").astype(float).reshape(size, size)[::4, ::4] * FEET_PER_M
    dx, dy = (east-west)/size, (north-south)/size
    return {"west": west+dx/2-ORIGIN[0], "south": south+dy/2-ORIGIN[1], "east": east-dx/2-ORIGIN[0], "north": north-dy/2-ORIGIN[1],
            "size": 257, "values": np.round(values.ravel(), 1).tolist(), "unit": "US survey foot",
            "project": "MA_CentralEastern_2021_B21", "acquired": "2021-03-20 / 2021-04-24"}


def osm_layers(boundary):
    osm = json.loads((SOURCES / "osm.json").read_text())
    roads, areas, streams = [], [], []
    transform = Transformer.from_crs(4326, 2249, always_xy=True)
    context = boundary.buffer(400)
    relations_file = SOURCES / "osm-relations.json"
    member_ids = set()
    if relations_file.exists():
        relations = json.loads(relations_file.read_text())
        if relations.get("remark"):
            raise ValueError("Incomplete OSM relation extract")
        for element in relations["elements"]:
            tags = element.get("tags", {})
            if tags.get("type") != "multipolygon":
                continue
            outer, inner = [], []
            for member in element.get("members", []):
                points = member.get("geometry", [])
                if len(points) < 2:
                    continue
                xy = [transform.transform(p["lon"], p["lat"]) for p in points]
                (inner if member.get("role") == "inner" else outer).append(LineString(xy))
            if not outer:
                continue
            geom = unary_union(list(polygonize(unary_union(outer))))
            if inner:
                geom = geom.difference(unary_union(list(polygonize(unary_union(inner)))))
            geom = shapely.make_valid(geom)
            if geom.is_empty or not geom.intersects(context) or geom.geom_type not in ("Polygon", "MultiPolygon"):
                continue
            geom = geom.intersection(context)
            member_ids.update(m["ref"] for m in element.get("members", []) if m.get("type") == "way")
            areas.append({"id": element["id"], "name": tags.get("name", ""), "kind": "water" if tags.get("natural") == "water" else "park",
                          "rings": rings(geom, ORIGIN, .5)})
    for element in osm["elements"]:
        points = element.get("geometry", [])
        if len(points) < 2:
            continue
        xy = [transform.transform(p["lon"], p["lat"]) for p in points]
        line = LineString(xy)
        if not context.intersects(line):
            continue
        tags = element.get("tags", {})
        flat = [round(v, 1) for x, y in xy for v in (x-ORIGIN[0], y-ORIGIN[1])]
        if tags.get("highway"):
            kind = tags["highway"]
            if kind in ("proposed", "construction", "raceway"):
                continue
            roads.append({"id": element["id"], "name": tags.get("name", ""), "kind": kind, "xy": flat,
                          "surface": tags.get("surface"), "lanes": tags.get("lanes"),
                          "width": tags.get("width"), "oneway": tags.get("oneway"),
                          "sidewalk": tags.get("sidewalk")})
        elif tags.get("waterway"):
            streams.append({"name": tags.get("name", ""), "xy": flat})
        elif len(xy) > 3 and xy[0] == xy[-1]:
            if element["id"] in member_ids:
                continue
            geom = shapely.make_valid(Polygon(xy))
            if geom.geom_type not in ("Polygon", "MultiPolygon"):
                continue
            kind = "water" if tags.get("natural") == "water" else "park"
            areas.append({"id": element["id"], "name": tags.get("name", ""), "kind": kind,
                          "rings": rings(geom, ORIGIN, .5)})
    return {"roads": roads, "areas": areas, "streams": streams,
            "timestamp": osm.get("osm3s", {}).get("timestamp_osm_base"), "license": "ODbL-1.0"}


def main():
    PUBLIC.mkdir(parents=True, exist_ok=True)
    boundary = project(town_boundary(), 26986, 2249)
    source_boundary = rings(boundary, ORIGIN, 1)
    print("Loading native parcels and safe assessor columns", flush=True)
    parcel_bundle = zipfile.ZipFile(SOURCES / "parcels.zip")
    table = read_table(parcel_bundle, "M010Assess_CY26_FY26", ["LOC_ID", "SITE_ADDR", "USE_CODE", "STYLE", "STORIES", "YEAR_BUILT", "UNITS", "FY"])
    by_loc = defaultdict(list)
    for record in table:
        by_loc[str(record["LOC_ID"]).strip()].append(record)
    attrs, pgeom = read_geometries(SOURCES / "parcels.zip", "M010TaxPar_CY26_FY26", ["LOC_ID", "POLY_TYPE", "MAP_PAR_ID", "TOWN_ID"])
    parcels, geoms, search = [], [], []
    for record, geom in zip(attrs, pgeom):
        if record["POLY_TYPE"] not in ("FEE", "TAX"):
            continue
        loc = str(record["LOC_ID"]).strip()
        assess = by_loc.get(loc, [])
        addresses = sorted({str(a["SITE_ADDR"]).strip() for a in assess if a["SITE_ADDR"]})
        point = geom.representative_point()
        uses = sorted({str(a["USE_CODE"]).strip() for a in assess if a["USE_CODE"]})
        years = sorted({int(a["YEAR_BUILT"]) for a in assess if a["YEAR_BUILT"] and int(a["YEAR_BUILT"]) > 0})
        index = len(parcels)
        parcels.append({"id": loc, "map_id": record["MAP_PAR_ID"], "address": addresses[0] if addresses else "",
                        "addresses": addresses, "use_codes": uses, "years": years, "assessor_records": len(assess),
                        "area_sqft": round(geom.area), "xy": [round(point.x-ORIGIN[0], 1), round(point.y-ORIGIN[1], 1)],
                        "rings": rings(geom, ORIGIN, .5)})
        for address in addresses:
            search.append([address, index])
        geoms.append(geom)
    tree = shapely.STRtree(geoms)
    print(f"{len(parcels)} distinct native parcel polygons, {len(search)} addresses", flush=True)
    heights_file = PUBLIC / "heights.json"
    heights = {r["struct_id"]: r for r in json.loads(heights_file.read_text())} if heights_file.exists() else {}
    roofs_file = PUBLIC / "roofs.json"
    roofs = json.loads(roofs_file.read_text()) if roofs_file.exists() else {}
    attrs, bgeom = read_geometries(SOURCES / "structures.zip", "structures_poly_10", ["STRUCT_ID", "TOWN_ID", "SOURCEDATE", "SOURCETYPE", "AREA_SQ_FT"])
    buildings = []
    for row, (record, geom) in enumerate(zip(attrs, bgeom), 1):
        if int(record["TOWN_ID"]) != 10:
            continue
        point = geom.representative_point()
        candidates = tree.query(geom, predicate="intersects")
        overlaps = sorted([(int(i), geom.intersection(geoms[i]).area / geom.area) for i in candidates], key=lambda a:-a[1])
        overlaps = [[i, round(share, 3)] for i, share in overlaps if share > .01][:4]
        height = heights.get(str(record["STRUCT_ID"]), {})
        buildings.append({"id": str(record["STRUCT_ID"]), "row": row, "xy": [round(point.x-ORIGIN[0], 1), round(point.y-ORIGIN[1], 1)],
                          "rings": rings(geom, ORIGIN), "area_sqft": round(geom.area), "imagery_date": imagery_date(record["SOURCEDATE"]),
                          "source_type": record["SOURCETYPE"], "overlaps": overlaps,
                          "height_ft": round(height["height_m"]*FEET_PER_M, 1) if height.get("height_m") is not None else None,
                          "ground_ft": round(height["ground_navd88_m"]*FEET_PER_M, 1) if height.get("ground_navd88_m") is not None else None,
                          "roof_points": height.get("roof_points", 0), "ground_points": height.get("ground_points", 0),
                          "height_status": height.get("status", "not_measured"),
                          **({"roof": roofs[str(record["STRUCT_ID"])]} if str(record["STRUCT_ID"]) in roofs else {})})
    print("Fetching pinned terrain and processing OSM", flush=True)
    from town_data import merge_buildings, build_trees
    buildings, town_building_report = merge_buildings(buildings,
        [g for a, g in zip(attrs, bgeom) if int(a['TOWN_ID']) == 10], geoms)
    ground = terrain(boundary)
    layers = osm_layers(boundary)
    ll_to_grid = Transformer.from_crs(4326, 2249, always_xy=True)
    places = []
    for slug, name, lon, lat, description in [
        ("center", "Arlington Center", -71.1569, 42.4154, "Town Hall, the library, and the heart of Mass Ave."),
        ("east", "East Arlington", -71.1425, 42.4051, "Explore the streets around Capitol Square."),
        ("heights", "Arlington Heights", -71.1899, 42.4248, "Follow Mass Ave west toward the Heights."),
        ("spy-pond", "Spy Pond", -71.1528, 42.4078, "A neighborhood shaped by water and open space."),
        ("reservoir", "Arlington Reservoir", -71.1951, 42.4268, "Water, paths, and the western edge of town."),
        ("robbins", "Robbins Farm Park", -71.1752, 42.4104, "Look across the town from higher ground.")]:
        x, y = ll_to_grid.transform(lon, lat)
        places.append({"id": slug, "name": name, "xy": [round(x-ORIGIN[0], 1), round(y-ORIGIN[1], 1)], "description": description})
    sources = []
    for sidecar in sorted(SOURCES.rglob("*.source.json")):
        source_path = str(sidecar.relative_to(SOURCES)).removesuffix(".source.json")
        if not (source_path.startswith(("ept/", "town/")) or source_path in {
            "structures.zip", "parcels.zip", "boundary.zip", "osm.json", "osm-relations.json", "terrain-georef.bsq", "tnm-products.json"}):
            continue
        entry = json.loads(sidecar.read_text())
        entry["file"] = str(sidecar.relative_to(SOURCES)).removesuffix(".source.json")
        sources.append(entry)
    with_height = sum(b["height_ft"] is not None for b in buildings)
    canopy_path = PUBLIC / "canopy.json"
    canopy = json.loads(canopy_path.read_text()) if canopy_path.exists() else {"samples": []}
    town_trees, canopy, town_tree_report = build_trees(canopy)
    (PUBLIC/'town-validation.json').write_text(json.dumps({'buildings': town_building_report, 'trees': town_tree_report}, indent=2)+'\n')
    (PUBLIC/'town-trees.json').write_text(json.dumps(town_trees, separators=(',', ':'))+'\n')
    derived = []
    for name in ["heights.json", "canopy.json", "roofs.json", "height-validation.json", "roof-validation.json", "town-validation.json", "town-trees.json"]:
        path = PUBLIC / name
        if path.exists():
            raw = path.read_bytes()
            derived.append({"file": name, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)})
    meta = {"title": "Open Arlington", "snapshot": SNAPSHOT, "built": datetime.now(timezone.utc).isoformat(),
            "origin": list(ORIGIN), "crs": "EPSG:2249", "unit": "US survey foot", "fiscal_year": 2026,
            "counts": {"buildings": len(buildings), "parcels": len(parcels), "addresses": len(search), "heights": with_height,
                       "streets": len(layers["roads"]), "canopy_samples": len(canopy["samples"]),
                       "fitted_roofs": sum("roof" in b for b in buildings), "public_trees": len(town_trees),
                       "town_buildings_added": town_building_report['town_outlines_added'],
                       "town_height_records": sum(b['height_source']=='arlington-elevation-difference' for b in buildings)},
            "height_method": "USGS 2021 LiDAR where supported; Arlington TopHeight minus BaseElev for strong-match gaps and added town outlines",
            "height_limit": "Approximate derived heights; no field survey or local registration correction. Unknown heights are flat outlines.",
            "credits": ["Town of Arlington GIS", "MassGIS (Bureau of Geographic Information), Commonwealth of Massachusetts EOTSS", "USGS 3DEP", "© OpenStreetMap contributors, ODbL"],
            "sources": sources, "derived": derived}
    data = {"meta": meta, "boundary": source_boundary, "buildings": buildings, "parcels": parcels,
            "search": sorted(search), "terrain": ground, "osm": layers, "places": places, "canopy": canopy, 'trees': town_trees}
    raw = json.dumps(data, separators=(",", ":"), allow_nan=False).encode()
    (PUBLIC / "atlas.json.gz").write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))
    (PUBLIC / "manifest.json").write_text(json.dumps({**meta, "atlas_sha256": hashlib.sha256((PUBLIC / "atlas.json.gz").read_bytes()).hexdigest(),
        "atlas_bytes": (PUBLIC / "atlas.json.gz").stat().st_size}, indent=2) + "\n")
    print(json.dumps({"counts": meta["counts"], "bytes": len(raw), "compressed": (PUBLIC / "atlas.json.gz").stat().st_size}, indent=2), flush=True)


if __name__ == "__main__":
    main()
