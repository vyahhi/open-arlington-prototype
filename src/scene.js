import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import earcut from "earcut";
import { terrainHeight, pointInPolygons } from "./data.js";

const shade = new THREE.Color();
const neutral = new THREE.Color("#d7b79b");
const roofColor = new THREE.Color("#e0c4a9");
const tmp = new THREE.Vector3();
const tick = () => new Promise((resolve) => requestAnimationFrame(resolve));

export class ArlingtonScene {
  constructor(container, data, onSelect) {
    this.container = container;
    this.data = data;
    this.onSelect = onSelect;
    this.mode = "atlas";
    this.dirty = true;
    this.lastCameraPosition = new THREE.Vector3(Infinity, Infinity, Infinity);
    this.lastCameraQuaternion = new THREE.Quaternion();
    this.colorMode = "neutral";
    this.keys = new Set();
    this.focus = { x: data.places[0].xy[0], north: data.places[0].xy[1] };
    this.yaw = 0;
    this.pitch = -0.04;
    this.selected = null;
    this.flat = false;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color("#dfe8d3");
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor("#dfe8d3");
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    container.append(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / container.clientHeight,
      1,
      90000,
    );
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 40000;
    this.controls.screenSpacePanning = false;
    this.controls.addEventListener("change", () => {
      this.dirty = true;
    });
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.scene.add(new THREE.HemisphereLight("#fff9e9", "#80926e", 2.3));
    const sun = new THREE.DirectionalLight("#fff2d4", 2.5);
    sun.position.set(-4000, 9000, 2000);
    this.scene.add(sun);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.buildingGrid = new Map();
    this.roadPoints = [];
    this.layers = {};
    this.labels = [];
    this.lookDown = false;
    this.registerEvents();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.goTo(this.focus.x, this.focus.north, 5000, true);
    this.lastTime = performance.now();
    this.frameCount = 0;
    this.renderer.setAnimationLoop((time) => this.animate(time));
  }

  ground(x, north) {
    return terrainHeight(this.data.terrain, x, north);
  }

  async build(status) {
    status("Shaping Arlington’s hills…");
    this.makeTerrain();
    this.dirty = true;
    await tick();
    status("Tracing streets and open spaces…");
    this.makeLandscape();
    this.dirty = true;
    await tick();
    this.makeCanopy();
    this.dirty = true;
    await tick();
    status("Assembling buildings and their records…");
    await this.makeBuildings();
    await tick();
    status("Drawing parcel boundaries…");
    this.makeParcels();
    this.makeBoundary();
    this.makeLabels();
    this.ready = true;
    this.dirty = true;
  }

  geometry(positions, colors) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    if (colors)
      g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  makeTerrain() {
    const t = this.data.terrain,
      n = t.size,
      positions = [],
      colors = [],
      indices = [];
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        const x = t.west + ((t.east - t.west) * c) / (n - 1),
          north = t.north - ((t.north - t.south) * r) / (n - 1),
          h = t.values[r * n + c];
        positions.push(x, h, -north);
        shade.set("#c8d6b5");
        const v = 0.97 + (Math.max(0, h) / 500) * 0.06;
        shade.multiplyScalar(v);
        colors.push(shade.r, shade.g, shade.b);
        if (r < n - 1 && c < n - 1) {
          const a = r * n + c;
          indices.push(a, a + n, a + 1, a + 1, a + n, a + n + 1);
        }
      }
    const g = this.geometry(positions, colors);
    g.setIndex(indices);
    g.computeVertexNormals();
    this.terrainMesh = new THREE.Mesh(
      g,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 1,
        metalness: 0,
      }),
    );
    this.scene.add(this.terrainMesh);
  }

  addPolygon(out, polygons, offset = 0.8) {
    for (const polygon of polygons) {
      const flat = [],
        holes = [];
      for (const ring of polygon) {
        if (flat.length) holes.push(flat.length / 2);
        for (const v of ring) flat.push(v / 10);
      }
      const indices = earcut(flat, holes);
      for (const i of indices) {
        const x = flat[i * 2],
          north = flat[i * 2 + 1];
        out.push(x, this.ground(x, north) + offset, -north);
      }
    }
  }

  makeLandscape() {
    const park = [],
      water = [],
      roads = [],
      paths = [];
    for (const a of this.data.osm.areas)
      this.addPolygon(
        a.kind === "water" ? water : park,
        a.rings,
        a.kind === "water" ? 1.1 : 1,
      );
    const widths = {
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
    const roadKinds = new Set([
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
    ]);
    for (const road of this.data.osm.roads) {
      const width = widths[road.kind] ?? (road.kind.endsWith("_link") ? 22 : 4),
        array =
          roadKinds.has(road.kind) || road.kind.endsWith("_link")
            ? roads
            : paths;
      for (let k = 0; k < road.xy.length - 2; k += 2) {
        const ax = road.xy[k],
          an = road.xy[k + 1],
          bx = road.xy[k + 2],
          bn = road.xy[k + 3],
          length = Math.hypot(bx - ax, bn - an);
        if (length < 0.01) continue;
        const cuts = Math.max(1, Math.ceil(length / 40)),
          nx = ((-(bn - an) / length) * width) / 2,
          nn = (((bx - ax) / length) * width) / 2;
        for (let j = 0; j < cuts; j++) {
          const u = j / cuts,
            v = (j + 1) / cuts,
            x = ax + (bx - ax) * u,
            n = an + (bn - an) * u,
            xx = ax + (bx - ax) * v,
            nnn = an + (bn - an) * v;
          const p = [
            [x + nx, n + nn],
            [x - nx, n - nn],
            [xx + nx, nnn + nn],
            [xx - nx, nnn - nn],
          ];
          for (const i of [0, 1, 2, 2, 1, 3])
            array.push(p[i][0], this.ground(...p[i]) + 1.4, -p[i][1]);
          if (
            roadKinds.has(road.kind) &&
            road.kind !== "motorway" &&
            road.kind !== "trunk"
          )
            this.roadPoints.push([x, n, Math.atan2(bx - ax, bn - an)]);
        }
      }
    }
    for (const line of this.data.osm.streams) {
      for (let i = 0; i < line.xy.length - 2; i += 2) {
        const [ax, an, bx, bn] = line.xy.slice(i, i + 4),
          len = Math.hypot(bx - ax, bn - an) || 1,
          dx = (-(bn - an) / len) * 2,
          dn = ((bx - ax) / len) * 2;
        for (const p of [
          [ax + dx, an + dn],
          [ax - dx, an - dn],
          [bx + dx, bn + dn],
          [bx + dx, bn + dn],
          [ax - dx, an - dn],
          [bx - dx, bn - dn],
        ])
          water.push(p[0], this.ground(...p) + 1.2, -p[1]);
      }
    }
    const mesh = (p, color) =>
      new THREE.Mesh(
        this.geometry(p),
        new THREE.MeshStandardMaterial({
          color,
          roughness: 1,
          side: THREE.DoubleSide,
          depthWrite: true,
        }),
      );
    this.layers.parks = new THREE.Group();
    this.layers.parks.add(mesh(park, "#adc597"), mesh(water, "#86b4a8"));
    this.scene.add(this.layers.parks);
    this.layers.streets = new THREE.Group();
    this.layers.streets.add(mesh(roads, "#c3c3b1"), mesh(paths, "#ece7d2"));
    this.scene.add(this.layers.streets);
  }

  async makeBuildings() {
    const positions = [],
      colors = [],
      triangleIds = [],
      ranges = [];
    for (let index = 0; index < this.data.buildings.length; index++) {
      const b = this.data.buildings[index],
        start = colors.length,
        base = this.ground(...b.xy) + 1.6,
        h = b.height_ft ?? 0.45;
      const color = this.buildingColor(b);
      const add = (x, y, z, light) => {
        positions.push(x, y, z);
        colors.push(color.r * light, color.g * light, color.b * light);
      };
      for (const polygon of b.rings) {
        const flat = [],
          holes = [];
        for (const ring of polygon) {
          if (flat.length) holes.push(flat.length / 2);
          for (const v of ring) flat.push(v / 10);
        }
        const triangles = earcut(flat, holes);
        for (let k = 0; k < triangles.length; k += 3) {
          for (const j of [triangles[k], triangles[k + 2], triangles[k + 1]])
            add(flat[j * 2], base + h, -flat[j * 2 + 1], 1.08);
          triangleIds.push(index);
        }
        if (b.height_ft !== null)
          for (const ring of polygon) {
            for (let i = 0; i < ring.length; i += 2) {
              const j = (i + 2) % ring.length,
                ax = ring[i] / 10,
                an = ring[i + 1] / 10,
                bx = ring[j] / 10,
                bn = ring[j + 1] / 10;
              const len = Math.hypot(bx - ax, bn - an) || 1,
                light = 0.78 + (0.12 * (bn - an)) / len;
              const foot = Math.min(
                base,
                this.ground(ax, an) + 1.4,
                this.ground(bx, bn) + 1.4,
              );
              for (const v of [
                [ax, foot, -an],
                [bx, foot, -bn],
                [bx, base + h, -bn],
                [ax, foot, -an],
                [bx, base + h, -bn],
                [ax, base + h, -an],
              ])
                add(...v, light);
              triangleIds.push(index, index);
            }
          }
      }
      ranges.push([start, colors.length]);
      const xs = b.rings.flatMap((p) =>
          p.flatMap((r) => r.filter((_, i) => i % 2 === 0).map((v) => v / 10)),
        ),
        ns = b.rings.flatMap((p) =>
          p.flatMap((r) => r.filter((_, i) => i % 2 === 1).map((v) => v / 10)),
        );
      const x0 = Math.floor(Math.min(...xs) / 200),
        x1 = Math.floor(Math.max(...xs) / 200),
        n0 = Math.floor(Math.min(...ns) / 200),
        n1 = Math.floor(Math.max(...ns) / 200);
      for (let x = x0; x <= x1; x++)
        for (let n = n0; n <= n1; n++) {
          const key = x + "," + n;
          if (!this.buildingGrid.has(key)) this.buildingGrid.set(key, []);
          this.buildingGrid.get(key).push(index);
        }
      if (index % 1500 === 0) await tick();
    }
    this.buildingRanges = ranges;
    this.triangleIds = new Uint32Array(triangleIds);
    this.layers.buildings = new THREE.Mesh(
      this.geometry(positions, colors),
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.95,
        side: THREE.DoubleSide,
      }),
    );
    this.scene.add(this.layers.buildings);
  }

  buildingColor(b) {
    if (b.height_ft === null) return new THREE.Color("#afb5a3");
    if (this.colorMode === "height")
      return new THREE.Color().setHSL(
        0.12 - (Math.min(b.height_ft, 100) / 100) * 0.1,
        0.4,
        0.73 - (Math.min(b.height_ft, 100) / 100) * 0.2,
      );
    if (this.colorMode === "age") {
      const p = this.data.parcels[b.overlaps[0]?.[0]],
        year = p?.years?.[0];
      return new THREE.Color(
        !year
          ? "#b6b9ac"
          : year < 1900
            ? "#ae9079"
            : year < 1940
              ? "#c5ae85"
              : year < 1980
                ? "#b7c0a1"
                : "#89aaa1",
      );
    }
    return neutral
      .clone()
      .multiplyScalar(0.96 + ((parseInt(b.id.slice(-2), 10) || 0) % 9) * 0.009);
  }

  recolor(mode) {
    this.dirty = true;
    this.colorMode = mode;
    const colors = this.layers.buildings.geometry.getAttribute("color");
    for (let i = 0; i < this.data.buildings.length; i++) {
      const c = this.buildingColor(this.data.buildings[i]);
      const [start, end] = this.buildingRanges[i];
      for (let k = start / 3; k < end / 3; k++) colors.setXYZ(k, c.r, c.g, c.b);
    }
    colors.needsUpdate = true;
  }

  makeParcels() {
    const positions = [];
    for (const p of this.data.parcels)
      for (const poly of p.rings)
        for (const ring of poly)
          for (let i = 0; i < ring.length; i += 2) {
            const j = (i + 2) % ring.length,
              ax = ring[i] / 10,
              an = ring[i + 1] / 10,
              bx = ring[j] / 10,
              bn = ring[j + 1] / 10;
            positions.push(
              ax,
              this.ground(ax, an) + 2.2,
              -an,
              bx,
              this.ground(bx, bn) + 2.2,
              -bn,
            );
          }
    this.layers.parcels = new THREE.LineSegments(
      this.geometry(positions),
      new THREE.LineBasicMaterial({
        color: "#849374",
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    this.layers.parcels.visible = false;
    this.scene.add(this.layers.parcels);
  }

  makeCanopy() {
    const records = (this.data.canopy?.samples ?? []).filter(([x, n, top]) => {
      const h = top - this.ground(x, n);
      return h >= 15 && h <= 150;
    });
    const crowns = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({
        color: "#70975f",
        roughness: 1,
        flatShading: true,
      }),
      records.length,
    );
    const trunks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.6, 0.9, 1, 5),
      new THREE.MeshStandardMaterial({ color: "#8a8167", roughness: 1 }),
      records.length,
    );
    const object = new THREE.Object3D(),
      color = new THREE.Color();
    records.forEach(([x, n, top], i) => {
      const base = this.ground(x, n),
        h = top - base,
        r = Math.max(7, Math.min(18, h * 0.21));
      object.position.set(x, base + h * 0.72, -n);
      object.scale.set(r, h * 0.29, r);
      object.rotation.set(0, (x + n) % 6, 0);
      object.updateMatrix();
      crowns.setMatrixAt(i, object.matrix);
      color.setHSL(
        0.25 + (i % 9) * 0.003,
        0.19 + (i % 5) * 0.01,
        0.39 + (i % 7) * 0.009,
      );
      crowns.setColorAt(i, color);
      object.position.y = base + h * 0.29;
      object.scale.set(1, h * 0.58, 1);
      object.updateMatrix();
      trunks.setMatrixAt(i, object.matrix);
    });
    this.layers.canopy = new THREE.Group();
    this.layers.canopy.add(crowns, trunks);
    this.scene.add(this.layers.canopy);
  }

  updateWalkDetail() {
    if (
      this.lastDetail &&
      Math.hypot(
        this.walkPosition.x - this.lastDetail.x,
        this.walkPosition.north - this.lastDetail.north,
      ) < 90
    )
      return;
    this.lastDetail = { ...this.walkPosition };
    if (this.windows) {
      this.scene.remove(this.windows);
      this.windows.geometry.dispose();
      this.windows.material.dispose();
    }
    const { x, north } = this.walkPosition,
      ids = new Set(),
      positions = [];
    for (let dx = -2; dx <= 2; dx++)
      for (let dn = -2; dn <= 2; dn++)
        for (const id of this.buildingGrid.get(
          Math.floor(x / 200) + dx + "," + (Math.floor(north / 200) + dn),
        ) ?? [])
          ids.add(id);
    for (const id of ids) {
      const b = this.data.buildings[id];
      if (
        b.height_ft === null ||
        b.height_ft < 13 ||
        Math.hypot(b.xy[0] - x, b.xy[1] - north) > 380
      )
        continue;
      const base = this.ground(...b.xy) + 1.6;
      for (const polygon of b.rings) {
        const ring = polygon[0];
        for (let k = 0; k < ring.length; k += 2) {
          const j = (k + 2) % ring.length,
            ax = ring[k] / 10,
            an = ring[k + 1] / 10,
            bx = ring[j] / 10,
            bn = ring[j + 1] / 10,
            length = Math.hypot(bx - ax, bn - an);
          if (length < 9) continue;
          const count = Math.max(1, Math.floor(length / 11)),
            dx = (bx - ax) / length,
            dn = (bn - an) / length;
          // A slight offset on either side makes procedural windows independent
          // of source ring winding; these details are explicitly illustration.
          for (
            let floor = 0;
            floor < Math.min(8, Math.floor(b.height_ft / 10));
            floor++
          )
            for (let w = 0; w < count; w++) {
              const center = ((w + 0.5) * length) / count,
                cx = ax + dx * center,
                cn = an + dn * center,
                low = base + 5 + floor * 10,
                high = Math.min(base + b.height_ft - 2, low + 4.2);
              if (high <= low) continue;
              for (const side of [-1, 1]) {
                const xx = cx + dn * 0.12 * side,
                  nn = cn - dx * 0.12 * side;
                const a = [xx - dx * 1.5, low, -(nn - dn * 1.5)],
                  b = [xx + dx * 1.5, low, -(nn + dn * 1.5)],
                  c = [a[0], high, a[2]],
                  d = [b[0], high, b[2]];
                for (const p of [a, b, c, c, b, d]) positions.push(...p);
              }
            }
        }
      }
    }
    this.windows = new THREE.Mesh(
      this.geometry(positions),
      new THREE.MeshStandardMaterial({
        color: "#7c8d87",
        roughness: 0.35,
        side: THREE.DoubleSide,
      }),
    );
    this.scene.add(this.windows);
  }

  makeBoundary() {
    const positions = [];
    for (const poly of this.data.boundary)
      for (const ring of poly)
        for (let i = 0; i < ring.length; i += 2) {
          const j = (i + 2) % ring.length,
            ax = ring[i] / 10,
            an = ring[i + 1] / 10,
            bx = ring[j] / 10,
            bn = ring[j + 1] / 10;
          positions.push(
            ax,
            this.ground(ax, an) + 4,
            -an,
            bx,
            this.ground(bx, bn) + 4,
            -bn,
          );
        }
    this.scene.add(
      new THREE.LineSegments(
        this.geometry(positions),
        new THREE.LineBasicMaterial({
          color: "#f8faec",
          transparent: true,
          opacity: 0.7,
        }),
      ),
    );
  }

  makeLabels() {
    const root = document.getElementById("place-labels");
    for (const p of this.data.places) {
      const element = document.createElement("div");
      element.className = "place-label";
      element.textContent = p.name.toUpperCase();
      root.append(element);
      this.labels.push({
        element,
        point: new THREE.Vector3(p.xy[0], this.ground(...p.xy) + 40, -p.xy[1]),
      });
    }
    for (const a of this.data.osm.areas
      .filter((a) => a.kind === "water" && a.name)
      .slice(0, 8)) {
      if (a.name.toLowerCase().includes("spy")) continue;
      const coords = a.rings[0]?.[0];
      if (!coords) continue;
      let x = 0,
        n = 0;
      for (let i = 0; i < coords.length; i += 2) {
        x += coords[i] / 10;
        n += coords[i + 1] / 10;
      }
      x /= coords.length / 2;
      n /= coords.length / 2;
      const element = document.createElement("div");
      element.className = "place-label";
      element.textContent = a.name.toUpperCase();
      element.style.fontStyle = "italic";
      root.append(element);
      this.labels.push({
        element,
        point: new THREE.Vector3(x, this.ground(x, n) + 30, -n),
      });
    }
  }

  select(kind, index) {
    this.dirty = true;
    this.selected = { kind, index };
    if (this.highlight) {
      this.scene.remove(this.highlight);
      this.highlight.geometry.dispose();
      this.highlight.material.dispose();
    }
    const record =
        kind === "building"
          ? this.data.buildings[index]
          : this.data.parcels[index],
      positions = [];
    for (const polygon of record.rings)
      for (const ring of polygon)
        for (let i = 0; i < ring.length; i += 2) {
          const j = (i + 2) % ring.length;
          for (const at of [i, j]) {
            const x = ring[at] / 10,
              n = ring[at + 1] / 10,
              y =
                kind === "building"
                  ? this.ground(...record.xy) + 1.8 + (record.height_ft ?? 0)
                  : this.ground(x, n) + 3;
            positions.push(x, y + 1, -n);
          }
        }
    this.highlight = new THREE.LineSegments(
      this.geometry(positions),
      new THREE.LineBasicMaterial({ color: "#e4754d", depthTest: false }),
    );
    this.highlight.renderOrder = 5;
    this.scene.add(this.highlight);
  }

  clearSelection() {
    this.dirty = true;
    if (this.highlight) {
      this.scene.remove(this.highlight);
      this.highlight.geometry.dispose();
      this.highlight = null;
    }
    this.selected = null;
  }

  goTo(x, north, distance = 1600, instant = false) {
    this.dirty = true;
    this.focus = { x, north };
    if (this.mode === "walk") {
      const near = this.nearestRoad(x, north);
      this.walkPosition = { x: near[0], north: near[1] };
      return;
    }
    const y = this.ground(x, north),
      target = new THREE.Vector3(x, y, -north);
    const offset = this.flat
      ? new THREE.Vector3(0, distance, 0.01)
      : new THREE.Vector3(distance * 0.36, distance * 0.76, distance * 0.66);
    if (instant || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.controls.target.copy(target);
      this.camera.position.copy(target).add(offset);
      this.controls.update();
      this.flight = null;
    } else
      this.flight = {
        start: performance.now(),
        from: this.camera.position.clone(),
        to: target.clone().add(offset),
        targetFrom: this.controls.target.clone(),
        targetTo: target,
      };
  }

  nearestRoad(x, north) {
    const candidates = this.roadPoints
      .map((p) => ({ p, d: (p[0] - x) ** 2 + (p[1] - north) ** 2 }))
      .sort((a, b) => a.d - b.d);
    for (const { p } of candidates) if (!this.collides(...p)) return p;
    return [x, north];
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.dirty = true;
    this.flight = null;
    if (mode === "walk") {
      const target = this.controls.target;
      this.focus = { x: target.x, north: -target.z };
      const p = this.nearestRoad(this.focus.x, this.focus.north);
      this.walkPosition = { x: p[0], north: p[1] };
      this.controls.enabled = false;
      this.camera.near = 0.3;
      this.camera.far = 25000;
      this.yaw = p[2] ?? 0;
      this.pitch = -0.02;
    } else {
      this.controls.enabled = true;
      this.camera.near = 1;
      this.camera.far = 90000;
      this.mode = mode;
      this.goTo(this.walkPosition.x, this.walkPosition.north, 1700, true);
    }
    this.mode = mode;
    this.camera.updateProjectionMatrix();
    this.keys.clear();
    if (mode === "walk") {
      this.lastDetail = null;
      this.scene.fog = new THREE.Fog("#e0e9d7", 700, 7000);
    } else {
      this.scene.fog = null;
      if (this.windows) {
        this.scene.remove(this.windows);
        this.windows.geometry.dispose();
        this.windows.material.dispose();
        this.windows = null;
      }
    }
  }

  collides(x, north) {
    return (
      this.buildingGrid.get(
        Math.floor(x / 200) + "," + Math.floor(north / 200),
      ) ?? []
    ).some((i) => pointInPolygons(x, north, this.data.buildings[i].rings));
  }

  move(dt) {
    let forward = 0,
      right = 0;
    if (
      this.keys.has("w") ||
      this.keys.has("arrowup") ||
      this.keys.has("forward")
    )
      forward++;
    if (
      this.keys.has("s") ||
      this.keys.has("arrowdown") ||
      this.keys.has("back")
    )
      forward--;
    if (
      this.keys.has("d") ||
      this.keys.has("arrowright") ||
      this.keys.has("right")
    )
      right++;
    if (
      this.keys.has("a") ||
      this.keys.has("arrowleft") ||
      this.keys.has("left")
    )
      right--;
    const norm = Math.hypot(forward, right) || 1,
      speed = (this.keys.has("shift") ? 18 : 7) * dt;
    const dx =
      ((Math.sin(this.yaw) * forward + Math.cos(this.yaw) * right) / norm) *
      speed;
    const dn =
      ((Math.cos(this.yaw) * forward - Math.sin(this.yaw) * right) / norm) *
      speed;
    const p = this.walkPosition;
    if (!this.collides(p.x + dx, p.north)) p.x += dx;
    if (!this.collides(p.x, p.north + dn)) p.north += dn;
    const t = this.data.terrain;
    p.x = Math.max(t.west + 30, Math.min(t.east - 30, p.x));
    p.north = Math.max(t.south + 30, Math.min(t.north - 30, p.north));
    const eye = this.ground(p.x, p.north) + 6.3;
    this.camera.position.set(p.x, eye, -p.north);
    this.camera.lookAt(
      p.x + Math.sin(this.yaw) * 10,
      eye + Math.sin(this.pitch) * 10,
      -p.north - Math.cos(this.yaw) * 10,
    );
  }

  pick(event) {
    if (!this.ready) return;
    const rect = this.container.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      (-(event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.layers.buildings.visible
      ? this.raycaster.intersectObject(this.layers.buildings)[0]
      : null;
    if (hit) {
      this.onSelect("building", this.triangleIds[hit.faceIndex]);
      return;
    }
    const ground = this.raycaster.intersectObject(this.terrainMesh)[0];
    if (!ground) return;
    const { x, z } = ground.point;
    const p = this.data.parcels.findIndex(
      (p) =>
        Math.hypot(p.xy[0] - x, p.xy[1] + z) < 2000 &&
        pointInPolygons(x, -z, p.rings),
    );
    if (p >= 0) this.onSelect("parcel", p);
  }

  registerEvents() {
    const canvas = this.renderer.domElement;
    let start = null,
      previous = null;
    canvas.addEventListener("pointerdown", (e) => {
      start = { x: e.clientX, y: e.clientY };
      previous = start;
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!previous || !e.buttons) return;
      if (this.mode === "walk") {
        this.yaw += (e.clientX - previous.x) * 0.004;
        this.pitch = Math.max(
          -1.2,
          Math.min(1, this.pitch - (e.clientY - previous.y) * 0.003),
        );
      }
      previous = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointerup", (e) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5)
        this.pick(e);
      start = null;
      previous = null;
    });
    canvas.addEventListener("pointercancel", () => {
      start = null;
      previous = null;
    });
    addEventListener("keydown", (e) => {
      if (
        ["INPUT", "SELECT", "TEXTAREA"].includes(
          document.activeElement?.tagName,
        )
      )
        return;
      const key = e.key.toLowerCase();
      if (
        this.mode === "walk" &&
        [
          "w",
          "a",
          "s",
          "d",
          "arrowup",
          "arrowdown",
          "arrowleft",
          "arrowright",
          "shift",
        ].includes(key)
      ) {
        e.preventDefault();
        this.keys.add(key);
      }
    });
    addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
    addEventListener("blur", () => this.keys.clear());
  }

  resize() {
    this.dirty = true;
    const w = this.container.clientWidth,
      h = this.container.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  animate(time) {
    const dt = Math.min((time - this.lastTime) / 1000, 0.05);
    this.lastTime = time;
    if (this.mode === "walk") {
      this.move(dt);
      if (this.ready) this.updateWalkDetail();
    } else if (this.flight) {
      const t = Math.min((time - this.flight.start) / 850, 1),
        ease = 1 - (1 - t) ** 3;
      this.camera.position.lerpVectors(this.flight.from, this.flight.to, ease);
      this.controls.target.lerpVectors(
        this.flight.targetFrom,
        this.flight.targetTo,
        ease,
      );
      this.controls.update();
      if (t === 1) this.flight = null;
    } else this.controls.update();
    const moved =
      this.lastCameraPosition.distanceToSquared(this.camera.position) > 1e-8 ||
      1 - Math.abs(this.lastCameraQuaternion.dot(this.camera.quaternion)) >
        1e-10;
    if (!this.dirty && !moved) return;
    this.dirty = false;
    this.lastCameraPosition.copy(this.camera.position);
    this.lastCameraQuaternion.copy(this.camera.quaternion);
    if (this.frameCount++ % 1 === 0) {
      for (const label of this.labels) {
        tmp.copy(label.point).project(this.camera);
        const visible = tmp.z < 1 && tmp.z > -1 && this.mode === "atlas";
        label.element.style.display = visible ? "" : "none";
        if (visible) {
          label.element.style.left =
            (tmp.x * 0.5 + 0.5) * this.container.clientWidth + "px";
          label.element.style.top =
            (-tmp.y * 0.5 + 0.5) * this.container.clientHeight + "px";
        }
      }
      const distance =
        this.mode === "walk"
          ? 100
          : this.camera.position.distanceTo(this.controls.target);
      const f = this.container.clientWidth / Math.max(1, distance * 0.8),
        choices = [25, 50, 100, 200, 500, 1000, 2000, 5000],
        scale = choices.find((v) => v * f > 50) ?? 5000;
      document.getElementById("scale").textContent =
        scale.toLocaleString() + " ft ━━━━━";
    }
    this.renderer.render(this.scene, this.camera);
  }

  view() {
    const p =
      this.mode === "walk"
        ? this.walkPosition
        : { x: this.controls.target.x, north: -this.controls.target.z };
    return {
      ...p,
      mode: this.mode,
      yaw: this.yaw,
      distance: this.camera.position.distanceTo(this.controls.target),
      azimuth: this.controls.getAzimuthalAngle(),
      polar: this.controls.getPolarAngle(),
    };
  }
}
