# Open Arlington

- Keep raw downloads in ignored `sources/`. Runtime data must use an explicit non-personal attribute allowlist. Never commit raw assessor archives, owner/mailing information, credentials, adoption contacts, or service requests.
- Preserve source identities, imagery dates, snapshot and measurement method. Missing heights remain unknown. Roof masses, windows, canopy crowns and category-based road widths are illustrative.
- The current runtime uses MassGIS, USGS and OSM. Municipal height/tree data with unconfirmed redistribution terms must not silently enter it.
- Preserve MIT/ISC notices and ODbL attribution. Keep OSM-derived data identified separately. This project has no audio.
- Source builders are under `scripts/`; the generated atlas is `public/data/atlas.json.gz`. Rebuild rather than hand-editing generated geometry. Review source changes and hashes before refreshing the snapshot.
- Run `npm test`, `python3 scripts/check_snapshot.py` and `npm run build` for relevant changes. Run `npm run test:e2e` for UI/navigation changes. Preserve terrain's pixel-center bounds and `adjustAspectRatio=false` regression checks.
- Repository visibility stays private until the owner changes it. Do not configure a public deployment implicitly.
