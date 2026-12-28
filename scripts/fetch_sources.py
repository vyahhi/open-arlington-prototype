"""Fetch publicly reusable source snapshots. Raw archives remain git-ignored."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sys
import time
import urllib.parse
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT / "sources"
SOURCES.mkdir(exist_ok=True)
STATE = "https://s3.us-east-1.amazonaws.com/download.massgis.digital.mass.gov/shapefiles/"
ARCHIVES = {
    "structures.zip": STATE + "structures/structures_poly_10.zip",
    "parcels.zip": STATE + "l3parcels/L3_SHP_M010_ARLINGTON.zip",
    "boundary.zip": STATE + "state/townssurvey_shp.zip",
}


def download(url, relative):
    path = SOURCES / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        for attempt in range(3):
            try:
                request = urllib.request.Request(url, headers={"User-Agent": "OpenArlington/0.1 public GIS research"})
                with urllib.request.urlopen(request, timeout=120) as response, path.with_suffix(".part").open("wb") as out:
                    while chunk := response.read(1024 * 1024):
                        out.write(chunk)
                path.with_suffix(".part").replace(path)
                break
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    sidecar = path.with_suffix(path.suffix + ".source.json")
    if not sidecar.exists():
        sidecar.write_text(json.dumps({"url": url, "retrieved": datetime.now(timezone.utc).isoformat(),
                                       "sha256": digest, "bytes": path.stat().st_size}, indent=2) + "\n")
    elif json.loads(sidecar.read_text())["sha256"] != digest:
        raise ValueError(f"Source changed locally: {path}")
    return path


def shape_archive(path, suffix):
    import shapefile
    bundle = zipfile.ZipFile(path)
    name = next(n[:-4] for n in bundle.namelist() if n.lower().endswith(suffix.lower()+".shp"))
    import io
    return shapefile.Reader(**{ext: io.BytesIO(bundle.read(name+"."+ext)) for ext in ("shp", "shx", "dbf")})


def town_boundary():
    from shapely.geometry import shape
    reader = shape_archive(SOURCES / "boundary.zip", "TOWNSSURVEY_POLYM")
    for record, geom in zip(reader.iterRecords(), reader.iterShapes()):
        if int(record.as_dict()["TOWN_ID"]) == 10:
            return shape(geom.__geo_interface__)
    raise ValueError("Arlington boundary not found")


def fetch_lidar():
    import numpy as np
    import shapely
    from shapely.geometry import box
    from pyproj import Transformer
    boundary = town_boundary()
    transform = Transformer.from_crs(26986, 4326, always_xy=True)
    ll = shapely.transform(boundary, lambda xy: np.column_stack(transform.transform(xy[:, 0], xy[:, 1])))
    west, south, east, north = ll.bounds
    url = "https://tnmaccess.nationalmap.gov/api/v1/products?" + urllib.parse.urlencode({
        "datasets": "Lidar Point Cloud (LPC)", "bbox": f"{west-.002},{south-.002},{east+.002},{north+.002}",
        "max": 100, "outputFormat": "JSON"})
    index = json.loads(download(url, "tnm-products.json").read_text())
    if index.get("total", 0) > 100:
        raise ValueError("TNM pagination required")
    tiles = []
    for item in index["items"]:
        if "MA_CentralEastern_2021_B21" not in item.get("downloadURL", ""):
            continue
        bounds = item["boundingBox"]
        if not ll.buffer(.0005).intersects(box(bounds["minX"], bounds["minY"], bounds["maxX"], bounds["maxY"])):
            continue
        tiles.append(item)
    (SOURCES / "selected-lidar.json").write_text(json.dumps(tiles, indent=2) + "\n")
    print(f"Lidar: {len(tiles)} tiles, {sum(t.get('sizeInBytes') or 0 for t in tiles)/1e9:.2f} GB", flush=True)
    # The index pins the original LAS project. measure_heights.py reads its
    # spatially indexed USGS EPT mirror instead of downloading every full tile.
    print("Original lidar project indexed; point data will come from USGS EPT", flush=True)


def fetch_osm():
    query = '[out:json][timeout:90];(way["highway"](42.394,-71.207,42.442,-71.127);way["natural"="water"](42.394,-71.207,42.442,-71.127);way["leisure"="park"](42.394,-71.207,42.442,-71.127);way["natural"="wood"](42.394,-71.207,42.442,-71.127);way["waterway"](42.394,-71.207,42.442,-71.127););out tags geom;'
    for host in ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]:
        try:
            path = download(host + "?" + urllib.parse.urlencode({"data": query}), "osm.json")
            data = json.loads(path.read_text())
            if "remark" in data or not data.get("elements"):
                raise ValueError("Incomplete OSM extract")
            print(f"OSM: {len(data['elements'])} ways", flush=True)
            relations = '[out:json][timeout:90];(relation["natural"="water"](42.394,-71.207,42.442,-71.127);relation["leisure"="park"](42.394,-71.207,42.442,-71.127);relation["natural"="wood"](42.394,-71.207,42.442,-71.127););out body geom;'
            relation_path = download(host + "?" + urllib.parse.urlencode({"data": relations}), "osm-relations.json")
            if "remark" in json.loads(relation_path.read_text()):
                raise ValueError("Incomplete OSM relation extract")
            return
        except Exception as error:
            print(f"OSM endpoint: {error}", flush=True)
    raise RuntimeError("No complete OSM extract")


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(lambda pair: download(pair[1], pair[0]), ARCHIVES.items()))
    print("State archives ready", flush=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = [pool.submit(fetch_lidar), pool.submit(fetch_osm)]
        for task in tasks:
            task.result()
