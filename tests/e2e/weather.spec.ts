import { test, expect } from "../fixtures/stellune";
import { weatherPayload } from "../fixtures/weather";
import { LOCATIONS } from "../../src/astronomy/locations";

test("local weather follows location and date, affects the sky and can be disabled", async ({ page, stellune }, testInfo) => {
  const epoch = Date.now();
  const requests: string[] = [];
  await page.route("https://api.open-meteo.com/v1/forecast?**", route => {
    const url = new URL(route.request().url());
    requests.push(url.href);
    const temperature = url.searchParams.get("latitude") === String(LOCATIONS[1]!.latitude) ? 4 : 12;
    return route.fulfill({ json: weatherPayload(epoch, temperature, 5000, 85) });
  });
  await stellune.open(true);
  await page.waitForFunction(() => !!window.__stelluneLab);
  await stellune.pause();
  await stellune.setDate(new Date(Math.floor(epoch / 3600000) * 3600000).toISOString());
  await stellune.settings();
  const weather = page.locator(".weather-section");
  await expect(weather).toHaveAttribute("data-weather-status", "ready");
  await expect(page.getByTestId("weather-temperature")).toHaveText("12.0 °C");
  await page.getByText("Weather details", { exact: true }).click();
  await expect(weather).toContainText("5.0 km");
  await expect(weather).toContainText("990 hPa");
  await expect(weather).toContainText("85% / 0% / 0%");
  await page.waitForTimeout(1500);
  const withWeather = await page.evaluate(() => window.__stelluneLab!.atmosphere());
  await page.screenshot({ path: testInfo.outputPath("local-weather.png") });
  await page.getByLabel("Use local weather", { exact: true }).uncheck();
  await expect(weather).toHaveAttribute("data-weather-status", "disabled");
  await expect(page.getByTestId("weather-temperature")).not.toBeVisible();
  await page.waitForTimeout(1500);
  const withoutWeather = await page.evaluate(() => window.__stelluneLab!.atmosphere());
  expect(Math.abs(withWeather.diffuseIrradiance - withoutWeather.diffuseIrradiance)).toBeGreaterThan(1e-10);
  await page.getByLabel("Use local weather", { exact: true }).check();
  await expect(weather).toHaveAttribute("data-weather-status", "ready");
  await page.getByLabel("Observing location", { exact: true }).selectOption("Lviv");
  await expect(page.getByTestId("weather-temperature")).toHaveText("4.0 °C");
  expect(requests.some(url => new URL(url).searchParams.get("elevation") === "296")).toBe(true);
  // Re-select the same location through the lab: the cached sample must stay applied.
  await page.evaluate(location => {
    const date = window.__stelluneLab!.snapshot()!.date;
    window.__stelluneLab!.setPreset({ date: new Date(date).toISOString(), location,
      view: { azimuth: 180, altitude: 32, fov: 90 } });
  }, LOCATIONS[1]!);
  await expect(weather).toHaveAttribute("data-weather-status", "ready");
  await stellune.setDate("2000-01-01T19:00:00Z");
  await expect(weather).toHaveAttribute("data-weather-status", "outside-range");
  await expect(page.getByTestId("weather-temperature")).not.toBeVisible();
  await expect(page.locator("#sky-viewport")).toHaveAttribute("data-scene-ready", "true");
});

test("saved weather is available offline and a failed request never blocks the sky", async ({ page, stellune }) => {
  let offline = false;
  const epoch = Date.now();
  await page.route("https://api.open-meteo.com/v1/forecast?**", route => offline
    ? route.abort("internetdisconnected") : route.fulfill({ json: weatherPayload(epoch, 8) }));
  await stellune.open(true);
  await stellune.settings();
  await expect(page.locator(".weather-section")).toHaveAttribute("data-weather-status", "ready");
  offline = true;
  await page.getByRole("button", { name: "Refresh weather", exact: true }).click();
  await expect(page.locator(".weather-section")).toHaveAttribute("data-weather-status", "cached");
  await expect(page.getByTestId("weather-temperature")).toHaveText("8.0 °C");
  await page.reload();
  await stellune.settings();
  await expect(page.getByTestId("weather-temperature")).toHaveText("8.0 °C");
  await page.getByLabel("Observing location", { exact: true }).selectOption("Lviv");
  await expect(page.locator(".weather-section")).toHaveAttribute("data-weather-status", "unavailable");
  await expect(page.getByTestId("weather-temperature")).not.toBeVisible();
  await expect(page.locator(".scene-error")).not.toBeVisible();
  await expect(page.locator("#sky-viewport")).toHaveAttribute("data-scene-ready", "true");
});
