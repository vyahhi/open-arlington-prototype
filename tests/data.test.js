import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  searchRecords,
  terrainHeight,
  pointInPolygons,
  encodeView,
  decodeView,
  escapeHTML,
} from "../src/data.js";

const data = JSON.parse(
  gunzipSync(
    readFileSync(new URL("../public/data/atlas.json.gz", import.meta.url)),
  ),
);
test("native identities are unique, counts agree, and all address associations exist", () => {
  for (const kind of ["buildings", "parcels"]) {
    assert.equal(data[kind].length, data.meta.counts[kind]);
    assert.equal(new Set(data[kind].map((r) => r.id)).size, data[kind].length);
  }
  assert.ok(
    data.search.every(([address, index]) => address && data.parcels[index]),
  );
  assert.equal(
    data.buildings.filter((b) => b.height_ft !== null).length,
    data.meta.counts.heights,
  );
});
test("derived heights have supporting points; missing heights retain a reason", () => {
  for (const b of data.buildings) {
    if (b.height_ft !== null) {
      assert.ok(b.height_ft >= 3.28 && b.height_ft <= 262.5);
      assert.ok(b.roof_points >= 20);
      assert.ok(b.ground_points >= 10);
      assert.equal(b.height_status, "estimated");
    } else assert.notEqual(b.height_status, "estimated");
    assert.ok(
      b.overlaps.every(
        ([p, share]) => data.parcels[p] && share > 0 && share <= 1.001,
      ),
    );
  }
});
test("public data contains no owner, mailing, sale or contact fields", () => {
  const forbidden =
    /^(owner\d*|own_.*|m_addr|m_city|m_state|m_zip|email|adoptedby|saleprice|saledate|ls_price|ls_date|last_edited_user|created_user)$/i;
  const inspect = (value) => {
    if (Array.isArray(value)) {
      for (const v of value) inspect(v);
    } else if (value && typeof value === "object") {
      for (const [key, v] of Object.entries(value)) {
        assert.ok(!forbidden.test(key), key);
        inspect(v);
      }
    }
  };
  inspect(data);
});
test("terrain is complete and plausible; interpolation handles edges and units", () => {
  const t = data.terrain;
  assert.equal(t.values.length, t.size * t.size);
  assert.ok(t.values.every((v) => Number.isFinite(v) && v > -100 && v < 1000));
  assert.equal(terrainHeight(t, t.west, t.north), t.values[0]);
  const flat = {
    west: 0,
    east: 1,
    south: 0,
    north: 1,
    size: 2,
    values: [10, 20, 30, 40],
  };
  assert.equal(terrainHeight(flat, 0.5, 0.5), 25);
  assert.ok(Number.isFinite(terrainHeight(t, 1e9, 1e9)));
});
test("terrain remains registered to independent USGS endpoint samples", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("./fixtures/terrain-reference.json", import.meta.url)),
  );
  const errors = fixture.points
    .map(([x, n, h]) => Math.abs(terrainHeight(data.terrain, x, n) - h))
    .sort((a, b) => a - b);
  assert.ok(
    errors[Math.floor(errors.length / 2)] < 3,
    `Median terrain error ${errors[Math.floor(errors.length / 2)]}`,
  );
  assert.ok(Math.max(...errors) < 15);
});
test("water multipolygons include Spy Pond and paths have geometry", () => {
  assert.ok(
    data.osm.areas.some((a) => a.name === "Spy Pond" && a.rings.length),
  );
  assert.ok(
    data.osm.roads.every((r) => r.xy.length >= 4 && r.xy.length % 2 === 0),
  );
});
test("address and place search handle punctuation, case and absent matches", () => {
  const townHall = searchRecords("730 mass.", data);
  assert.ok(townHall.some((r) => r.text === "730 MASS AVE"));
  assert.ok(
    searchRecords("arlington heights", data).some((r) => r.kind === "place"),
  );
  assert.deepEqual(searchRecords("no-such-street-987654321", data), []);
});
test("polygon holes remain open and bounds are not sufficient for collision", () => {
  const outer = [0, 0, 100, 0, 100, 100, 0, 100],
    hole = [30, 30, 70, 30, 70, 70, 30, 70];
  assert.equal(pointInPolygons(1, 1, [[outer, hole]]), true);
  assert.equal(pointInPolygons(5, 5, [[outer, hole]]), false);
  assert.equal(pointInPolygons(20, 20, [[outer]]), false);
});
test("shared views round trip, and invalid coordinates are rejected", () => {
  const view = {
    x: 125.25,
    north: -55.5,
    mode: "walk",
    yaw: 1.5,
    distance: 1200,
    building: "abc",
  };
  const decoded = decodeView(encodeView(view));
  assert.equal(decoded.x, 125.3);
  assert.equal(decoded.north, -55.5);
  assert.equal(decoded.mode, "walk");
  assert.equal(decoded.building, "abc");
  assert.equal(decodeView("#x=NaN&n=Infinity").x, null);
  assert.equal(
    escapeHTML('<img onerror="x">'),
    "&lt;img onerror=&quot;x&quot;&gt;",
  );
});
