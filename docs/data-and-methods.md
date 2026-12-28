# Data and methods — first private preview

Snapshot: `arlington-2026-12-28`. See [`public/data/manifest.json`](../public/data/manifest.json) for actual source URLs, dates, byte counts and hashes. Native state archives and federal point-cloud responses remain in ignored local storage.

## Source choice

The initial research found 18,500 town structure records, with a probable roof-elevation interpretation for `TopHeight − BaseElev`. A 24-location comparison supported elevation in feet, but the town's formal vertical metadata and redistribution terms remained unresolved. Consequently, this build uses the explicitly reusable state/federal route. No town-derived building heights or municipal tree inventory enter the runtime data.

MassGIS native polygons and assessor tables are ingested separately. Only `FEE`/`TAX` parcel polygons are drawn. Their 12,592 identities are unique in this snapshot; condominium/other assessor addresses remain multiple associations with their original parcel. A structure links to parcels through measured polygon overlap, not a one-building/one-lot assumption.

Source geometry is Massachusetts State Plane Mainland meters (EPSG:26986), transformed to a local EPSG:2249 US survey foot grid. The drawing origin is `(746000, 2977000)`; coordinates are rounded to tenths of a foot for compact rendering. Original structure IDs, snapshot and source row are retained. Source imagery dates are not treated as construction dates. Most state outlines retain 2011 dates, with selected updates through April 2025; May 2026 is the package revision date.

## Heights

The federal project is `MA_CentralEastern_2021_B21`, work unit `MA_CentralEastern_1_2021`, spring 2021. It is read through the USGS public Entwine Point Tiles mirror. EPT horizontal coordinates are Web Mercator and are transformed to NAD83(2011) UTM 19N for measurements; source Z values are meters. All hierarchy ancestor levels through depth 10 are included, not just leaf nodes. The depth limit implies approximately 0.93 m nominal horizontal sample spacing locally, not full-density processing. Source point distribution remains nonuniform.

For each state outline:

1. Use class-6 building returns within a 0.5 m inset (the original polygon when the inset would disappear).
2. Use class-2 ground returns in the 1–5 m exterior ring.
3. Subtract median ground elevation from the 99th percentile roof elevation.
4. Require 20 roof returns, 10 ground returns, at least 0.5 sampled roof returns per square meter, and a height between 1 and 80 meters. Otherwise keep a reason and no displayed height.

13,491 structures meet these rules. 1,695 do not: 1,692 lack roof returns, two have sparse roof coverage, and one lacks ground returns. Coverage is 88.84% overall and 99.58% for structures at least 650 sq ft. This is evidence coverage, not an independently established accuracy percentage.

Limitations: no field/plan validation or local registration correction; classification errors, trees over roofs, additions/demolitions between the outline and lidar dates, and sloping ground can affect results. The 32-record CSV is a stratified numerical sample, not a completed survey review. A very tall roof feature can affect p99. Building masses are flat-topped and windows are generic illustrations.

## Terrain and georeferencing

The terrain export is restricted to the 2021 project. A 1025-pixel raster is sampled to a 257-square display grid and converted separately from meters to US survey feet. Pixel-center bounds are preserved. The request explicitly sets `adjustAspectRatio=false`; the service otherwise expands a rectangular bounding box when asked for a square image, which would misregister the hills. A coarse 257-pixel request also fell outside the pinned project's usable mosaic scale and returned empty pixels; the builder rejects missing data.

The corrected terrain agrees with the 24 independent-endpoint federal samples to a median absolute 0.39 ft (largest 3.71 ft). Across all structures with ground measurements, the lidar-ring ground versus the smoothed DEM has median absolute difference 0.43 ft and 95th percentile 2.50 ft. These check units and registration, not roof accuracy. See [validation.json](validation.json). Building bases follow the smoothed display terrain; the measured height is retained.

## Canopy and landscape

18,555 canopy peaks come from class-5 high-vegetation returns on a 10 ft grid, taking local maxima in a five-cell neighborhood and excluding mapped buildings plus a 4 ft buffer. The renderer filters implausible height differences against the terrain. These are canopy samples, not individual verified trees; crowns/trunks are illustrative and species are unknown.

OSM ways supply streets and paths. Multipolygon relations are assembled with outer and inner members so Spy Pond and other complex water/park features are present. Geometry is context-clipped around the town. Road widths are category defaults and are illustration, not measured curbs. Coverage can be incomplete. The OSM object remains separately identified and ODbL licensed.

## Verification scope

The offline checks validate complete identities, address and overlap references, measurement support, missing-height behavior, privacy field allowlists, plausible terrain and independent endpoint registration. Browser checks cover source cards, searches, shared view restoration, layers and walking in desktop and phone-size Chromium. Actual phone hardware, independent roof accuracy, current zoning, live transit and detailed facade correctness have not been verified.

No live municipal service is required at runtime. This remains a dated research visualization, not a survey or regulatory determination.
