import { test, expect } from "@playwright/test";

test("atlas, address search, source inspection, layers and share links", async ({
  page,
}, testInfo) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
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
  await expect(page.locator("#data-stats")).toContainText("13,491");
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
  await page.goto("/");
  await page.waitForFunction(() => window.openArlington?.scene?.ready);
  await page.locator("#walk-mode").click();
  await expect(page.locator("#walk-help")).toBeVisible();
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
  expect(errors).toEqual([]);
});
