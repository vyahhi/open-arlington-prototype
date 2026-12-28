import { test, expect } from "@playwright/test";

test("atlas, address search, source inspection, layers and share links", async ({
  page,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const external = [];
  page.on("request", (request) => {
    if (
      !request.url().startsWith("http://127.0.0.1:5179") &&
      !request.url().startsWith("data:")
    )
      external.push(request.url());
  });
  await page.goto("/");
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await expect(page.locator("#loading")).toBeHidden();
  const stats = await page.evaluate(
    () => window.openArlington.data.meta.counts,
  );
  expect(stats.heights).toBeGreaterThan(13000);
  expect(stats.parcels).toBe(12592);
  if (testInfo.project.name === "mobile")
    await page.locator("#mobile-open").click();
  await page.locator("#search").fill("730 mass");
  await expect(page.locator("#search-results")).toBeVisible();
  await page.locator("#search-results button").first().click();
  await expect(page.locator("#record-title")).toHaveText("730 MASS AVE");
  await expect(page.locator("#record-type")).toHaveText("PARCEL RECORD");
  await page.locator("#copy-record").click();
  await expect(page).toHaveURL(/parcel=/);
  const shared = page.url();
  await page.reload();
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await expect(page.locator("#record-title")).toHaveText("730 MASS AVE");
  await page.locator("#close-inspector").click();
  if (testInfo.project.name === "mobile")
    await page.locator("#mobile-open").click();
  await page.locator("#layer-parcels").check();
  expect(
    await page.evaluate(() => openArlington.scene.layers.parcels.visible),
  ).toBe(true);
  await page.locator("#color-by").selectOption("height");
  expect(await page.evaluate(() => openArlington.scene.colorMode)).toBe(
    "height",
  );
  await page.getByRole("button", { name: "The data" }).click();
  await expect(page.locator("#data-panel")).toBeVisible();
  await expect(page.locator("#data-stats")).toContainText(
    stats.heights.toLocaleString("en-US"),
  );
  await expect(page.locator("#data-stats")).toContainText(
    stats.public_trees.toLocaleString("en-US"),
  );
  if (testInfo.project.name === "mobile")
    await page.locator("#mobile-close").click();
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-atlas.png`,
  });
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  expect(shared).toContain("parcel=");
});

test("walking starts outside structures, moves, and restores from a shared view", async ({
  page,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await page.locator("#walk-mode").click();
  await expect(page.locator("#walk-help")).toBeVisible();
  await page.waitForFunction(
    () => window.openArlington.scene.walkDetail.stats.windows > 0,
  );
  const detail = await page.evaluate(() => {
    const s = openArlington.scene;
    return {
      sky: s.sky.visible,
      fov: s.camera.fov,
      windows: s.walkDetail.stats.windows,
      sidewalks: s.walkDetail.stats.sidewalkSections,
      drawn: s.layers.buildings.geometry.drawRange.count,
      total: s.atlasBuildingGeometry.attributes.position.count,
      mapped: s.walkTriangleIds.length * 3,
    };
  });
  expect(detail.sky).toBe(true);
  expect(detail.fov).toBe(65);
  expect(detail.windows).toBeGreaterThan(0);
  expect(detail.sidewalks).toBeGreaterThan(0);
  expect(detail.drawn).toBeLessThan(detail.total);
  expect(detail.drawn).toBe(detail.mapped);
  const before = await page.evaluate(() => ({
    view: openArlington.scene.view(),
    collision: openArlington.scene.collides(
      openArlington.scene.walkPosition.x,
      openArlington.scene.walkPosition.north,
    ),
  }));
  expect(before.collision).toBe(false);
  if (testInfo.project.name === "mobile") {
    const box = await page.locator('[data-move="forward"]').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(1400);
    await page.mouse.up();
  } else {
    await page.keyboard.down("w");
    await page.waitForTimeout(1400);
    await page.keyboard.up("w");
  }
  const after = await page.evaluate(() => openArlington.scene.view());
  expect(
    Math.hypot(after.x - before.view.x, after.north - before.view.north),
  ).toBeGreaterThan(0.1);
  await page.locator("#share").click();
  await expect(page).toHaveURL(/mode=walk/);
  await page.reload();
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  expect(await page.evaluate(() => openArlington.scene.mode)).toBe("walk");
  await page.screenshot({
    path: `test-results/${testInfo.project.name}-walk.png`,
  });
  await page.locator("#exit-walk").click();
  expect(await page.evaluate(() => openArlington.scene.mode)).toBe("atlas");
  expect(
    await page.evaluate(
      () =>
        openArlington.scene.layers.buildings.geometry ===
        openArlington.scene.atlasBuildingGeometry,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("walking picks the right building after culling, and detail obeys layer switches", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/");
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await page.locator("#walk-mode").click();
  await page.waitForFunction(
    () => window.openArlington.scene.walkDetail.stats.windows > 0,
  );
  const target = await page.evaluate(() => {
    const s = openArlington.scene,
      rect = s.renderer.domElement.getBoundingClientRect();
    for (const x of [-0.55, 0.55, -0.35, 0.35])
      for (const y of [0, 0.2, -0.2]) {
        s.raycaster.setFromCamera({ x, y }, s.camera);
        const hit = s.raycaster.intersectObject(s.layers.buildings)[0];
        if (!hit) continue;
        const tree = s.treeIntersection();
        if (tree && tree.distance < hit.distance) continue;
        const id = s.walkTriangleIds[hit.faceIndex],
          vertex = s.walkBuildingIndex.array[hit.faceIndex * 3],
          range = s.buildingRanges[id];
        return {
          id: s.data.buildings[id].id,
          correct: vertex >= range[0] / 3 && vertex < range[1] / 3,
          x: rect.x + (x * 0.5 + 0.5) * rect.width,
          y: rect.y + (-y * 0.5 + 0.5) * rect.height,
        };
      }
    return null;
  });
  expect(target).not.toBeNull();
  expect(target.correct).toBe(true);
  await page.mouse.click(target.x, target.y);
  await expect(page.locator("#record-subtitle")).toContainText(target.id);
  await page.locator("#close-inspector").click();
  await page.locator("#mobile-open").click();
  await page.locator("#layer-buildings").uncheck();
  await page.locator("#layer-streets").uncheck();
  expect(
    await page.evaluate(() =>
      openArlington.scene.walkDetail.group.children
        .filter((m) => ["buildings", "streets"].includes(m.userData.layer))
        .every((m) => !m.visible),
    ),
  ).toBe(true);
  await page.locator("#layer-buildings").check();
  await page.locator("#layer-streets").check();
  expect(
    await page.evaluate(() =>
      openArlington.scene.walkDetail.group.children.every((m) => m.visible),
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});

test("town structure heights and picked tree records preserve source, links and independent layers", async ({
  page,
}) => {
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await page.evaluate(() =>
    openArlington.selectRecord(
      "building",
      openArlington.data.buildings.findIndex((b) => b.source === "arlington"),
    ),
  );
  await expect(page.locator("#record-subtitle")).toContainText(
    "Arlington GIS structure",
  );
  await expect(page.locator("#record-details")).toContainText(
    "Town TopHeight minus BaseElev",
  );
  await page.locator("#close-inspector").click();
  await page.locator("#walk-mode").click();
  await page.waitForFunction(
    () => window.openArlington.scene.walkDetail.stats.windows > 0,
  );
  const target = await page.evaluate(() => {
    const s = openArlington.scene,
      rect = s.renderer.domElement.getBoundingClientRect();
    for (const x of [-0.4, 0.4, -0.7, 0.7, 0])
      for (const y of [0.2, 0.4, 0.6, 0, -0.2]) {
        s.raycaster.setFromCamera({ x, y }, s.camera);
        const tree = s.treeIntersection();
        if (!tree) continue;
        const building = s.raycaster.intersectObject(s.layers.buildings)[0];
        if (building && building.distance < tree.distance) continue;
        const t =
          s.data.trees[tree.object.userData.treeIndices[tree.instanceId]];
        return {
          asset: t.asset_id,
          id: t.id,
          x: rect.x + (x * 0.5 + 0.5) * rect.width,
          y: rect.y + (-y * 0.5 + 0.5) * rect.height,
        };
      }
    return null;
  });
  expect(target).not.toBeNull();
  await page.mouse.click(target.x, target.y);
  await expect(page.locator("#record-type")).toHaveText("PUBLIC SHADE TREE");
  await expect(page.locator("#record-subtitle")).toContainText(target.asset);
  await expect(page.locator("#record-details")).toContainText(
    "Recorded height",
  );
  await page.locator("#copy-record").click();
  await expect(page).toHaveURL(/tree=/);
  await page.reload();
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await expect(page.locator("#record-subtitle")).toContainText(target.asset);
  await page.locator("#close-inspector").click();
  await page.locator("#mobile-open").click();
  await page.locator("#layer-trees").uncheck();
  expect(
    await page.evaluate(() => ({
      trees: openArlington.scene.layers.trees.visible,
      canopy: openArlington.scene.layers.canopy.visible,
    })),
  ).toEqual({ trees: false, canopy: true });
  expect(errors).toEqual([]);
});
