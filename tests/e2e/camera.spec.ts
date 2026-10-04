import { test, expect } from "../fixtures/stellune";

test("sky drag, zoom and layout work at the project's viewport", async ({ page, stellune }) => {
  await stellune.open();
  await stellune.pause();
  await stellune.settings();
  await page.getByRole("button", { name: "Закрыть настройки", exact: true }).click();
  const sky = page.locator("#sky-viewport");
  const rect = (await sky.boundingBox())!;
  const telemetry = page.locator(".telemetry");
  const before = await telemetry.textContent();
  const x = rect.x + rect.width * 0.72;
  const y = rect.y + rect.height * 0.43;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - rect.width * 0.18, y + rect.height * 0.08, { steps: 12 });
  await page.mouse.up();
  await expect(telemetry).not.toHaveText(before!);
  const fov = telemetry.locator("span").filter({ hasText: /^FOV/ });
  const fovBefore = await fov.textContent();
  await sky.focus();
  await page.keyboard.down("Equal");
  await page.waitForTimeout(350);
  await page.keyboard.up("Equal");
  await expect(fov).not.toHaveText(fovBefore!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await stellune.settings();
  await expect(page.getByLabel("Место наблюдения")).toBeVisible();
});
