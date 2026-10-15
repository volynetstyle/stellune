import { test, expect } from '../fixtures/stellune.ts';

test('UTC controls pause, accelerate, reverse and cross midnight', async ({ page, stellune }) => {
  await stellune.open();
  await stellune.pause();
  await stellune.setDate('2024-02-28T23:59:59Z');
  await page.waitForTimeout(1100);
  await expect(page.getByTestId('simulation-time')).toHaveAttribute(
    'datetime',
    '2024-02-28T23:59:59.000Z',
  );
  const input = page.getByLabel('Date and time UTC');
  await input.fill('1899-12-31T23:59');
  await input.dispatchEvent('change');
  await expect(page.getByRole('alert')).toContainText('1900');
  await expect(page.getByTestId('simulation-time')).toHaveAttribute(
    'datetime',
    '2024-02-28T23:59:59.000Z',
  );
  await stellune.setDate('2024-02-28T23:59:59Z');
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await page.getByRole('button', { name: 'Expand time controls', exact: true }).click();
  await page.getByRole('button', { name: '3600×', exact: true }).click();
  await expect(page.getByTestId('simulation-time')).toHaveAttribute('datetime', /^2024-02-29T/);
  await stellune.pause();
  await stellune.setDate('2024-03-01T00:00:01Z');
  await page.getByRole('button', { name: 'Close settings', exact: true }).click();
  await page.getByRole('button', { name: 'Reverse time', exact: true }).click();
  await expect(page.locator('main')).toHaveAttribute('data-time-scale', '-3600');
  await expect(page.getByTestId('simulation-time')).toHaveAttribute('datetime', /^2024-02-29T/);
  await stellune.pause();
});
