import * as THREE from "three";
import { surfaceMaterial } from "./street-materials.js";
import {
  distanceToSegment,
  facadeProfile,
  stableSeed,
  roofDrop,
  ridgeRing,
} from "./street-geometry.js";

// Nearby illustration is rebuilt as a few batches, rather than thousands of objects.
class Batch {
  constructor() {
    this.p = [];
    this.c = [];
    this.uv = [];
    this.color = new THREE.Color();
  }
  quad(points, color, uv) {
    this.color.set(color);
    const coords = uv ?? [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.p.push(...points[i]);
      this.c.push(this.color.r, this.color.g, this.color.b);
      this.uv.push(...coords[i]);
    }
  }
  box(x, y, n, w, h, d, color, dx = 1, dn = 0) {
    const pt = (a, b, c) => [
      x + dx * a - dn * c,
      y + b,
      -(n + dn * a + dx * c),
    ];
    const a = -w / 2,
      b = w / 2,
      c = -d / 2,
      e = d / 2;
    for (const q of [
      [
        [a, 0, c],
        [b, 0, c],
        [b, h, c],
        [a, h, c],
      ],
      [
        [b, 0, e],
        [a, 0, e],
        [a, h, e],
        [b, h, e],
      ],
      [
        [a, 0, e],
        [a, 0, c],
        [a, h, c],
        [a, h, e],
      ],
      [
        [b, 0, c],
        [b, 0, e],
        [b, h, e],
        [b, h, c],
      ],
      [
        [a, h, c],
        [b, h, c],
        [b, h, e],
        [a, h, e],
      ],
      [
        [a, 0, e],
        [b, 0, e],
        [b, 0, c],
        [a, 0, c],
      ],
    ])
      this.quad(
        q.map((p) => pt(...p)),
        color,
      );
  }
  beam(ax, ay, an, bx, by, bn, height, depth, color) {
    const len = Math.hypot(bx - ax, bn - an) || 1,
      nx = ((-(bn - an) / len) * depth) / 2,
      nn = (((bx - ax) / len) * depth) / 2;
    const p = [
      [ax + nx, ay - height, -an - nn],
      [bx + nx, by - height, -bn - nn],
      [bx + nx, by, -bn - nn],
      [ax + nx, ay, -an - nn],
      [ax - nx, ay - height, -an + nn],
      [bx - nx, by - height, -bn + nn],
      [bx - nx, by, -bn + nn],
      [ax - nx, ay, -an + nn],
    ];
    for (const indices of [
      [0, 1, 2, 3],
      [5, 4, 7, 6],
      [4, 0, 3, 7],
      [1, 5, 6, 2],
      [3, 2, 6, 7],
      [4, 5, 1, 0],
    ])
      this.quad(
        indices.map((i) => p[i]),
        color,
      );
  }
  mesh(material) {
    if (!this.p.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, material);
    mesh.receiveShadow = true;
    return mesh;
  }
}

function glassTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const c = canvas.getContext("2d");
  for (let k = 0; k < 8; k++) {
    const x = (k % 4) * 128,
      y = Math.floor(k / 4) * 128;
    const g = c.createLinearGradient(0, y, 0, y + 128);
    g.addColorStop(0, "#9db3bf");
    g.addColorStop(0.42, "#617b86");
    g.addColorStop(0.46, "#43545b");
    g.addColorStop(1, "#263435");
    c.fillStyle = g;
    c.fillRect(x, y, 128, 128);
    c.fillStyle = ["#9d9788", "#b9ad8e", "#7b8780", "#b4b1a2"][k % 4];
    c.globalAlpha = 0.35;
    c.beginPath();
    c.moveTo(x + 15, y + 112);
    c.lineTo(x + 35, y + 70);
    c.lineTo(x + 100, y + 70);
    c.lineTo(x + 119, y + 112);
    c.fill();
    c.globalAlpha = 1;
    c.fillStyle = "#c7c2ac";
    c.globalAlpha = 0.65;
    if (k % 3 === 0) {
      c.fillRect(x + 5, y + 5, 25, 113);
      c.fillRect(x + 102, y + 5, 22, 113);
    }
    if (k % 3 === 1) {
      c.fillRect(x + 5, y + 5, 118, 44);
      c.strokeStyle = "#777769";
      for (let i = 9; i < 49; i += 5) {
        c.beginPath();
        c.moveTo(x + 5, y + i);
        c.lineTo(x + 123, y + i);
        c.stroke();
      }
    }
    c.globalAlpha = 0.13;
    c.fillStyle = "#edf4ef";
    c.beginPath();
    c.moveTo(x + 5, y + 5);
    c.lineTo(x + 121, y + 5);
    c.lineTo(x + 5, y + 93);
    c.fill();
    c.globalAlpha = 1;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

export class WalkDetail {
  constructor(host) {
    this.host = host;
    this.group = new THREE.Group();
    this.group.visible = false;
    host.scene.add(this.group);
    this.materials = {
      trim: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.86,
        side: THREE.DoubleSide,
      }),
      glass: new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: glassTexture(),
        roughness: 0.3,
        metalness: 0.12,
        side: THREE.DoubleSide,
      }),
      concrete: surfaceMaterial("concrete", "#c8c5b9"),
      curb: surfaceMaterial("stone", "#aaa99e"),
      paint: new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 1,
        side: THREE.DoubleSide,
      }),
    };
    for (const m of Object.values(this.materials)) m.vertexColors = true;
    this.stats = {};
  }
  clear() {
    for (const mesh of [...this.group.children]) {
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
  }
  setVisible(visible) {
    this.group.visible = visible;
  }
  layers() {
    for (const mesh of this.group.children)
      mesh.visible = this.host.layers[mesh.userData.layer]?.visible ?? true;
  }
  rebuild(position) {
    this.clear();
    const host = this.host;
    const trim = new Batch(),
      glass = new Batch(),
      paving = new Batch(),
      curbs = new Batch(),
      paint = new Batch(),
      props = new Batch();
    const { x, north } = position,
      radius = matchMedia("(max-width: 760px)").matches ? 400 : 620;
    this.stats = {
      buildings: 0,
      windows: 0,
      sidewalkSections: 0,
      parkedCars: 0,
    };
    const ids = new Set();
    const cells = Math.ceil(radius / 200);
    for (let dx = -cells; dx <= cells; dx++)
      for (let dn = -cells; dn <= cells; dn++)
        for (const id of host.buildingGrid.get(
          `${Math.floor(x / 200) + dx},${Math.floor(north / 200) + dn}`,
        ) ?? [])
          ids.add(id);
    for (const id of ids) {
      const b = host.data.buildings[id];
      if (
        b.height_ft === null ||
        b.height_ft < 10 ||
        Math.hypot(b.xy[0] - x, b.xy[1] - north) > radius
      )
        continue;
      this.stats.buildings++;
      const profile = facadeProfile(b, host.data.parcels[b.overlaps[0]?.[0]]);
      this.facade(b, profile, trim, glass);
    }
    const segments = host.roadSegmentsNear(x, north, radius);
    for (const s of segments) {
      if (distanceToSegment(x, north, s).distance > radius) continue;
      const road = host.data.osm.roads[s.road];
      if (
        !s.carriageway ||
        ["motorway", "trunk", "service", "pedestrian"].includes(road.kind) ||
        road.kind.endsWith("_link")
      )
        continue;
      const dx = (s.bx - s.ax) / s.length,
        dn = (s.bn - s.an) / s.length;
      const sidewalk = road.sidewalk !== "no" && road.sidewalk !== "none";
      const count = Math.ceil(s.length / 8),
        step = s.length / count;
      const lanes = Number(road.lanes),
        twoWay =
          road.oneway !== "yes" && road.oneway !== "1" && road.oneway !== "-1";
      for (let i = 0; i < count; i++) {
        const at = (i + 0.5) * step,
          px = s.ax + dx * at,
          pn = s.an + dn * at;
        if (Math.hypot(px - x, pn - north) > radius) continue;
        if (sidewalk)
          for (const side of [-1, 1]) {
            if (
              (road.sidewalk === "left" && side === -1) ||
              (road.sidewalk === "right" && side === 1)
            )
              continue;
            const off = (s.width / 2 + 3.2) * side;
            const xx = px - dn * off,
              nn = pn + dx * off;
            if (
              host.collides(xx, nn) ||
              host.collides(xx - dn * 2.4 * side, nn + dx * 2.4 * side) ||
              host.otherRoadAt(xx, nn, s.road, 3)
            )
              continue;
            const half = step / 2,
              outer = (s.width / 2 + 5.9) * side,
              inner = (s.width / 2 + 0.5) * side;
            const q = [
              [-half, inner],
              [half, inner],
              [half, outer],
              [-half, outer],
            ].map(([along, across]) => {
              const xx = px + dx * along - dn * across,
                nn = pn + dn * along + dx * across;
              return [xx, host.ground(xx, nn) + 1.88, -nn];
            });
            paving.quad(q, "#ffffff");
            const edge = (s.width / 2 + 0.28) * side,
              ex = px - dn * edge,
              en = pn + dx * edge;
            const ax = ex - dx * half,
              an = en - dn * half,
              bx = ex + dx * half,
              bn = en + dn * half;
            curbs.beam(
              ax,
              host.ground(ax, an) + 1.91,
              an,
              bx,
              host.ground(bx, bn) + 1.91,
              bn,
              0.48,
              0.45,
              "#ffffff",
            );
            this.stats.sidewalkSections++;
          }
        // Lane paint only where OSM supplies a lane count. Its exact placement is illustration.
        if (
          lanes >= 2 &&
          twoWay &&
          ["primary", "secondary", "tertiary"].includes(road.kind) &&
          !host.otherRoadAt(px, pn, s.road, 8)
        ) {
          for (const off of [-0.28, 0.28]) {
            const xx = px - dn * off,
              nn = pn + dx * off;
            const q = [
              [-step / 2, -0.065],
              [step / 2, -0.065],
              [step / 2, 0.065],
              [-step / 2, 0.065],
            ].map(([a, c]) => {
              const xx = px + dx * a - dn * (off + c),
                nn = pn + dn * a + dx * (off + c);
              return [xx, host.ground(xx, nn) + 1.44, -nn];
            });
            paint.quad(q, "#dfc76e");
          }
        }
      }
      // Sparse parked vehicles are scenery, not traffic observations or parking availability.
      if (
        s.length > 100 &&
        s.width >= 26 &&
        s.width <= 45 &&
        s.kind !== "living_street"
      ) {
        const seed = stableSeed(`${s.road}:${s.ax}:${s.an}`);
        if (seed > 0.6) continue;
        const at = s.length * (0.3 + seed * 0.4),
          off = (s.width / 2 - 3.2) * (seed > 0.3 ? 1 : -1);
        const xx = s.ax + dx * at - dn * off,
          nn = s.an + dn * at + dx * off;
        if (
          Math.hypot(xx - x, nn - north) < radius &&
          !host.otherRoadAt(xx, nn, s.road, 23) &&
          !host.collides(xx, nn)
        ) {
          this.car(props, glass, xx, nn, dx, dn, seed);
          this.stats.parkedCars++;
        }
      }
    }
    for (const [batch, key, layer, shadow] of [
      [trim, "trim", "buildings", true],
      [glass, "glass", "buildings", false],
      [paving, "concrete", "streets", false],
      [curbs, "curb", "streets", true],
      [paint, "paint", "streets", false],
      [props, "trim", "streets", true],
    ]) {
      const mesh = batch.mesh(this.materials[key]);
      if (!mesh) continue;
      if (key === "glass") mesh.receiveShadow = false;
      mesh.userData.layer = layer;
      mesh.castShadow = shadow;
      this.group.add(mesh);
    }
    this.layers();
    host.updateSun(position, true);
  }

  facade(b, profile, trim, glass) {
    const host = this.host,
      base = host.ground(...b.xy) + 1.6,
      top = base + b.height_ft;
    const walls = [];
    for (const poly of b.rings) {
      const ring = ridgeRing(poly[0], b.roof);
      let area = 0;
      for (let k = 0; k < ring.length; k += 2) {
        const j = (k + 2) % ring.length;
        area += ring[k] * ring[j + 1] - ring[j] * ring[k + 1];
      }
      for (let k = 0; k < ring.length; k += 2) {
        const j = (k + 2) % ring.length,
          ax = ring[k] / 10,
          an = ring[k + 1] / 10,
          bx = ring[j] / 10,
          bn = ring[j + 1] / 10;
        const len = Math.hypot(bx - ax, bn - an);
        if (len < 2) continue;
        const dx = (bx - ax) / len,
          dn = (bn - an) / len,
          out = area > 0 ? 1 : -1;
        const nx = dn * out,
          nn = -dx * out,
          cx = (ax + bx) / 2,
          cn = (an + bn) / 2;
        const atop = top - roofDrop(ax, an, b.roof),
          btop = top - roofDrop(bx, bn, b.roof);
        walls.push({ ax, an, len, dx, dn, nx, nn, cx, cn });
        // Roof-edge flashing, a foundation, and corner boards give a mass a readable scale.
        trim.beam(
          ax + nx * 0.08,
          atop,
          an + nn * 0.08,
          bx + nx * 0.08,
          btop,
          bn + nn * 0.08,
          0.55,
          0.38,
          "#5b605a",
        );
        trim.box(
          cx + nx * 0.09,
          base + 0.15,
          cn + nn * 0.09,
          len,
          0.95,
          0.28,
          "#8a877e",
          dx,
          dn,
        );
        if (!profile.brick)
          trim.box(
            ax + nx * 0.13,
            base + 1.1,
            an + nn * 0.13,
            0.38,
            atop - base - 1.7,
            0.34,
            "#dedfd5",
            dx,
            dn,
          );
        if (len < 8) continue;
        const count = Math.max(
          1,
          Math.floor(len / (profile.commercial ? 12 : 11)),
        );
        const floorHeight = Math.min(
          11.5,
          (b.height_ft - 1.2) / profile.floors,
        );
        for (let floor = 0; floor < profile.floors; floor++)
          for (let w = 0; w < count; w++) {
            const storefront = profile.commercial && floor === 0;
            const width = storefront
              ? Math.min(8, len / count - 2.8)
              : 3.1 + (profile.seed > 0.5 ? 0.5 : 0);
            const low = base + floor * floorHeight + (storefront ? 1.7 : 3.2);
            const along = ((w + 0.5) * len) / count,
              cx = ax + dx * along + nx * 0.17,
              cn = an + dn * along + nn * 0.17;
            const localtop =
              top -
              Math.max(
                roofDrop(cx - (dx * width) / 2, cn - (dn * width) / 2, b.roof),
                roofDrop(cx + (dx * width) / 2, cn + (dn * width) / 2, b.roof),
              );
            const height = Math.min(
              storefront ? 6.8 : 4.6,
              localtop - 1.2 - low,
            );
            if (height < 2) continue;
            const point = (u, v, offset = 0.04) => [
              cx + dx * u + nx * offset,
              low + v,
              -(cn + dn * u + nn * offset),
            ];
            const seed = (Math.floor(profile.seed * 100) + w + floor * 3) % 8;
            const u0 = (seed % 4) / 4 + 0.005,
              v0 = Math.floor(seed / 4) / 2 + 0.01;
            glass.quad(
              [
                point(-width / 2, 0),
                point(width / 2, 0),
                point(width / 2, height),
                point(-width / 2, height),
              ],
              "#ffffff",
              [
                [u0, v0],
                [u0 + 0.24, v0],
                [u0 + 0.24, v0 + 0.48],
                [u0, v0 + 0.48],
              ],
            );
            const frame = profile.brick ? "#c7beb0" : "#e1e2d8";
            for (const side of [-1, 1])
              trim.box(
                cx + dx * (width / 2 + 0.11) * side,
                low - 0.17,
                cn + dn * (width / 2 + 0.11) * side,
                0.2,
                height + 0.35,
                0.28,
                frame,
                dx,
                dn,
              );
            trim.box(
              cx,
              low - 0.2,
              cn,
              width + 0.55,
              0.22,
              0.48,
              frame,
              dx,
              dn,
            );
            trim.box(
              cx,
              low + height,
              cn,
              width + 0.4,
              0.2,
              0.28,
              frame,
              dx,
              dn,
            );
            if (!storefront) {
              trim.box(
                cx,
                low + height * 0.5,
                cn,
                width,
                0.1,
                0.29,
                frame,
                dx,
                dn,
              );
              trim.box(cx, low, cn, 0.09, height, 0.29, frame, dx, dn);
            } else trim.box(cx, low, cn, 0.13, height, 0.32, "#4b5351", dx, dn);
            this.stats.windows++;
          }
      }
    }
    const front = walls
      .filter((w) => w.len >= 10)
      .map((w) => {
        const road = host.closestRoad(w.cx, w.cn);
        const towards = road
          ? (road.x - w.cx) * w.nx + (road.north - w.cn) * w.nn
          : -1;
        return {
          ...w,
          score: road ? road.distance + (towards < 0 ? 150 : 0) : Infinity,
        };
      })
      .sort((a, b) => a.score - b.score)[0];
    if (front && front.score < 150) {
      const w = front,
        xx = w.cx + w.nx * 0.4,
        nn = w.cn + w.nn * 0.4;
      // Put the door between window bays rather than painting a door over a window.
      const count = Math.max(
        1,
        Math.floor(w.len / (profile.commercial ? 12 : 11)),
      );
      const along = count > 1 ? w.len / count : w.len * 0.18;
      const x = w.ax + w.dx * along + w.nx * 0.32,
        n = w.an + w.dn * along + w.nn * 0.32;
      trim.box(
        x,
        base + 0.3,
        n,
        3.3,
        7.1,
        0.42,
        profile.commercial ? "#384b4a" : "#4b605b",
        w.dx,
        w.dn,
      );
      trim.box(x, base + 0.28, n, 3.8, 0.2, 1.4, "#aaa89a", w.dx, w.dn);
      for (const side of [-1, 1])
        trim.box(
          x + w.dx * 1.84 * side,
          base + 0.3,
          n + w.dn * 1.84 * side,
          0.24,
          7.35,
          0.48,
          "#d7d5c7",
          w.dx,
          w.dn,
        );
      trim.box(x, base + 7.45, n, 3.95, 0.23, 0.48, "#d7d5c7", w.dx, w.dn);
      trim.box(
        x + w.dx * 1.1 + w.nx * 0.28,
        base + 3.5,
        n + w.dn * 1.1 + w.nn * 0.28,
        0.1,
        0.6,
        0.15,
        "#b2ab83",
        w.dx,
        w.dn,
      );
      if (profile.commercial && w.len > 22) {
        const awning = ["#465f58", "#9b6555", "#52677b"][
          Math.floor(profile.seed * 3)
        ];
        trim.box(
          xx,
          base + 9.1,
          nn,
          Math.min(w.len - 2, 22),
          0.34,
          3.6,
          awning,
          w.dx,
          w.dn,
        );
        trim.box(
          xx + w.nx * 1.7,
          base + 8.5,
          nn + w.nn * 1.7,
          Math.min(w.len - 2, 22),
          0.65,
          0.15,
          awning,
          w.dx,
          w.dn,
        );
      }
    }
  }

  car(batch, glass, x, n, dx, dn, seed) {
    const base = this.host.ground(x, n) + 1.7;
    const color = ["#e1e0d8", "#637a86", "#8a4c45", "#50595a", "#8b9694"][
      Math.floor(seed * 8) % 5
    ];
    batch.box(x, base + 0.65, n, 14.5, 2.25, 5.8, color, dx, dn);
    batch.box(
      x - dx * 0.5,
      base + 2.9,
      n - dn * 0.5,
      7.7,
      1.65,
      5.0,
      color,
      dx,
      dn,
    );
    batch.box(x, base + 0.7, n, 14.8, 0.35, 5.9, "#3c4140", dx, dn);
    for (const side of [-1, 1]) {
      for (const at of [-4.6, 4.6])
        batch.box(
          x + dx * at - dn * 2.8 * side,
          base + 0.15,
          n + dn * at + dx * 2.8 * side,
          2.3,
          2.2,
          0.6,
          "#303536",
          dx,
          dn,
        );
      const xx = x - dx * 0.5 - dn * 2.53 * side,
        nn = n - dn * 0.5 + dx * 2.53 * side;
      batch.box(xx, base + 3.05, nn, 6.8, 1.2, 0.06, "#607981", dx, dn);
      for (const at of [-6.95, 6.95])
        batch.box(
          x + dx * at - dn * 1.85 * side,
          base + 1.65,
          n + dn * at + dx * 1.85 * side,
          0.16,
          0.55,
          1.1,
          at > 0 ? "#dcd8b5" : "#8e3934",
          dx,
          dn,
        );
    }
  }
}
