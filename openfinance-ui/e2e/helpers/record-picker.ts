import { expect, type Locator } from '@playwright/test';

/** Exercise the visible picker and its portalled options, including inside modal dialogs. */
export async function chooseRecord(trigger: Locator, name: string | RegExp): Promise<void> {
  await trigger.click();
  const list = trigger.page().getByRole('listbox');
  await list.getByRole('option', { name }).click();
  await expect(list).toBeHidden();
}
