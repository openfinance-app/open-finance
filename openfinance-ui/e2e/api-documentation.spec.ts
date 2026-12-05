import { expect, test } from '@playwright/test';

test('Swagger UI renders the packaged OpenAPI document', async ({ page }) => {
  const documentResponse = page.waitForResponse(
    response => new URL(response.url()).pathname === '/v3/api-docs'
  );
  await page.goto('/swagger-ui/index.html');
  const response = await documentResponse;
  expect(response.ok()).toBe(true);
  const document = await response.json();
  await expect(page.locator('.swagger-ui .info .title')).toContainText(document.info.title);
  await expect(page.locator('.swagger-ui .opblock').first()).toBeVisible();
});
