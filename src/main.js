import "./style.css";
import { ArlingtonScene } from "./scene.js";
import {
  loadAtlas,
  feet,
  escapeHTML as esc,
  searchRecords,
  encodeView,
  decodeView,
} from "./data.js";

const $ = (id) => document.getElementById(id);
let data,
  scene,
  selected = null,
  activePlace = "center",
  results = [],
  toastTimer;

function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3000);
}
function showPanel(name) {
  for (const panel of document.querySelectorAll(".panel"))
    panel.hidden = panel.id !== name + "-panel";
  for (const tab of document.querySelectorAll(".tab"))
    tab.classList.toggle("active", tab.dataset.panel === name);
}
for (const button of document.querySelectorAll(".tab"))
  button.addEventListener("click", () => showPanel(button.dataset.panel));
$("open-sources").addEventListener("click", () => showPanel("data"));
$("mobile-open").addEventListener("click", () =>
  $("sidebar").classList.add("open"),
);
$("mobile-close").addEventListener("click", () =>
  $("sidebar").classList.remove("open"),
);

function choosePlace(index, instant = false) {
  const p = data.places[index];
  activePlace = p.id;
  $("location-name").textContent = p.name;
  scene?.goTo(...p.xy, 2100, instant);
  for (const b of $("places").children)
    b.classList.toggle("active", b.dataset.place === p.id);
  $("sidebar").classList.remove("open");
  closeInspector();
}

function fillPlaces() {
  data.places.forEach((p, index) => {
    const button = document.createElement("button");
    button.className = "place-card";
    button.dataset.place = p.id;
    button.title = p.description;
    button.innerHTML = `<span class="place-art" aria-hidden="true"></span><span class="place-number">0${index + 1}</span><strong>${esc(p.name)}</strong><span class="arrow">↗</span>`;
    button.addEventListener("click", () => choosePlace(index));
    $("places").append(button);
  });
  const { buildings, parcels, addresses, heights } = data.meta.counts;
  $("data-stats").innerHTML = [
    [buildings, "mapped structures"],
    [parcels, "native parcel polygons"],
    [addresses, "searchable addresses"],
    [heights, "supported height estimates"],
    [data.meta.counts.public_trees, "public shade trees"],
    [data.meta.counts.town_buildings_added, "added town outlines"],
  ]
    .map(([n, l]) => `<div><strong>${feet(n)}</strong><span>${l}</span></div>`)
    .join("");
}

function closeInspector() {
  selected = null;
  $("inspector").hidden = true;
  scene?.clearSelection();
}
$("close-inspector").addEventListener("click", closeInspector);

function selectRecord(kind, index, { fly = false } = {}) {
  if (kind === "tree") {
    selectTree(index, { fly });
    return;
  }
  selected = { kind, index };
  const record =
    kind === "building" ? data.buildings[index] : data.parcels[index];
  if (!record) return;
  scene?.select(kind, index);
  const parcel =
    kind === "building" ? data.parcels[record.overlaps[0]?.[0]] : record;
  $("record-type").textContent =
    kind === "building" ? "BUILDING RECORD" : "PARCEL RECORD";
  $("record-title").textContent =
    parcel?.address ||
    (kind === "building" ? "Mapped structure" : "Mapped parcel");
  $("record-subtitle").textContent =
    kind === "building"
      ? `${record.source === "arlington" ? "Arlington GIS" : "MassGIS"} structure ${record.id} · ${data.meta.snapshot}`
      : `Parcel ${record.id} · FY2026 assessor records`;
  let details, note;
  if (kind === "building") {
    details = [
      [
        "Approx. roof height",
        record.height_ft === null
          ? "Unknown"
          : feet(record.height_ft, 1) + " ft",
      ],
      ["Outline imagery", record.imagery_date],
      ["Mapped roof area", feet(record.area_sqft) + " sq ft"],
      ["Recorded year built", parcel?.years?.join(", ") || "Not recorded"],
      [
        "Height source",
        record.height_source === "arlington-elevation-difference"
          ? "Arlington GIS · elevation difference"
          : record.height_ft === null
            ? "Not available"
            : "USGS lidar · 2021",
      ],
      ["Roof model", record.roof ? "LiDAR-fitted gable" : "Simplified mass"],
      ...(record.height_source === "usgs-lidar-2021"
        ? [
            [
              "Roof / ground points",
              feet(record.roof_points) + " / " + feet(record.ground_points),
            ],
          ]
        : []),
      ...(record.town
        ? [
            [
              "Town building ID",
              record.town.building_id ?? record.town.object_id,
            ],
            [
              "Town height",
              record.town.height_ft === null
                ? "Not available"
                : feet(record.town.height_ft, 1) + " ft",
            ],
          ]
        : []),
    ];
    note =
      record.height_ft === null
        ? "Insufficient or conflicting height data. This structure is drawn as a flat outline; no height is invented."
        : `${record.height_source === "arlington-elevation-difference" ? "Town TopHeight minus BaseElev, interpreted as feet. The raw top value is an elevation, not an extrusion height." : "Approximate class-6 roof p99 minus class-2 ground-ring median."} ${record.roof ? `Simple gable fitted to 2021 roof returns; held-out p90 residual ${feet(record.roof.held_out_p90_ft, 1)} ft against the same LiDAR acquisition, not independent accuracy.` : "Flat roof shape is illustrative."} Facades are illustrative. The ground surface is smoothed for display; this is not a survey.`;
    if (record.overlaps.length > 1)
      note += " This outline overlaps more than one parcel.";
  } else {
    details = [
      ["Mapped parcel area", feet(record.area_sqft) + " sq ft"],
      ["Assessor records", feet(record.assessor_records)],
      ["Recorded building year", record.years.join(", ") || "Not recorded"],
      ["Addresses", feet(record.addresses.length)],
      ["Use codes", record.use_codes.join(", ") || "Not recorded"],
      ["Record edition", "FY2026"],
    ];
    note =
      "A parcel can contain several structures and assessor records. These mapped lines are for planning, not legal or surveyed boundaries. Owner and mailing information is omitted.";
  }
  $("record-details").innerHTML =
    `<dl>${details.map(([key, value]) => `<div><dt>${esc(key)}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl><p class="record-note">${esc(note)}</p>`;
  const source =
    kind === "building"
      ? record.source === "arlington"
        ? "https://www.arcgis.com/home/item.html?id=1268850555014b0894b4864452029376"
        : "https://www.mass.gov/info-details/massgis-data-building-structures-2-d"
      : "https://www.mass.gov/info-details/massgis-data-property-tax-parcels";
  $("record-actions").innerHTML =
    `<button id="walk-here">Walk nearby ↗</button><a href="${source}" target="_blank" rel="noreferrer">Source & method ↗</a><button id="copy-record">Copy link</button>`;
  $("walk-here").addEventListener("click", () => {
    scene?.goTo(...record.xy, 600, true);
    setMode("walk");
    $("inspector").hidden = true;
  });
  $("copy-record").addEventListener("click", shareView);
  $("inspector").hidden = false;
  $("sidebar").classList.remove("open");
  if (fly) scene?.goTo(...record.xy, 700);
}

function selectTree(index, { fly = false } = {}) {
  const record = data.trees[index];
  if (!record) return;
  selected = { kind: "tree", index };
  scene?.select("tree", index);
  $("record-type").textContent = "PUBLIC SHADE TREE";
  $("record-title").textContent =
    record.common_name ||
    [record.genus, record.species].filter(Boolean).join(" ") ||
    "Recorded tree";
  $("record-subtitle").textContent =
    `Arlington GIS · ${record.asset_id || record.id}`;
  const details = [
    [
      "Scientific name",
      [record.genus, record.species].filter(Boolean).join(" ") ||
        "Not recorded",
    ],
    [
      "Recorded height",
      record.height_ft === null
        ? "Not recorded"
        : feet(record.height_ft, 1) + " ft",
    ],
    [
      "Trunk diameter",
      record.dbh_inches === null
        ? "Not recorded"
        : feet(record.dbh_inches, 1) + " in",
    ],
    ["Inventory status", record.status],
    ["Location type", record.location_type || "Not recorded"],
    ["Record edited", record.edited?.slice(0, 10) || "Not recorded"],
  ];
  $("record-details").innerHTML =
    `<dl>${details.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl><p class="record-note">Town inventory location and attributes. Only Planted records without a removal date are shown. Crown shape is illustrative.${record.height_ft === null ? " No height is recorded; a 24 ft display size is used." : ""} An inventory record does not verify current tree survival.</p>`;
  $("record-actions").innerHTML =
    '<button id="walk-here">Walk nearby ↗</button><a href="https://www.arcgis.com/home/item.html?id=dc385c1084d1432ebc792ffcb20bcfa4" target="_blank" rel="noreferrer">Town tree source ↗</a><button id="copy-record">Copy link</button>';
  $("walk-here").addEventListener("click", () => {
    scene?.goTo(...record.xy, 600, true);
    setMode("walk");
    $("inspector").hidden = true;
  });
  $("copy-record").addEventListener("click", shareView);
  $("inspector").hidden = false;
  $("sidebar").classList.remove("open");
  if (fly) scene?.goTo(...record.xy, 700);
}

function showSearch() {
  results = searchRecords($("search").value, data);
  const root = $("search-results");
  root.innerHTML = "";
  root.hidden = !$("search").value.trim();
  if (!results.length) {
    const p = document.createElement("div");
    p.className = "no-results";
    p.textContent = "No match. Try a street name or house number.";
    root.append(p);
  }
  results.forEach((result, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    button.textContent =
      (result.kind === "place" ? "↗  " : "⌕  ") + result.text;
    button.addEventListener("click", () => chooseResult(index));
    root.append(button);
  });
}
function chooseResult(index) {
  const result = results[index];
  if (!result) return;
  $("search").value = result.text;
  $("search-results").hidden = true;
  if (result.kind === "place") choosePlace(result.index);
  else selectRecord("parcel", result.index, { fly: true });
}
$("search").addEventListener("input", () => data && showSearch());
$("search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  chooseResult(0);
});
$("search").addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown") {
    $("search-results").querySelector("button")?.focus();
    event.preventDefault();
  }
});
$("search-results").addEventListener("keydown", (event) => {
  const items = [...$("search-results").querySelectorAll("button")],
    index = items.indexOf(document.activeElement);
  if (event.key === "ArrowDown") {
    items[(index + 1) % items.length]?.focus();
    event.preventDefault();
  }
  if (event.key === "ArrowUp") {
    items[(index - 1 + items.length) % items.length]?.focus();
    event.preventDefault();
  }
});
document.addEventListener("click", (event) => {
  if (!$("search-form").contains(event.target))
    $("search-results").hidden = true;
});

function setMode(mode) {
  if (!scene) return;
  scene.setMode(mode);
  document.body.classList.toggle("walking", mode === "walk");
  $("sidebar").classList.remove("open");
  $("atlas-mode").classList.toggle("active", mode === "atlas");
  $("walk-mode").classList.toggle("active", mode === "walk");
  $("walk-help").hidden = mode !== "walk";
  $("walk-controls").hidden = mode !== "walk";
  $("legend").hidden = mode === "walk";
  $("flat-view").disabled = mode === "walk";
  $("scene").focus();
}
$("atlas-mode").addEventListener("click", () => setMode("atlas"));
$("walk-mode").addEventListener("click", () => setMode("walk"));
$("exit-walk").addEventListener("click", () => setMode("atlas"));
for (const button of document.querySelectorAll("[data-move]")) {
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    scene?.keys.add(button.dataset.move);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
    button.addEventListener(type, () =>
      scene?.keys.delete(button.dataset.move),
    );
}
for (const layer of [
  "buildings",
  "parcels",
  "streets",
  "parks",
  "canopy",
  "trees",
])
  $("layer-" + layer)?.addEventListener("change", (event) => {
    if (scene?.layers[layer])
      scene.layers[layer].visible = event.target.checked;
    if (scene) scene.dirty = true;
    scene?.walkDetail.layers();
    if (scene?.mode === "walk") scene.renderer.shadowMap.needsUpdate = true;
  });
$("color-by").addEventListener("change", (event) =>
  scene?.recolor(event.target.value),
);
$("zoom-in").addEventListener("click", () => {
  if (!scene) return;
  scene.dirty = true;
  if (scene.mode === "walk") {
    scene.camera.fov = Math.max(25, scene.camera.fov - 5);
    scene.camera.updateProjectionMatrix();
  } else
    scene.camera.position
      .sub(scene.controls.target)
      .multiplyScalar(0.75)
      .add(scene.controls.target);
});
$("zoom-out").addEventListener("click", () => {
  if (!scene) return;
  scene.dirty = true;
  if (scene.mode === "walk") {
    scene.camera.fov = Math.min(80, scene.camera.fov + 5);
    scene.camera.updateProjectionMatrix();
  } else
    scene.camera.position
      .sub(scene.controls.target)
      .multiplyScalar(1.3)
      .add(scene.controls.target);
});
$("reset-view").addEventListener("click", () => {
  setMode("atlas");
  const p = data.places[0];
  scene.goTo(...p.xy, 7000);
  $("location-name").textContent = "Arlington, Massachusetts";
  closeInspector();
});
$("north").addEventListener("click", () => {
  if (!scene) return;
  if (scene.mode === "walk") {
    scene.yaw = 0;
    return;
  }
  const distance = scene.camera.position.distanceTo(scene.controls.target);
  scene.camera.position.set(
    scene.controls.target.x,
    scene.controls.target.y + distance * 0.8,
    scene.controls.target.z + distance * 0.6,
  );
});
$("flat-view").addEventListener("click", () => {
  if (!scene) return;
  scene.flat = !scene.flat;
  $("flat-view").textContent = scene.flat ? "3D" : "2D";
  scene.goTo(
    scene.controls.target.x,
    -scene.controls.target.z,
    scene.camera.position.distanceTo(scene.controls.target),
  );
});
addEventListener("keydown", (event) => {
  if (
    event.key === "/" &&
    !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)
  ) {
    event.preventDefault();
    $("sidebar").classList.add("open");
    showPanel("explore");
    $("search").focus();
  }
  if (event.key === "Escape") {
    $("search-results").hidden = true;
    $("sidebar").classList.remove("open");
    closeInspector();
  }
});

async function shareView() {
  if (!scene) return;
  const view = { ...scene.view(), place: activePlace };
  if (selected)
    view[selected.kind] = (
      selected.kind === "building"
        ? data.buildings
        : selected.kind === "tree"
          ? data.trees
          : data.parcels
    )[selected.index].id;
  const hash = encodeView(view);
  history.replaceState(null, "", hash);
  try {
    await navigator.clipboard.writeText(location.href);
    toast("View link copied");
  } catch {
    toast("View saved in the address bar");
  }
}
$("share").addEventListener("click", shareView);

function restoreView() {
  const view = decodeView(location.hash);
  if (view.place) {
    const index = data.places.findIndex((p) => p.id === view.place);
    if (index >= 0) choosePlace(index, true);
  }
  if (view.x !== null && view.north !== null)
    scene.goTo(view.x, view.north, view.distance ?? 2000, true);
  if (view.mode === "atlas" && view.azimuth !== null && view.polar !== null) {
    const d = view.distance ?? 2000,
      t = scene.controls.target;
    scene.camera.position.set(
      t.x + d * Math.sin(view.polar) * Math.sin(view.azimuth),
      t.y + d * Math.cos(view.polar),
      t.z + d * Math.sin(view.polar) * Math.cos(view.azimuth),
    );
    scene.controls.update();
  }
  if (view.mode === "walk") {
    setMode("walk");
    if (view.x !== null && view.north !== null)
      scene.walkPosition = { x: view.x, north: view.north };
    if (view.yaw !== null) scene.yaw = view.yaw;
  }
  for (const kind of ["building", "parcel", "tree"])
    if (view[kind]) {
      const records =
          kind === "building"
            ? data.buildings
            : kind === "tree"
              ? data.trees
              : data.parcels,
        index = records.findIndex((r) => r.id === view[kind]);
      if (index >= 0) selectRecord(kind, index);
    }
}

async function boot() {
  try {
    data = await loadAtlas();
    fillPlaces();
    try {
      scene = new ArlingtonScene($("scene"), data, selectRecord);
      await scene.build((text) => ($("loading-status").textContent = text));
      restoreView();
    } catch (error) {
      console.error(error);
      $("webgl-error").hidden = false;
      toast(
        "3D unavailable; address search and source records remain available.",
      );
    }
    $("loading").classList.add("done");
    setTimeout(() => ($("loading").hidden = true), 650);
    window.openArlington = {
      data,
      scene,
      selectRecord,
      search: (query) => searchRecords(query, data),
      ready: true,
    };
  } catch (error) {
    console.error(error);
    $("loading-status").textContent =
      "The data snapshot could not be opened. Please reload or check the local server.";
    $("loading").querySelector(".loading-bar").hidden = true;
  }
}
boot();
