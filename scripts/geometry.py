"""Shared coordinate helpers, adapted from OpenMedford massgis/atlas.py.

Copyright (c) 2026 Cambridge parcel atlas contributors, MIT license.
See THIRD_PARTY_NOTICES.md. All display coordinates are local US survey feet.
"""
import numpy as np
from pyproj import Transformer
import shapely
from functools import lru_cache


@lru_cache(maxsize=16)
def transformer(source, target):
    return Transformer.from_crs(source, target, always_xy=True)


def project(geometry, source, target):
    transform = transformer(source, target)
    return shapely.transform(geometry, lambda xy: np.column_stack(transform.transform(xy[:, 0], xy[:, 1])))


def rings(geometry, origin, tolerance=.25):
    """Polygons with holes; tenths of a foot relative to a local origin.

    Closing duplicate vertices are omitted, as in OpenMedford's atlas contract.
    """
    if geometry.is_empty:
        return []
    geometry = geometry.simplify(tolerance, preserve_topology=True)
    parts = geometry.geoms if geometry.geom_type == "MultiPolygon" else [geometry]
    out = []
    for part in parts:
        if part.geom_type != "Polygon":
            continue
        polygon = []
        for ring in [part.exterior, *part.interiors]:
            flat, last = [], None
            for x, y in list(ring.coords)[:-1]:
                point = (round((x-origin[0])*10), round((y-origin[1])*10))
                if point != last:
                    flat.extend(point)
                    last = point
            if len(flat) >= 6:
                polygon.append(flat)
        if polygon:
            out.append(polygon)
    return out
