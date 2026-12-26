import { fireEvent, screen, within } from '@testing-library/react';

/** Open the real portal and select the visible, eligible option by its accessible name. */
export function chooseOption(trigger: HTMLElement, name: string | RegExp): void {
  fireEvent.click(trigger);
  fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name }));
}
