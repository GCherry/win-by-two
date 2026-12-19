import { expect, test } from '@playwright/test';
import path from 'node:path';

const screenshotDir = process.env.WB2_SCREENSHOT_DIR;

test.describe('WB2 App Shell Happy Path', () => {
  test('loads default Mint Gold Black (Dark) shell with live API Online badge', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('API Online')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'mint-gold-black');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('button', { name: '7D' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'US Imperial' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText('220.5 lb')).toBeVisible();
    await expect(page.getByText('Fitbod MCP')).toBeVisible();
    await expect(page.getByText('Google Health')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sync Now' })).toBeVisible();

    if (screenshotDir) {
      await page.screenshot({
        path: path.join(screenshotDir, 'wb2_mint_gold_dark.png'),
        fullPage: false,
        animations: 'disabled',
      });
    }
  });

  test('switches palette, Dark/Light mode, time range, and units live', async ({ page }) => {
    await page.goto('/');

    await page.getByRole('button', { name: 'Gold · Black · White' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'gold-black-white');

    await page.getByRole('button', { name: 'Light mode' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.getByRole('button', { name: '30D' }).click();
    await expect(page.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Metric', exact: true }).click();
    await expect(page.getByText('100.0 kg')).toBeVisible();

    if (screenshotDir) {
      await page.screenshot({
        path: path.join(screenshotDir, 'wb2_gold_black_light.png'),
        fullPage: false,
        animations: 'disabled',
      });
    }
  });

  test('navigates across all 5 Icon Rail destinations', async ({ page }) => {
    await page.goto('/');

    const destinations = [
      'Workouts & Biometrics',
      'Ask WB2',
      'Export Excel',
      'Settings',
      'Dashboard',
    ];

    for (const label of destinations) {
      await page.getByRole('button', { name: label }).click();
      await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
      if (label === 'Settings') {
        await expect(page.getByTestId('source-card-fitbod')).toBeVisible();
        await expect(page.getByTestId('source-card-google-health')).toBeVisible();
      }
    }
  });
});
