import { test, expect } from "../fixtures/stellune";

test("observer, layers, search and body focus remain interactive", async ({ page, stellune }) => {
  await stellune.open();
  await stellune.pause();
  await stellune.settings();
  await page.getByLabel("Место наблюдения").selectOption({ label: "Сидней" });
  for (const label of ["Атмосфера", "Созвездия", "Сетка координат", "Ландшафт", "Названия объектов", "Млечный Путь"]) {
    const layer = page.getByRole("checkbox", { name: new RegExp(`^${label}`) });
    const checked = await layer.isChecked();
    await layer.setChecked(!checked);
    await expect(layer).toBeChecked({ checked: !checked });
    await layer.setChecked(checked);
  }
  await page.getByRole("button", { name: "Закрыть настройки", exact: true }).click();
  await stellune.objects();
  await page.getByRole("button", { name: "Луна", exact: true }).click();
  const focusButton = page.getByRole("button", { name: "В центр", exact: true });
  const focusElement = await focusButton.elementHandle();
  await page.waitForTimeout(600);
  expect(await focusElement!.evaluate(element => element.isConnected)).toBe(true);
  await page.getByRole("button", { name: "В центр", exact: true }).click();
  await expect(page.getByRole("region", { name: "Выбранный объект" }).getByRole("heading", { name: "Луна", exact: true })).toBeVisible();
  const search = page.getByRole("searchbox");
  await search.fill("Sirius");
  await page.locator(".search-results").getByRole("button", { name: /Сириус/ }).click();
  await expect(page.getByRole("region", { name: "Выбранный объект" }).getByRole("heading", { name: "Сириус", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Затмение 8 апреля 2024/ }).click();
  await expect(page.getByTestId("simulation-time")).toHaveAttribute("datetime", "2024-04-08T18:42:00.000Z");
  await expect(page.getByText("Покрытие Солнца 100.0%", { exact: true })).toBeVisible();
});
