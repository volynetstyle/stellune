import { test, expect } from '../fixtures/stellune.ts';

test('language changes reactively, retains observation and supports multilingual search', async ({
  page,
  stellune,
}, testInfo) => {
  await stellune.open();
  await stellune.pause();
  const canvas = await page.locator('#sky-viewport').elementHandle();
  await stellune.objects();
  await page.getByRole('button', { name: 'Moon', exact: true }).click();
  const selectedDate = await page.getByTestId('simulation-time').getAttribute('datetime');
  await page.locator('#interface-language').selectOption('uk');
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(page.getByRole('button', { name: 'Місяць', exact: true })).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Вибраний об’єкт' })
      .getByRole('heading', { name: 'Місяць', exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('simulation-time')).toHaveAttribute('datetime', selectedDate!);
  expect(await canvas!.evaluate((element) => element.isConnected)).toBe(true);
  await expect(page).toHaveTitle(/інтерактивний планетарій/);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifests/uk.webmanifest',
  );
  await page.screenshot({ path: testInfo.outputPath('locale-uk.png') });
  await page.getByRole('searchbox').fill('Sirius');
  await expect(page.locator('.search-results')).toContainText('Сіріус');
  await page.getByRole('searchbox').fill('Сіріус');
  await expect(page.locator('.search-results')).toContainText('Сіріус');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  await expect(page.locator('#interface-language')).toHaveValue('uk');
  await page.locator('#interface-language').selectOption('en');
  await stellune.objects();
  await expect(page.getByRole('button', { name: 'Moon', exact: true })).toBeVisible();
  await expect(page.locator('option[value="ru"]')).toHaveCount(0);
});

test('server negotiates language before hydration and localizes document metadata', async ({
  request,
}) => {
  const ukrainian = await request.get('/?lang=uk', {
    headers: { Accept: 'text/html', 'Accept-Language': 'en-US' },
  });
  expect(ukrainian.status()).toBe(200);
  expect(ukrainian.headers()['content-language']).toBe('uk');
  const html = await ukrainian.text();
  expect(html).toContain('lang="uk"');
  expect(html).toContain('Налаштування спостереження');
  expect(html).toContain('/manifests/uk.webmanifest');
  const english = await request.get('/?lang=en', {
    headers: { Accept: 'text/html', 'Accept-Language': 'uk-UA' },
  });
  expect(await english.text()).toContain('Observation settings');
});

test.describe('Ukrainian browser preferences', () => {
  test.use({ locale: 'uk-UA' });
  test('automatic language follows the browser and explicit English survives reload', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
    await expect(page.locator('#interface-language')).toHaveValue('auto');
    await page.locator('#interface-language').selectOption('en');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.locator('#interface-language').selectOption('auto');
    await expect(page.locator('html')).toHaveAttribute('lang', 'uk');
  });
});
