"""Conservatively fit simple gables to the existing, sampled 2021 USGS roof returns.

This is a model fit, not a roof survey. Only near-rectangular, single-part outlines
with good two-sided support and a held-out residual check receive a profile.
Complex/flat/unsupported roofs retain their existing mass; heights are unchanged.
"""
import json
from collections import Counter
import laspy
import numpy as np
import shapely
from measure_heights import polygons
from geometry import project, transformer
from fetch_sources import ROOT, SOURCES

FEET = 3937 / 1200
ORIGIN = np.array([746000, 2977000])


def fit_gable(points, geom, height):
    center = np.array([geom.centroid.x, geom.centroid.y]) - ORIGIN
    xy, z = points[:, :2] - center, points[:, 2]
    rectangle = np.asarray(geom.minimum_rotated_rectangle.exterior.coords)[:4, :2]
    best = None
    for edge in [rectangle[1]-rectangle[0], rectangle[2]-rectangle[1]]:
        normal = edge / np.linalg.norm(edge)
        v = xy @ normal
        # Hold out one fifth of returns; the check is against LiDAR, not independent field truth.
        train = np.arange(len(v)) % 5 != 0
        if train.sum() < 60:
            continue
        span = np.ptp(v)
        flat_error = np.percentile(np.abs(z-np.median(z)), 90)
        for ridge in np.linspace(np.quantile(v, .30), np.quantile(v, .70), 9):
            a = np.column_stack([np.ones(len(v)), v, np.abs(v-ridge)])
            coef = np.linalg.lstsq(a[train], z[train], rcond=None)[0]
            for _ in range(3):
                residual = z[train] - a[train] @ coef
                weight = np.minimum(1, .65 / np.maximum(np.abs(residual), .01))
                coef = np.linalg.lstsq(a[train]*weight[:, None], z[train]*weight, rcond=None)[0]
            left, right = coef[1]-coef[2], -(coef[1]+coef[2])
            if not (.20 <= left <= 1.5 and .20 <= right <= 1.5):
                continue
            if min(np.count_nonzero(v < ridge), np.count_nonzero(v > ridge)) < 25:
                continue
            residual = np.abs(z-a@coef)
            p90 = np.percentile(residual, 90)
            held = np.percentile(residual[~train], 90)
            if p90 > 1.5 or held > 1.7 or np.median(residual) > .6 or p90 > flat_error*.45:
                continue
            boundary = np.asarray(geom.exterior.coords)[:, :2] - ORIGIN - center
            vv = boundary @ normal - ridge
            drops = np.where(vv < 0, -vv*left, vv*right)
            rise = float(np.max(drops))
            if not (2.5 <= rise <= min(height*.55, 20)) or height-rise < 8:
                continue
            if best is None or held < best[0]:
                best = (held, {"kind": "lidar-fitted-gable", "origin": np.round(center, 2).tolist(),
                    "normal": np.round(normal, 6).tolist(), "ridge": round(float(ridge), 2),
                    "left": round(float(left), 4), "right": round(float(right), 4),
                    "rise_ft": round(rise, 2), "fit_p90_ft": round(float(p90), 2),
                    "held_out_p90_ft": round(float(held), 2), "points": len(points), "source_year": 2021})
    return best[1] if best else None


def main():
    attributes, shapes = polygons()
    heights = {r['struct_id']: r for r in json.loads((ROOT/'public/data/heights.json').read_text())}
    candidates, attrs, geometries = [], [], []
    for record, shape in zip(attributes, shapes):
        h = heights[str(record['STRUCT_ID'])].get('height_m')
        if h is None or shape.geom_type != 'Polygon' or shape.interiors or not 45 < shape.area < 600:
            continue
        if shape.area/shape.minimum_rotated_rectangle.area < .86:
            continue
        geom = project(shape, 6348, 2249)
        candidates.append(geom.buffer(-1.6)); attrs.append(record); geometries.append(geom)
    tree = shapely.STRtree(candidates)
    selection = json.loads((SOURCES/'ept/selection.json').read_text())
    convert = transformer(3857, 2249)
    clouds = {}
    nodes = sorted(selection['nodes'])
    print(f'Roof candidates: {len(candidates)}; reading {len(nodes)} cached EPT nodes', flush=True)
    for count, key in enumerate(nodes):
        data = laspy.read(SOURCES/'ept/data'/f'{key}.laz')
        use = np.asarray(data.classification) == 6
        if not use.any():
            continue
        x, y = convert.transform(np.asarray(data.x)[use], np.asarray(data.y)[use])
        z = np.asarray(data.z)[use] * FEET
        point, poly = tree.query(shapely.points(x, y), predicate='within')
        if len(point):
            order = np.argsort(poly); poly, point = poly[order], point[order]
            cuts = np.flatnonzero(np.r_[True, poly[1:] != poly[:-1], True])
            for a, b in zip(cuts[:-1], cuts[1:]):
                idx = point[a:b]
                clouds.setdefault(int(poly[a]), []).append(np.column_stack([x[idx]-ORIGIN[0], y[idx]-ORIGIN[1], z[idx]]))
        if count % 300 == 0:
            print(f'Roof returns: {count+1}/{len(nodes)} nodes', flush=True)
    output = {}
    reasons = Counter()
    for i, (record, geom) in enumerate(zip(attrs, geometries)):
        points = np.concatenate(clouds.get(i, [np.empty((0, 3))]))
        if len(points) < 80:
            reasons['insufficient_roof_returns'] += 1; continue
        roof = fit_gable(points, geom, heights[str(record['STRUCT_ID'])]['height_m']*FEET)
        if roof:
            output[str(record['STRUCT_ID'])] = roof
        else:
            reasons['not_a_supported_simple_gable'] += 1
        if i % 1500 == 0:
            print(f'Roof fits: {i+1}/{len(attrs)} candidates; {len(output)} accepted', flush=True)
    public = ROOT/'public/data'
    (public/'roofs.json').write_text(json.dumps(output, separators=(',', ':'))+'\n')
    report = {'method': 'robust two-plane gable fit to sampled class-6 USGS roof returns',
        'candidates': len(candidates), 'accepted': len(output), 'rejected': dict(reasons),
        'source_year': 2021, 'ept_max_depth': selection['max_depth'],
        'acceptance': {'min_points': 80, 'min_points_each_side': 25, 'fit_p90_max_ft': 1.5,
            'held_out_p90_max_ft': 1.7, 'min_slope': .2, 'max_slope': 1.5},
        'limits': ['Only simple near-rectangular gables; no dormers, hips or complex roofs',
            'Held-out errors use the same LiDAR acquisition; not independent roof accuracy',
            'Measured building p99 height retained as ridge height',
            'No new municipal data or source imagery; existing 2021 sampled returns only']}
    (public/'roof-validation.json').write_text(json.dumps(report, indent=2)+'\n')
    print(json.dumps(report, indent=2), flush=True)


if __name__ == '__main__':
    main()
