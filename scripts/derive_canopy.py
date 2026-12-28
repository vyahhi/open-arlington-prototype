"""Derive canopy peaks from the same sampled 2021 USGS EPT point cloud.

Peaks are canopy samples, not an inventory of individual trees. Crown shapes
in the viewer are illustrative. No municipal tree data or species is used.
"""
import json
from pathlib import Path
import laspy
import numpy as np
from scipy.ndimage import maximum_filter
import shapely
from pyproj import Transformer
from shapely.geometry import shape

from fetch_sources import ROOT, SOURCES, town_boundary, shape_archive
from geometry import project, transformer

ORIGIN = (746000, 2977000)
STEP = 10.0


def main():
    boundary = project(town_boundary(), 26986, 2249)
    west, south, east, north = boundary.bounds
    cols, rows = int(np.ceil((east-west)/STEP))+1, int(np.ceil((north-south)/STEP))+1
    top = np.full((rows, cols), -np.inf, dtype=np.float32)
    t = transformer(3857, 2249)
    selection = json.loads((SOURCES/'ept/selection.json').read_text())
    for i, key in enumerate(selection['nodes']):
        path = SOURCES/'ept/data'/f'{key}.laz'
        data = laspy.read(path)
        use = np.asarray(data.classification)==5
        if not use.any():
            continue
        x, y = t.transform(np.asarray(data.x)[use], np.asarray(data.y)[use])
        z = np.asarray(data.z)[use]*3937/1200
        c, r = np.floor((x-west)/STEP).astype(int), np.floor((y-south)/STEP).astype(int)
        keep=(c>=0)&(c<cols)&(r>=0)&(r<rows)
        np.maximum.at(top,(r[keep],c[keep]),z[keep])
        if i%500==0:
            print(f'Canopy points {i}/{len(selection["nodes"])} nodes',flush=True)
    peaks=(top==maximum_filter(top,size=5,mode='constant',cval=-np.inf))&np.isfinite(top)
    r,c=np.nonzero(peaks)
    x,y=west+(c+.5)*STEP,south+(r+.5)*STEP
    inside=shapely.contains_xy(boundary,x,y)
    x,y,z=x[inside],y[inside],top[r[inside],c[inside]]
    # Exclude peaks on structure outlines; class-5 misclassification can occur
    # along building walls/roof edges in the automatically classified source.
    reader=shape_archive(SOURCES/'structures.zip','structures_poly_10')
    buildings=[project(shapely.make_valid(shape(g.__geo_interface__)),26986,2249).buffer(4) for g in reader.iterShapes()]
    point_ids,_=shapely.STRtree(buildings).query(shapely.points(x,y),predicate='within')
    good=np.ones(len(x),bool);good[np.unique(point_ids)]=False
    samples=[[round(float(a-ORIGIN[0]),1),round(float(b-ORIGIN[1]),1),round(float(h),1)] for a,b,h in zip(x[good],y[good],z[good])]
    output={'source':'USGS MA_CentralEastern_1_2021 EPT','year':2021,'samples':samples,
            'method':'Class-5 maxima on a 10 ft raster, 5-cell neighborhood; exclude building outlines +4 ft',
            'limits':'Canopy peaks, not individually verified trees. EPT depth-10 sample; crown geometry is illustration. Species unknown.'}
    p=ROOT/'public/data/canopy.json';p.write_text(json.dumps(output,separators=(',',':'))+'\n')
    print(f'{len(samples)} canopy peaks',flush=True)


if __name__=='__main__':
    main()
