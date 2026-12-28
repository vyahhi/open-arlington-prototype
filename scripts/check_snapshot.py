"""Offline snapshot validation, including an independent endpoint terrain check."""
from collections import Counter
import gzip
import hashlib
import json
import math
from pathlib import Path
import statistics

ROOT = Path(__file__).resolve().parents[1]


def ground(terrain, x, north):
    size = terrain['size']
    c = max(0, min(size-1.000001, (x-terrain['west'])/(terrain['east']-terrain['west'])*(size-1)))
    r = max(0, min(size-1.000001, (terrain['north']-north)/(terrain['north']-terrain['south'])*(size-1)))
    i,j = int(c),int(r)
    u,v = c-i,r-j
    a = terrain['values']
    return a[j*size+i]*(1-u)*(1-v)+a[j*size+i+1]*u*(1-v)+a[(j+1)*size+i]*(1-u)*v+a[(j+1)*size+i+1]*u*v


def main():
    packed = (ROOT/'public/data/atlas.json.gz').read_bytes()
    data = json.loads(gzip.decompress(packed))
    manifest = json.loads((ROOT/'public/data/manifest.json').read_text())
    assert hashlib.sha256(packed).hexdigest()==manifest['atlas_sha256'], 'Atlas hash mismatch'
    for derived in manifest.get('derived', []):
        raw=(ROOT/'public/data'/derived['file']).read_bytes()
        assert hashlib.sha256(raw).hexdigest()==derived['sha256'], f"Derived file mismatch: {derived['file']}"
        assert len(raw)==derived['bytes']
    for kind in ('buildings','parcels'):
        records=data[kind]
        assert len(records)==data['meta']['counts'][kind]
        assert len({r['id'] for r in records})==len(records)
    assert len(data['search'])==data['meta']['counts']['addresses']
    assert all(data['parcels'][index] for _,index in data['search'])
    measurements = [b for b in data['buildings'] if b['height_ft'] is not None]
    assert len(measurements)==data['meta']['counts']['heights']
    for b in measurements:
        if b['height_source']=='usgs-lidar-2021':
            assert 3.28<=b['height_ft']<=262.5 and b['roof_points']>=20 and b['ground_points']>=10
        else:
            assert b['height_source']=='arlington-elevation-difference' and .1<=b['height_ft']<=300
            assert abs(b['height_ft']-(b['town']['top_elevation_ft']-b['town']['base_elevation_ft']))<.011
            if b['source']=='massgis':
                assert min(b['town']['town_overlap'],b['town']['massgis_overlap'])>=.75
    assert len(data['trees'])==data['meta']['counts']['public_trees']
    assert len({t['id'] for t in data['trees']})==len(data['trees'])
    assert all(t['status']=='Planted' and t['removed'] is None for t in data['trees'])
    roofs=[b for b in data['buildings'] if 'roof' in b]
    assert len(roofs)==data['meta']['counts'].get('fitted_roofs',0)
    for b in roofs:
        r=b['roof']
        assert b['height_ft'] is not None and r['points']>=80
        assert r['kind']=='lidar-fitted-gable' and r['source_year']==2021
        assert r['fit_p90_ft']<=1.5 and r['held_out_p90_ft']<=1.7
        assert .2<=r['left']<=1.5 and .2<=r['right']<=1.5
        assert abs(math.hypot(*r['normal'])-1)<.00001
    assert data['terrain']['unit']=='US survey foot'
    assert data['terrain']['project']=='MA_CentralEastern_2021_B21'
    assert all(math.isfinite(v) and -100<v<1000 for v in data['terrain']['values'])
    assert any(a['name']=='Spy Pond' for a in data['osm']['areas']), 'Missing multipolygon water'
    references=json.loads((ROOT/'tests/fixtures/terrain-reference.json').read_text())
    errors=[abs(ground(data['terrain'],x,north)-expected) for x,north,expected in references['points']]
    assert statistics.median(errors)<3, 'Terrain registration median error exceeds 3 ft'
    assert max(errors)<15, 'Terrain registration sample error exceeds 15 ft'
    diffs=[b['ground_ft']-ground(data['terrain'],*b['xy']) for b in data['buildings'] if b['ground_ft']is not None]
    assert statistics.median(map(abs,diffs))<3, 'Lidar ground and terrain registration disagree'
    sorted_diff=sorted(map(abs,diffs))
    large=[b for b in data['buildings'] if b['area_sqft']>=650]
    report={'kind':'internal consistency and cross-endpoint terrain registration; not independent roof validation',
            'height_records':len(measurements),'all_structures':len(data['buildings']),
            'coverage_percent':len(measurements)/len(data['buildings'])*100,
            'structures_at_least_650sqft':len(large),
            'coverage_at_least_650sqft_percent':sum(b['height_ft']is not None for b in large)/len(large)*100,
            'ground_vs_smoothed_dem_median_signed_ft':statistics.median(diffs),
            'ground_vs_smoothed_dem_median_absolute_ft':statistics.median(map(abs,diffs)),
            'ground_vs_smoothed_dem_p95_absolute_ft':sorted_diff[round((len(sorted_diff)-1)*.95)],
            'terrain_reference_points':len(errors),'terrain_reference_median_abs_ft':statistics.median(errors),
            'terrain_reference_max_abs_ft':max(errors),
            'canopy_peaks':len(data.get('canopy',{}).get('samples',[])),
            'town_public_shade_trees':len(data['trees']),
            'town_outline_additions':data['meta']['counts']['town_buildings_added'],
            'height_sources':dict(Counter(b['height_source'] for b in measurements)),
            'lidar_fitted_simple_gables':len(roofs),
            'independent_field_or_plan_roof_validation':False}
    (ROOT/'docs/validation.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report,indent=2))


if __name__=='__main__':
    main()
