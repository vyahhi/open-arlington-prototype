# Open Arlington

A source-linked 3D atlas of **Arlington, Massachusetts**. Explore townwide building masses, parcels, terrain, streets, paths, water and lidar canopy; search an address, inspect its record, or walk nearby.

This is the first public research preview. It is independent of the Town of Arlington, MassGIS and USGS. Source dates differ; heights are approximate lidar estimates, not survey measurements.

**Live site: [vyahhi.github.io/open-arlington/](https://vyahhi.github.io/open-arlington/)**

![Open Arlington atlas](docs/screenshots/atlas.png)

## Run it

Node 22.12+ or Node 24 is recommended. The dated data snapshot is included; opening the app requires no API key, GIS software, Python, or external map requests.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite (usually <http://127.0.0.1:5173>). Build a static distribution with `npm run build`, then inspect it using `npm run preview`.

## Included

- 15,186 MassGIS structure outlines and 12,592 native parcel polygons.
- 15,655 searchable site addresses from FY2026 assessor data; no owner or mailing information.
- 13,491 approximate roof-height estimates from 2021 USGS lidar. The remaining structures stay flat outlines. Coverage is 99.58% for outlines at least 650 sq ft; 88.84% across all structures including small outbuildings.
- 1,004 simple gable profiles fitted to the existing roof returns, with point-support and held-out residual checks. Complex and unsupported roofs keep simplified masses; the height estimates are unchanged.
- Real terrain, OpenStreetMap streets/paths/park and water multipolygons, and 18,555 lidar canopy peaks. Canopy peaks are not an inventory of individual trees.
- Atlas orbit/pan/zoom, a 2D view, keyboard and on-screen walking controls, record inspection, height/year colors, layer switches, and links that restore the selected record and viewpoint.
- An immersive Walk with sun shadows, a procedural sky, textured asphalt and paving, nearby facade trim/glazing/doors, illustrative sidewalk sections and parked cars, and canopy detail that varies with distance. These finishes are illustration, not photographs or a facade survey.
- No audio, account system, analytics, paid tiles or external runtime services.

Drag to orbit; right drag to pan; scroll to zoom. In Walk, drag to look and use WASD/arrows or on-screen buttons to move. Press `/` to search and Escape to close a record.

## Verify

```sh
npm test
python3 scripts/check_snapshot.py
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
npx playwright install chromium
npm run test:e2e
npm run build
```

The browser suite checks desktop and phone-sized Chromium layouts, address search, source records, layer changes, shared links, and walking. It does not claim testing on physical phone hardware. Dataset checks verify identities, measurement support, privacy field allowlists, multipolygon water, terrain registration, and the snapshot hash.

See [validation results](docs/validation.json), [height sample](docs/height-sample.csv), and [methods and limits](docs/data-and-methods.md). No independent field or plan-based roof accuracy study has been completed.

An optional GitHub Actions definition is provided at [ci/github-actions-check.yml](ci/github-actions-check.yml). It is a template, not an active workflow: the current GitHub token does not have workflow-installation scope. The checks above have been run locally.

## Rebuild the data

The raw source cache is ignored by Git. Reproduction uses Python 3.13 and approximately 1 GB of cloud point/cache data; upstream endpoints may change or throttle. Each downloaded response has a URL, retrieval timestamp and SHA-256 sidecar. Review a new source edition before replacing the included snapshot.

```sh
uv venv --python python3.13 .venv
uv pip install --python .venv/bin/python -r requirements.txt
.venv/bin/python scripts/fetch_sources.py
.venv/bin/python scripts/measure_heights.py
.venv/bin/python scripts/derive_roofs.py
.venv/bin/python scripts/derive_canopy.py
.venv/bin/python scripts/build_data.py
.venv/bin/python scripts/check_snapshot.py
```

The point reader selects the USGS `MA_CentralEastern_1_2021` EPT cloud through depth 10, including every ancestor level. This is a sampled cloud, not full-density LAS processing. The build never imports Arlington's municipal building-height or tree layers, whose redistribution terms were not confirmed in the earlier audit.

The native parcel package contains additional public assessor columns. The build reads only an explicit attribute allowlist; raw archives must remain under ignored `sources/`. Do not commit that directory.

## Sources, licenses and credits

- [MassGIS Building Structures](https://www.mass.gov/info-details/massgis-data-building-structures-2-d), [native Level 3 parcels](https://www.mass.gov/info-details/massgis-data-property-tax-parcels), and [municipal boundary](https://www.mass.gov/info-details/massgis-data-municipalities). Credit: MassGIS (Bureau of Geographic Information), Commonwealth of Massachusetts EOTSS. [Redistribution policy](https://www.mass.gov/info-details/learn-about-massgis-data).
- [USGS 3DEP](https://www.mass.gov/info-details/massgis-data-lidar-terrain-data): spring 2021 Central/Eastern Massachusetts lidar and terrain, NAVD88. USGS-produced data are public domain. Project/source details remain in the manifest.
- [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0. OSM-derived layers remain a separate object in the snapshot and retain attribution and license. No OSM tile servers are used.
- Inspired by [Open Cambridge](https://github.com/burhanazeem/open-cambridge) and [OpenMedford](https://github.com/natea/OpenMedford). The local-coordinate polygon/ring helper is adapted from OpenMedford's MIT-licensed atlas code; this repository does not carry their city datasets, media or full application history.

Original code is MIT licensed. Dependencies and adapted code retain their notices in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [the shipped license file](public/THIRD_PARTY_LICENSES.txt). Data keep their own terms. A 3D mass, procedural window, road width or illustrated crown is not evidence of that exact feature on the ground.

## GitHub Pages deployment

The public source repository is `vyahhi/open-arlington`. The live site is the compiled `dist/` output copied into `open-arlington/` in `vyahhi/vyahhi.github.io`, which publishes from `main` at the repository root. The personal homepage links to this subpage and to TIM.

Run the checks and `npm run build`, replace only the `open-arlington/` deployment folder with the resulting `dist/` contents, and commit/push the Pages repository. Include the data snapshot and third-party license file; do not copy raw sources or development dependencies. Relative asset and manifest links keep the app usable under its subfolder.
