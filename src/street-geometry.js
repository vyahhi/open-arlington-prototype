// All dimensions are US survey feet. These are display defaults, not curb surveys.
export const ROAD_WIDTHS = {
  motorway: 65,
  trunk: 48,
  primary: 38,
  secondary: 34,
  tertiary: 29,
  residential: 22,
  unclassified: 22,
  living_street: 17,
  service: 13,
  footway: 4,
  path: 4,
  cycleway: 9,
  steps: 4,
  pedestrian: 12,
  track: 9,
};
export const isCarriageway = (road) =>
  [
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "residential",
    "unclassified",
    "living_street",
    "service",
    "pedestrian",
  ].includes(road.kind) || road.kind.endsWith("_link");

export function roadWidth(road) {
  // OSM width is metres unless explicitly marked otherwise. Reject ambiguous ranges.
  const match = String(road.width ?? "")
    .trim()
    .match(/^(\d+(?:\.\d+)?)\s*(m|ft|feet|')?$/i);
  if (match) {
    const feet =
      Number(match[1]) * (/ft|feet|'/i.test(match[2] ?? "") ? 1 : 3937 / 1200);
    if (feet >= 4 && feet <= 140) return feet;
  }
  return ROAD_WIDTHS[road.kind] ?? (road.kind.endsWith("_link") ? 22 : 4);
}

export function distanceToSegment(x, n, s) {
  const dx = s.bx - s.ax,
    dn = s.bn - s.an;
  const t = Math.max(
    0,
    Math.min(1, ((x - s.ax) * dx + (n - s.an) * dn) / (dx * dx + dn * dn || 1)),
  );
  const xx = s.ax + t * dx,
    nn = s.an + t * dn;
  return { distance: Math.hypot(x - xx, n - nn), x: xx, north: nn, t };
}

// Mitered, terrain-draped strips share vertices at bends instead of leaving triangular gaps.
export function ribbonEdges(xy, width) {
  const points = [];
  for (let i = 0; i < xy.length; i += 2)
    if (
      !points.length ||
      Math.hypot(xy[i] - points.at(-1)[0], xy[i + 1] - points.at(-1)[1]) > 0.01
    )
      points.push([xy[i], xy[i + 1]]);
  return points.map(([x, n], i) => {
    const a = points[Math.max(0, i - 1)],
      b = points[Math.min(points.length - 1, i + 1)];
    const prev = [x - a[0], n - a[1]],
      next = [b[0] - x, b[1] - n];
    const lp = Math.hypot(...prev),
      ln = Math.hypot(...next);
    if (!lp) {
      prev[0] = next[0];
      prev[1] = next[1];
    }
    if (!ln) {
      next[0] = prev[0];
      next[1] = prev[1];
    }
    const p = Math.hypot(...prev) || 1,
      q = Math.hypot(...next) || 1;
    let nx = -prev[1] / p - next[1] / q,
      nn = prev[0] / p + next[0] / q;
    const l = Math.hypot(nx, nn);
    if (l < 0.01) {
      nx = -next[1] / q;
      nn = next[0] / q;
    } else {
      nx /= l;
      nn /= l;
    }
    const scale = Math.min(
      width,
      width / 2 / Math.max(0.5, nx * (-next[1] / q) + (nn * next[0]) / q),
    );
    return [
      [x + nx * scale, n + nn * scale],
      [x - nx * scale, n - nn * scale],
    ];
  });
}

export function stableSeed(value) {
  let h = 2166136261;
  for (const c of String(value)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) / 4294967296;
}

export function facadeProfile(building, parcel) {
  const seed = stableSeed(building.id);
  const commercial = parcel?.use_codes?.some((c) => /^3/.test(c)) ?? false;
  const civic = parcel?.use_codes?.some((c) => /^9/.test(c)) ?? false;
  // Assessor use selects a generic illustration, never an asserted facade material.
  return {
    seed,
    commercial,
    brick: commercial || civic || seed > 0.83,
    floors: Math.max(
      1,
      Math.min(12, Math.floor((building.height_ft ?? 0) / 10.5)),
    ),
  };
}

export function roofDistance(x, north, roof) {
  return (
    (x - roof.origin[0]) * roof.normal[0] +
    (north - roof.origin[1]) * roof.normal[1] -
    roof.ridge
  );
}

export function roofDrop(x, north, roof) {
  if (!roof) return 0;
  const d = roofDistance(x, north, roof);
  return d < 0 ? -d * roof.left : d * roof.right;
}

// Insert the measured ridge crossing into walls, so the end wall can form a gable.
export function ridgeRing(ring, roof) {
  if (!roof) return ring;
  const result = [];
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length,
      ax = ring[i] / 10,
      an = ring[i + 1] / 10,
      bx = ring[j] / 10,
      bn = ring[j + 1] / 10;
    result.push(ring[i], ring[i + 1]);
    const a = roofDistance(ax, an, roof),
      b = roofDistance(bx, bn, roof);
    if (a * b < -0.0001) {
      const t = a / (a - b);
      result.push((ax + (bx - ax) * t) * 10, (an + (bn - an) * t) * 10);
    }
  }
  return result;
}

export function roofPolygons(polygons, roof) {
  if (!roof) return polygons;
  const result = [];
  for (const polygon of polygons) {
    // The fitter rejects holes and multipart roofs. Preserve them defensively if supplied.
    if (polygon.length !== 1) {
      result.push(polygon);
      continue;
    }
    const ring = ridgeRing(polygon[0], roof);
    for (const side of [-1, 1]) {
      const clipped = [];
      for (let i = 0; i < ring.length; i += 2)
        if (roofDistance(ring[i] / 10, ring[i + 1] / 10, roof) * side >= -0.001)
          clipped.push(ring[i], ring[i + 1]);
      if (clipped.length >= 6) result.push([clipped]);
    }
  }
  return result;
}
