"""Derive approximate heights from 2021 USGS class-6 roof/class-2 ground.

Uses the ground-ring / roof-percentile method described by OpenMedford's
lidar work. Does not import municipal heights. Registration is not adjusted;
coverage and source-vintage limitations remain explicit. Raw point clouds
and intermediates are git-ignored; only per-structure measurements ship.
"""
import csv
import json

import laspy
import numpy as np
import shapely
from shapely.geometry import shape

from fetch_sources import SOURCES, ROOT, shape_archive
from geometry import project
from geometry import transformer
from ept import selected_nodes


def polygons():
    reader = shape_archive(SOURCES / "structures.zip", "structures_poly_10")
    attributes, geometries = [], []
    for record, geom in zip(reader.iterRecords(fields=["STRUCT_ID", "TOWN_ID"]), reader.iterShapes()):
        attrs = record.as_dict()
        if int(attrs["TOWN_ID"]) != 10:
            continue
        geometry = shapely.make_valid(shape(geom.__geo_interface__))
        if geometry.is_empty:
            raise ValueError("Empty structure geometry")
        attributes.append(attrs)
        geometries.append(project(geometry, 26986, 6348))
    return attributes, geometries


def group_values(ids, z, destination):
    if not len(ids):
        return
    order = np.argsort(ids)
    ids, z = ids[order], z[order]
    cuts = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1], True])
    for a, b in zip(cuts[:-1], cuts[1:]):
        destination.setdefault(int(ids[a]), []).append(z[a:b].astype(np.float32))


def main():
    attributes, geometries = polygons()
    roof_polys = [g.buffer(-.5) if not g.buffer(-.5).is_empty else g for g in geometries]
    ground_polys = [g.buffer(5).difference(g.buffer(1)) for g in geometries]
    roof_tree, ground_tree = shapely.STRtree(roof_polys), shapely.STRtree(ground_polys)
    roofs, grounds = {}, {}
    mercator = [project(g, 6348, 3857) for g in geometries]
    bounds = shapely.total_bounds(mercator)
    metadata, nodes = selected_nodes([float(bounds[0]-15), float(bounds[1]-15), -20,
                                     float(bounds[2]+15), float(bounds[3]+15), 250])
    convert = transformer(3857, 6348)
    for count, (key, path) in enumerate(nodes):
        data = laspy.read(path)
        classes = np.asarray(data.classification)
        for classification, tree, result in [(6, roof_tree, roofs), (2, ground_tree, grounds)]:
            use = classes == classification
            if not use.any():
                continue
            x, y = convert.transform(np.asarray(data.x)[use], np.asarray(data.y)[use])
            z = np.asarray(data.z)[use]
            point_idx, poly_idx = tree.query(shapely.points(x, y), predicate="within")
            group_values(poly_idx, z[point_idx], result)
        if count % 30 == 0:
            print(f"EPT measured {count+1}/{len(nodes)} nodes", flush=True)
    output = []
    for index, (attrs, geom) in enumerate(zip(attributes, geometries)):
        roof = np.concatenate(roofs.get(index, [np.array([])]))
        ground = np.concatenate(grounds.get(index, [np.array([])]))
        base = float(np.median(ground)) if len(ground) >= 10 else None
        top = float(np.percentile(roof, 99)) if len(roof) >= 20 else None
        p90 = float(np.percentile(roof, 90)) if len(roof) >= 20 else None
        height = top-base if top is not None and base is not None else None
        status = "estimated"
        if len(roof) < 20:
            status = "insufficient_roof_points"
        elif base is None:
            status = "insufficient_ground_points"
        elif not 1 <= height <= 80:
            status = "height_out_of_range"
        density = len(roof) / max(roof_polys[index].area, 1)
        if status == "estimated" and density < .5:
            status = "sparse_roof_coverage"
        output.append({"struct_id": str(attrs["STRUCT_ID"]), "height_m": round(height, 3) if status == "estimated" else None,
                       "ground_navd88_m": round(base, 3) if base is not None else None,
                       "roof_p99_navd88_m": round(top, 3) if top is not None else None,
                       "roof_p90_navd88_m": round(p90, 3) if p90 is not None else None,
                       "roof_points": len(roof), "ground_points": len(ground), "roof_density": round(density, 2),
                       "status": status, "method": "class6-p99-minus-class2-ring-median", "source_year": 2021})
    public = ROOT / "public/data"
    public.mkdir(parents=True, exist_ok=True)
    (public / "heights.json").write_text(json.dumps(output, separators=(",", ":")) + "\n")
    from collections import Counter
    report = {"total": len(output), "statuses": dict(Counter(r["status"] for r in output)),
              "method": "Roof class 6, 0.5 m inset, p99; ground class 2 in 1–5 m ring, median",
              "limits": ["Approximate roof height, not a survey", "No local registration correction",
                         "2011–2025 outlines may disagree with 2021 lidar", "Ground ring can differ on slopes"],
              "ept_nodes": len(nodes), "ept_max_depth": 10,
              "sampling": "USGS EPT ancestors through depth 10, approximately 0.93 m nominal sample spacing locally; not full density"}
    (public / "height-validation.json").write_text(json.dumps(report, indent=2) + "\n")
    (ROOT / "docs").mkdir(exist_ok=True)
    sample = sorted([r for r in output if r["height_m"] is not None], key=lambda r:r["height_m"])
    sample = [sample[round((len(sample)-1)*i/31)] for i in range(32)]
    with (ROOT / "docs/height-sample.csv").open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(sample[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(sample)
    print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
