import { expect, type Locator } from '@playwright/test';

/** Exercise the visible picker and its portalled options, including inside modal dialogs. */
export async function chooseRecord(trigger: Locator, name: string | RegExp): Promise<void> {
  await trigger.click();
  const list = trigger.page().getByRole('listbox');
  await list.getByRole('option', { name }).click();
  await expect(list).toBeHidden();
}

/** Multiple selections stay open between choices. Dismiss them without changing the last choice. */
export async function toggleRecords(trigger: Locator, ...names: string[]): Promise<void> {
  await trigger.click();
  const list = trigger.page().getByRole('listbox');
  await expect(list).toHaveAttribute('aria-multiselectable', 'true');
  for (const name of names) {
    await list.getByRole('option', { name, exact: true }).click();
  }
  await expect(list).toBeVisible();
  await trigger.page().keyboard.press('Escape');
  await expect(list).toBeHidden();
}
