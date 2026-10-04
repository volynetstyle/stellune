import { test, expect } from "../fixtures/stellune";

test("complete production bundle starts offline and restores observation preferences", async ({ page, context, stellune }) => {
  await stellune.open();
  await page.locator(".about-details summary").click();
  await expect(page.getByTestId("offline-status")).toHaveAttribute("data-ready", "true", { timeout: 30000 });
  await expect(page.getByRole("heading", { name: "Небо всегда с вами", exact: true })).toBeVisible();
  await stellune.settings();
  await page.getByLabel("Место наблюдения", { exact: true }).selectOption("Тейде");
  await stellune.pause();
  await page.getByLabel("Дата и время UTC").fill("2024-04-08T18:42");
  await page.getByLabel("Дата и время UTC").dispatchEvent("change");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#sky-viewport")).toHaveAttribute("data-scene-ready", "true", { timeout: 20000 });
  await expect(page.getByLabel("Место наблюдения", { exact: true })).toHaveValue("Тейде");
  await expect(page.getByTestId("simulation-time")).toHaveAttribute("datetime", "2024-04-08T18:42:00.000Z");
  await expect(page.locator("main")).toHaveAttribute("data-time-scale", "0");
  await page.locator(".about-details summary").click();
  await expect(page.getByTestId("offline-status")).toContainText("Работаем без интернета");
  // A second launch proves that the offline shell and lazy chunks remain reusable.
  await page.reload();
  await expect(page.locator("#sky-viewport")).toHaveAttribute("data-layers-ready", "true", { timeout: 20000 });
});

test("settings export and validated import work without a server", async ({ page, stellune }) => {
  await stellune.open();
  await page.locator(".about-details summary").click();
  await page.evaluate(() => {
    const event = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(event, { prompt: async () => { document.documentElement.dataset.installPrompt = "shown"; }, userChoice: Promise.resolve({ outcome: "accepted" }) });
    window.dispatchEvent(event);
  });
  await page.getByRole("button", { name: "Установить Stellune", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-install-prompt", "shown");
  await page.screenshot({ path: "test-results/local-first-panel.png" });
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Экспорт настроек", exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toBe("stellune-observation.json");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  const preferences = await page.evaluate(() => JSON.parse(localStorage.getItem("stellune:preferences:v1")!));
  preferences.observer = { name: "Тейде", latitude: 28.3006, longitude: -16.5106, elevation: 2390 };
  preferences.timeScale = 0;
  await page.getByLabel("Файл настроек Stellune").setInputFiles({ name: "settings.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(preferences)) });
  await expect(page.getByLabel("Место наблюдения", { exact: true })).toHaveValue("Тейде");
  await page.getByLabel("Файл настроек Stellune").setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"version":1}') });
  await expect(page.getByText("Не удалось прочитать настройки.", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Место наблюдения", { exact: true })).toHaveValue("Тейде");
});
