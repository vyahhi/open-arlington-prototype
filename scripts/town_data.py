"""Merge public Arlington GIS without duplicating structures or inventing measurements."""
import json
import math
from collections import Counter
from datetime import datetime, timezone
import numpy as np
import shapely
from shapely.geometry import Polygon
from scipy.spatial import cKDTree
from fetch_sources import ROOT, SOURCES
from geometry import rings

ORIGIN = (746000, 2977000)
PUBLIC = ROOT/'public/data'


def records(name):
    pages = sorted((SOURCES/'town').glob(name+'-[0-9][0-9][0-9][0-9][0-9].json'))
    if not pages:
        raise ValueError('Run scripts/fetch_town.py before rebuilding the atlas')
    features = [f for page in pages for f in json.loads(page.read_text())['features']]
    count = json.loads((SOURCES/f'town/{name}-count.json').read_text())['count']
    assert len(features) == count
    assert len({f['attributes']['OBJECTID'] for f in features}) == count
    return features


def date(value):
    return datetime.fromtimestamp(value/1000, timezone.utc).isoformat() if value is not None else None


def number(value):
    return float(value) if isinstance(value, (int, float)) and math.isfinite(value) else None


def normalized_height(attributes):
    base, top = number(attributes.get('BaseElev')), number(attributes.get('TopHeight'))
    if base is None or top is None or top <= 0 or not .1 <= top-base <= 300:
        return None
    return round(top-base, 2)


def esri_polygon(geometry):
    polygons = [shapely.make_valid(Polygon(r)) for r in geometry['rings'] if len(r) >= 4]
    if len(polygons) == 1:
        return polygons[0]
    # Containment parity handles exterior rings, holes and separate parts, independently of winding.
    depth = [sum(other.contains(p) for j, other in enumerate(polygons) if i != j) for i, p in enumerate(polygons)]
    outside = shapely.union_all([p for p, d in zip(polygons, depth) if d % 2 == 0])
    holes = [p for p, d in zip(polygons, depth) if d % 2 == 1]
    return shapely.make_valid(outside.difference(shapely.union_all(holes))) if holes else outside


def merge_buildings(buildings, geometries, parcel_geometries):
    state_tree = shapely.STRtree(geometries)
    parcel_tree = shapely.STRtree(parcel_geometries)
    native, choices, added, compared, report = [], {}, [], [], Counter()
    for b in buildings:
        b['source'] = 'massgis'
        b['height_source'] = 'usgs-lidar-2021' if b['height_ft'] is not None else 'unknown'
    features = records('buildings')
    for feature in features:
        a = feature['attributes']
        if a.get('IsActive') == 'N':
            report['inactive_excluded'] += 1; continue
        geom = esri_polygon(feature['geometry'])
        if geom.is_empty or geom.geom_type not in ('Polygon', 'MultiPolygon'):
            raise ValueError(f'Invalid municipal structure {a["OBJECTID"]}')
        height = normalized_height(a)
        town = {'object_id': a['OBJECTID'], 'building_id': a.get('BldgID'),
            'structure_type': a.get('StrucType'), 'height_ft': height,
            'base_elevation_ft': number(a.get('BaseElev')), 'top_elevation_ft': number(a.get('TopHeight')),
            'source_data': a.get('SourceData'), 'edited': date(a.get('last_edited_date'))}
        report['usable_town_height_pairs'] += height is not None
        intersections = [(int(i), geom.intersection(geometries[i])) for i in state_tree.query(geom, predicate='intersects')]
        positive = [(i, p) for i, p in intersections if p.area > .01]
        coverage = shapely.union_all([p for _, p in positive]).area/geom.area if positive else 0
        strong = []
        for i, overlap in positive:
            native_share, state_share = overlap.area/geom.area, overlap.area/geometries[i].area
            if min(native_share, state_share) >= .75:
                strong.append((min(native_share, state_share), i, native_share, state_share))
        native.append((town, geom, coverage))
        if strong:
            score, i, town_share, state_share = max(strong)
            match = {**town, 'town_overlap': round(town_share, 4), 'massgis_overlap': round(state_share, 4)}
            if i not in choices or score > choices[i][0]:
                choices[i] = (score, match)
        elif coverage < .15:
            added.append((town, geom))
        else:
            report['represented_without_strong_height_match'] += 1
    for i, (_, town) in choices.items():
        b = buildings[i]; b['town'] = town
        if b['height_ft'] is not None and town['height_ft'] is not None:
            compared.append(town['height_ft']-b['height_ft'])
        if b['height_ft'] is None and town['height_ft'] is not None:
            b.update(height_ft=town['height_ft'], height_source='arlington-elevation-difference', height_status='town_elevation_difference')
            report['existing_missing_heights_filled'] += 1
    for town, geom in added:
        point = geom.representative_point()
        overlaps = [(int(i), geom.intersection(parcel_geometries[i]).area/geom.area)
            for i in parcel_tree.query(geom, predicate='intersects')]
        overlaps = [[i, round(share, 3)] for i, share in sorted(overlaps, key=lambda item: -item[1]) if share > .01][:4]
        height = town['height_ft']
        buildings.append({'id': f'arlington:{town["object_id"]}', 'row': town['object_id'],
            'source': 'arlington', 'xy': [round(point.x-ORIGIN[0], 1), round(point.y-ORIGIN[1], 1)],
            'rings': rings(geom, ORIGIN), 'area_sqft': round(geom.area), 'imagery_date': '2018',
            'source_type': town['structure_type'], 'overlaps': overlaps,
            'height_ft': height, 'ground_ft': town['base_elevation_ft'], 'roof_points': 0, 'ground_points': 0,
            'height_source': 'arlington-elevation-difference' if height is not None else 'unknown',
            'height_status': 'town_elevation_difference' if height is not None else 'invalid_town_elevations', 'town': town})
        report['town_outlines_added'] += 1
    report = {'town_structure_records': len(features), **dict(report), 'strong_state_town_matches': len(choices),
        'combined_structures': len(buildings), 'height_comparisons': len(compared),
        'town_minus_lidar_median_ft': round(float(np.median(compared)), 2) if compared else None,
        'town_minus_lidar_median_absolute_ft': round(float(np.median(np.abs(compared))), 2) if compared else None,
        'town_minus_lidar_p95_absolute_ft': round(float(np.percentile(np.abs(compared), 95)), 2) if compared else None,
        'rules': ['Keep existing LiDAR estimates and all original MassGIS structure IDs',
            'Transfer municipal heights only with at least 75% overlap in both directions',
            'Add native municipal outlines only when less than 15% is represented by state outlines',
            'Town height is TopHeight minus BaseElev, interpreted as feet; original values retained',
            'No claim that edited timestamps are roof acquisition dates']}
    return buildings, report


def build_trees(canopy):
    features = records('trees'); result = []; reasons = Counter()
    cloud = np.array(canopy.get('samples', []), dtype=float)
    nearest = cKDTree(cloud[:, :2]) if len(cloud) else None
    for feature in features:
        a = feature['attributes']
        if a.get('SpaceStatus') != 'Planted':
            reasons['not_planted'] += 1; continue
        if a.get('RemovedDate') is not None:
            reasons['planted_with_removal_date'] += 1; continue
        g = feature.get('geometry')
        if not g or number(g.get('x')) is None or number(g.get('y')) is None:
            reasons['missing_geometry'] += 1; continue
        xy = [round(g['x']-ORIGIN[0], 1), round(g['y']-ORIGIN[1], 1)]
        h, dbh = number(a.get('Height')), number(a.get('DBH'))
        height = h if h is not None and 1 <= h <= 180 else None
        dbh = dbh if dbh is not None and 0 < dbh <= 120 else None
        result.append({'id': f'arlington-tree:{a["OBJECTID"]}', 'object_id': a['OBJECTID'],
            'asset_id': a.get('AssetID'), 'xy': xy, 'common_name': a.get('CommonName') or a.get('CmnName'),
            'genus': a.get('Genus'), 'species': a.get('Species'), 'cultivar': a.get('Cultivar'),
            'height_ft': height, 'dbh_inches': dbh, 'status': 'Planted', 'removed': None,
            'location_type': a.get('SpaceType'), 'surface': a.get('SpaceMaterial'),
            'planted': date(a.get('PlantedDate')), 'edited': date(a.get('last_edited_date'))})
    # Inventory positions supersede nearby anonymous canopy peaks, without changing either source file.
    tree_index = cKDTree(np.array([r['xy'] for r in result]))
    distances, _ = tree_index.query(cloud[:, :2])
    background = [p for p, distance in zip(canopy['samples'], distances) if distance > 28]
    report = {'source_records': len(features), 'included_planted_trees': len(result), 'excluded': dict(reasons),
        'recorded_heights': sum(r['height_ft'] is not None for r in result),
        'original_canopy_peaks': len(cloud), 'background_canopy_peaks': len(background),
        'canopy_peaks_suppressed_near_inventory': int(np.count_nonzero(distances <= 28)),
        'suppression_distance_ft': 28, 'limits': ['Inventory status is a dated record, not proof of current tree survival',
            'Recorded heights and trunk diameters are preserved; crown shape is illustrative',
            'Missing heights remain null; rendering may use a clearly labelled display size']}
    return result, {**canopy, 'samples': background}, report
