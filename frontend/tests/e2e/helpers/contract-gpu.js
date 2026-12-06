const { expect } = require('@playwright/test');

/**
 * Set the contract wizard GPU controls.
 * option is the visible menu label, such as "NVIDIA A100".
 */
async function selectContractGpu(page, { option = 'NVIDIA A100', count = 1, confidential = true } = {}) {
  const gpuType = page.locator('.MuiFormControl-root').filter({ hasText: 'GPU Type' }).getByRole('combobox').first();
  await gpuType.scrollIntoViewIfNeeded();
  await gpuType.click();
  await page.getByRole('option', { name: option }).click();
  await page.getByLabel('Number of GPUs').fill(String(count));
  const confidentialBox = page.getByRole('checkbox', { name: 'Confidential GPU' });
  if (confidential) await confidentialBox.check();
  else await confidentialBox.uncheck();
}

async function expectGpuReview(page, text) {
  const summary = page.getByText('Contract Summary', { exact: true });
  await expect(summary).toBeVisible({ timeout: 30000 });
  const value = summary.locator('xpath=ancestor::*[contains(@class,"MuiCardContent-root")][1]').getByText('GPU:', { exact: true }).locator('xpath=following-sibling::*[1]');
  await expect(value).toHaveText(text, { timeout: 15000 });
}

async function expectContractGpuDetail(page, { gpus, confidential }) {
  await page.getByText('View/Edit Environment Specs').click();
  await expect(page.getByLabel('GPUs')).toHaveValue(gpus);
  await expect(page.getByLabel('Confidential GPU')).toHaveValue(confidential);
}

module.exports = {
  selectContractGpu,
  expectGpuReview,
  expectContractGpuDetail,
};
