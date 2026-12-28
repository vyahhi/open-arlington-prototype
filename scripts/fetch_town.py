"""Fetch owner-authorized public Arlington GIS with an explicit attribute allowlist."""
import json
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from fetch_sources import download

BASE = 'https://services2.arcgis.com/s1Sh73K7qtP9JdrG/arcgis/rest/services/'
LAYERS = {
    'buildings': ('Arlington_Structures_(view)/FeatureServer/4',
        ['OBJECTID', 'BldgID', 'LOC_ID', 'StrucType', 'SourceData', 'BaseElev', 'LowHeight', 'TopHeight', 'IsActive', 'last_edited_date']),
    'trees': ('Public_Shade_Trees/FeatureServer/0',
        ['OBJECTID', 'AssetID', 'CommonName', 'CmnName', 'Genus', 'Species', 'Cultivar', 'DBH', 'Height', 'SpaceStatus', 'SpaceType', 'SpaceMaterial', 'RemovedDate', 'PlantedDate', 'last_edited_date']),
}


def fetch_layer(name, specification):
    path, allowed = specification
    url = BASE + path
    meta = json.loads(download(url+'?f=json', f'town/{name}-metadata.json').read_text())
    fields = {f['name'] for f in meta['fields']}
    selected = [f for f in allowed if f in fields]
    count = json.loads(download(url+'/query?'+urllib.parse.urlencode({
        'f': 'json', 'where': '1=1', 'returnCountOnly': 'true'}), f'town/{name}-count.json').read_text())['count']
    seen = set()
    for offset in range(0, count, 1000):
        query = {'f': 'json', 'where': '1=1', 'outFields': ','.join(selected),
            'returnGeometry': 'true', 'outSR': 2249, 'orderByFields': 'OBJECTID ASC',
            'resultOffset': offset, 'resultRecordCount': 1000}
        page = json.loads(download(url+'/query?'+urllib.parse.urlencode(query),
            f'town/{name}-{offset:05d}.json').read_text())
        if page.get('error') or not page.get('features'):
            raise ValueError(f'Incomplete town {name} page {offset}: {page.get("error")}')
        for record in page['features']:
            oid = record['attributes']['OBJECTID']
            if oid in seen:
                raise ValueError('Duplicate object ID in paginated town snapshot')
            seen.add(oid)
        print(f'Town {name}: {len(seen)}/{count}', flush=True)
    if len(seen) != count:
        raise ValueError(f'Town {name} count mismatch')


if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda item: fetch_layer(*item), LAYERS.items()))
