export const feet = (value, digits = 0) =>
  Number(value).toLocaleString("en-US", { maximumFractionDigits: digits });
export const escapeHTML = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const normalize = (value) =>
  String(value)
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function terrainHeight(terrain, x, north) {
  const { west, east, south, size, values } = terrain;
  const col = Math.max(
    0,
    Math.min(size - 1.000001, ((x - west) / (east - west)) * (size - 1)),
  );
  const row = Math.max(
    0,
    Math.min(
      size - 1.000001,
      ((terrain.north - north) / (terrain.north - south)) * (size - 1),
    ),
  );
  const c = Math.floor(col),
    r = Math.floor(row),
    u = col - c,
    v = row - r;
  return (
    values[r * size + c] * (1 - u) * (1 - v) +
    values[r * size + c + 1] * u * (1 - v) +
    values[(r + 1) * size + c] * (1 - u) * v +
    values[(r + 1) * size + c + 1] * u * v
  );
}

export function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const ax = ring[i] / 10,
      ay = ring[i + 1] / 10,
      bx = ring[j] / 10,
      by = ring[j + 1] / 10;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      inside = !inside;
  }
  return inside;
}

export function pointInPolygons(x, y, polygons) {
  return polygons.some(
    (p) =>
      pointInRing(x, y, p[0]) && !p.slice(1).some((r) => pointInRing(x, y, r)),
  );
}

export function searchRecords(query, data, limit = 8) {
  const q = normalize(query);
  if (!q) return [];
  const results = [];
  for (const [index, p] of data.places.entries()) {
    if (normalize(p.name).includes(q))
      results.push({ kind: "place", index, text: p.name, score: 0 });
  }
  for (const [address, index] of data.search) {
    const key = normalize(address);
    if (key.includes(q))
      results.push({
        kind: "parcel",
        index,
        text: address,
        score: key === q ? 0 : key.startsWith(q) ? 1 : 2,
      });
  }
  return results
    .sort(
      (a, b) =>
        a.score - b.score ||
        a.text.localeCompare(b.text, undefined, { numeric: true }),
    )
    .slice(0, limit);
}

export function encodeView({
  x,
  north,
  mode,
  yaw,
  distance,
  azimuth,
  polar,
  place,
  building,
  parcel,
  tree,
}) {
  const p = new URLSearchParams();
  p.set("x", x.toFixed(1));
  p.set("n", north.toFixed(1));
  p.set("mode", mode);
  if (Number.isFinite(yaw)) p.set("yaw", yaw.toFixed(3));
  if (Number.isFinite(distance)) p.set("d", Math.round(distance));
  if (Number.isFinite(azimuth)) p.set("az", azimuth.toFixed(4));
  if (Number.isFinite(polar)) p.set("tilt", polar.toFixed(4));
  if (place) p.set("place", place);
  if (building) p.set("building", building);
  if (parcel) p.set("parcel", parcel);
  if (tree) p.set("tree", tree);
  return "#" + p.toString();
}

export function decodeView(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const finite = (key, min, max) =>
    p.has(key) && Number.isFinite(Number(p.get(key)))
      ? Math.max(min, Math.min(max, Number(p.get(key))))
      : null;
  return {
    x: finite("x", -15000, 15000),
    north: finite("n", -15000, 15000),
    mode: p.get("mode") === "walk" ? "walk" : "atlas",
    yaw: finite("yaw", -100, 100),
    distance: finite("d", 40, 40000),
    azimuth: finite("az", -Math.PI, Math.PI),
    polar: finite("tilt", 0.001, Math.PI * 0.48),
    place: p.get("place"),
    building: p.get("building"),
    parcel: p.get("parcel"),
    tree: p.get("tree"),
  };
}

export async function loadAtlas() {
  const response = await fetch(
    `${import.meta.env?.BASE_URL ?? "/"}data/atlas.json.gz`,
  );
  if (!response.ok)
    throw new Error(`Snapshot unavailable (${response.status})`);
  const bytes = await response.arrayBuffer();
  const view = new Uint8Array(bytes);
  // Static hosts may transparently decode .gz, so support either representation.
  const stream =
    view[0] === 0x1f && view[1] === 0x8b
      ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))
      : new Blob([bytes]).stream();
  return JSON.parse(await new Response(stream).text());
}
