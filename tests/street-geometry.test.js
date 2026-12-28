import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import earcut from "earcut";
import { pointInPolygons } from "../src/data.js";
import {
  ribbonEdges,
  roadWidth,
  distanceToSegment,
  roofPolygons,
  roofDrop,
  ridgeRing,
} from "../src/street-geometry.js";

test("road ribbons meet at bends and bound acute miters, including duplicate source points", () => {
  const edges = ribbonEdges([0, 0, 50, 0, 50, 0, 50, 50], 20);
  assert.equal(edges.length, 3);
  assert.deepEqual(edges[0], [
    [0, 10],
    [0, -10],
  ]);
  for (const point of edges.flat()) assert.ok(point.every(Number.isFinite));
  const acute = ribbonEdges([0, 0, 100, 0, 1, 1], 20);
  for (const point of acute[1])
    assert.ok(Math.hypot(point[0] - 100, point[1]) <= 20.0001);
  assert.equal(
    roadWidth({ kind: "residential", width: "7.5" }),
    (7.5 * 3937) / 1200,
  );
  assert.equal(roadWidth({ kind: "residential", width: "24 ft" }), 24);
  assert.equal(roadWidth({ kind: "residential", width: "6-8" }), 22);
  assert.equal(
    distanceToSegment(5, 5, { ax: 0, an: 0, bx: 10, bn: 0 }).distance,
    5,
  );
});

test("gable clipping preserves the footprint and ridge instead of stretching a diagonal roof triangle", () => {
  const ring = [0, 0, 400, 0, 400, 300, 0, 300];
  const roof = {
    origin: [20, 15],
    normal: [0, 1],
    ridge: 0,
    left: 0.5,
    right: 0.5,
  };
  assert.equal(ridgeRing(ring, roof).length, 12);
  const polygons = roofPolygons([[ring]], roof);
  assert.equal(polygons.length, 2);
  assert.equal(roofDrop(20, 15, roof), 0);
  assert.equal(roofDrop(20, 0, roof), 7.5);
  const area = polygons.reduce((sum, p) => {
    const xy = p[0].map((v) => v / 10),
      t = earcut(xy);
    for (let i = 0; i < t.length; i += 3) {
      const [a, b, c] = t
        .slice(i, i + 3)
        .map((j) => [xy[j * 2], xy[j * 2 + 1]]);
      sum +=
        Math.abs(
          (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ) / 2;
    }
    return sum;
  }, 0);
  assert.ok(Math.abs(area - 1200) < 0.001);
});

test("every shipped roof model has support and triangulates inside its original footprint", () => {
  const data = JSON.parse(
    gunzipSync(
      readFileSync(new URL("../public/data/atlas.json.gz", import.meta.url)),
    ),
  );
  let count = 0;
  for (const b of data.buildings) {
    if (!b.roof) continue;
    count++;
    assert.notEqual(b.height_ft, null);
    assert.ok(
      b.roof.points >= 80 &&
        b.roof.fit_p90_ft <= 1.5 &&
        b.roof.held_out_p90_ft <= 1.7,
    );
    assert.ok(Math.abs(Math.hypot(...b.roof.normal) - 1) < 0.00001);
    const polygons = roofPolygons(b.rings, b.roof);
    let triangulated = 0,
      originalArea = 0;
    for (const p of b.rings)
      for (let k = 0; k < p[0].length; k += 2) {
        const j = (k + 2) % p[0].length;
        originalArea += (p[0][k] * p[0][j + 1] - p[0][j] * p[0][k + 1]) / 200;
      }
    for (const p of polygons) {
      const xy = p[0].map((v) => v / 10),
        triangles = earcut(xy);
      for (let i = 0; i < triangles.length; i += 3) {
        const [a, c, d] = triangles
          .slice(i, i + 3)
          .map((j) => [xy[j * 2], xy[j * 2 + 1]]);
        const area =
          Math.abs(
            (c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0]),
          ) / 2;
        if (area < 0.001) continue;
        assert.ok(
          pointInPolygons(
            (a[0] + c[0] + d[0]) / 3,
            (a[1] + c[1] + d[1]) / 3,
            b.rings,
          ),
          b.id,
        );
        triangulated += area;
        for (const [x, n] of [a, c, d])
          assert.ok(b.height_ft - roofDrop(x, n, b.roof) > 7.5, b.id);
      }
    }
    assert.ok(Math.abs(triangulated - Math.abs(originalArea)) < 0.02, b.id);
  }
  assert.equal(count, data.meta.counts.fitted_roofs);
  assert.ok(count > 500);
});
