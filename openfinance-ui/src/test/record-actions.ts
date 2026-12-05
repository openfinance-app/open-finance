import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Open the requested record's menu; portals put its items outside the card. */
export async function openRecordActions(index = 0, triggerName?: string | RegExp) {
  const existing = screen.queryByRole('menu');
  if (existing) return within(existing);
  const triggers = screen
    .getAllByRole('button', { name: triggerName })
    .filter(button => button.hasAttribute('data-record-actions'));
  await userEvent.click(triggers[index]);
  return within(await screen.findByRole('menu'));
}

export async function recordAction(
  label: string | RegExp,
  index = 0,
  triggerName?: string | RegExp
) {
  const menu = await openRecordActions(index, triggerName);
  return menu.getByRole('menuitem', { name: label });
}

export async function chooseRecordAction(
  label: string | RegExp,
  index = 0,
  triggerName?: string | RegExp
) {
  await userEvent.click(await recordAction(label, index, triggerName));
}
