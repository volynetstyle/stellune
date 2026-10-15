import { test, expect } from '../fixtures/stellune.ts';

test('observer, layers, search and body focus remain interactive', async ({ page, stellune }) => {
  await stellune.open();
  await stellune.pause();
  await stellune.settings();
  await page.getByLabel('Observing location').selectOption({ label: 'Sydney' });
  for (const label of [
    'Atmosphere',
    'Constellations',
    'Coordinate grid',
    'Landscape',
    'Object labels',
    'Milky Way',
  ]) {
    const layer = page.getByRole('checkbox', { name: new RegExp(`^${label}`) });
    const checked = await layer.isChecked();
    await layer.setChecked(!checked);
    await expect(layer).toBeChecked({ checked: !checked });
    await layer.setChecked(checked);
  }
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await stellune.objects();
  await page.getByRole('button', { name: 'Moon', exact: true }).click();
  const focusButton = page.getByRole('button', { name: 'Center view', exact: true });
  const focusElement = await focusButton.elementHandle();
  await page.waitForTimeout(600);
  expect(await focusElement!.evaluate((element) => element.isConnected)).toBe(true);
  await page.getByRole('button', { name: 'Center view', exact: true }).click();
  await expect(
    page
      .getByRole('region', { name: 'Selected object' })
      .getByRole('heading', { name: 'Moon', exact: true }),
  ).toBeVisible();
  const search = page.getByRole('searchbox');
  await search.fill('Sirius');
  await page
    .locator('.search-results')
    .getByRole('button', { name: /Sirius/ })
    .click();
  await expect(
    page
      .getByRole('region', { name: 'Selected object' })
      .getByRole('heading', { name: 'Sirius', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: /Eclipse of April 8, 2024/ }).click();
  await expect(page.getByTestId('simulation-time')).toHaveAttribute(
    'datetime',
    '2024-04-08T18:42:00.000Z',
  );
  await expect(page.getByText('Sun coverage 100%', { exact: true })).toBeVisible();
});
