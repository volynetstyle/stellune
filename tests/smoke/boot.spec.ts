import { test, expect } from "../fixtures/stellune";
import { createInitialState } from "../../src/initialState";

test("hydrates, creates HDR WebGL2 and draws a first frame", async ({ page, stellune }) => {
  await stellune.open();
  expect(await page.locator("#sky-viewport").evaluate(canvas => {
    const gl = (canvas as HTMLCanvasElement).getContext("webgl2");
    return !!gl && !!gl.getExtension("EXT_color_buffer_float");
  })).toBe(true);
  await expect(page.getByTestId("simulation-time")).toHaveAttribute("datetime", /Z$/);
  await expect(page.locator("#sky-viewport")).toHaveAttribute("data-layers-ready", "true");
  await expect(page.locator("#sky-viewport")).toHaveAttribute("data-psf-ready", "true");
});

test("refreshes the generated observing day after hydration", async ({ page, stellune }) => {
  const now = new Date("2030-01-15T12:00:00Z");
  await page.clock.setFixedTime(now);
  await stellune.open();
  await expect(page.getByTestId("simulation-time")).toHaveAttribute(
    "datetime", new RegExp(`^${createInitialState(now).initialDate.slice(0, 16)}`),
  );
});
