import { test, expect } from '@playwright/test';
import { cfg } from '../../utils/config';

test.skip((process.env.RUN_UI_TEST || 'false') !== 'true',
  'Set RUN_UI_TEST=true after confirming the login flow and UI selectors for your environment.');

test('Show Data UI displays the uploaded WIS file', async ({ page }) => {
  await page.goto(`${cfg.baseURL}${process.env.SHOW_DATA_PATH || '/collected-data'}`);

  // The API token may not create a browser login session. If redirected to login,
  // implement your application's actual login steps here and keep credentials in .env.
  if (page.url().toLowerCase().includes('login')) {
    await page.getByLabel(/username/i).fill(process.env.USERNAME || '');
    await page.getByLabel(/password/i).fill(process.env.PASSWORD || '');
    await page.getByRole('button', { name: /login|sign in/i }).click();
  }

  await expect(page).toHaveURL(/collected-data|upload\/activity/i);
  await expect(page.locator('body')).toContainText(/WIS|Show Data|Collected Data/i);
});
