import { beforeEach, describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { mockAuthentication, renderWithProviders, userEvent } from '@/test/test-utils';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/Accordion';

describe('Accordion', () => {
  beforeEach(() => {
    mockAuthentication();
  });

  function renderAccordion(defaultValue?: string) {
    return renderWithProviders(
      <Accordion defaultValue={defaultValue}>
        <AccordionItem value="item-1">
          <AccordionTrigger>Section 1</AccordionTrigger>
          <AccordionContent>Content 1</AccordionContent>
        </AccordionItem>
        <AccordionItem value="item-2">
          <AccordionTrigger>Section 2</AccordionTrigger>
          <AccordionContent>Content 2</AccordionContent>
        </AccordionItem>
      </Accordion>
    );
  }

  it('renders trigger buttons', () => {
    renderAccordion();
    expect(screen.getByText('Section 1')).toBeInTheDocument();
    expect(screen.getByText('Section 2')).toBeInTheDocument();
  });

  it('links each trigger to its panel and marks collapsed content inert', () => {
    renderAccordion('item-1');
    const first = screen.getByRole('button', { name: 'Section 1', expanded: true });
    const second = screen.getByRole('button', { name: 'Section 2', expanded: false });
    const visible = document.getElementById(first.getAttribute('aria-controls')!);
    const hidden = document.getElementById(second.getAttribute('aria-controls')!);
    expect(visible).toHaveTextContent('Content 1');
    expect(visible).not.toHaveAttribute('inert');
    expect(hidden).toHaveTextContent('Content 2');
    expect(hidden).toHaveAttribute('inert');
  });

  it('opens one section at a time from the keyboard', async () => {
    const user = userEvent.setup();
    renderAccordion('item-1');
    const first = screen.getByRole('button', { name: 'Section 1' });
    const second = screen.getByRole('button', { name: 'Section 2' });
    second.focus();
    await user.keyboard('{Enter}');
    expect(first).toHaveAttribute('aria-expanded', 'false');
    expect(second).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(second).toHaveAttribute('aria-expanded', 'false');
  });

  it('toggles content on click', async () => {
    const user = userEvent.setup();
    renderAccordion();
    const first = screen.getByRole('button', { name: 'Section 1' });
    await user.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'true');
    await user.click(first);
    expect(first).toHaveAttribute('aria-expanded', 'false');
  });

  it('leaves fields mounted when their section closes', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Accordion defaultValue="amount">
        <AccordionItem value="amount">
          <AccordionTrigger>Amount</AccordionTrigger>
          <AccordionContent>
            <input aria-label="Amount" />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    );
    const trigger = screen.getByRole('button', { name: 'Amount' });
    await user.type(screen.getByRole('textbox'), '153');
    await user.click(trigger);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.click(trigger);
    expect(screen.getByRole('textbox')).toHaveValue('153');
  });

  it('applies className to root', () => {
    renderWithProviders(
      <Accordion className="custom-accordion">
        <AccordionItem value="a">
          <AccordionTrigger>T</AccordionTrigger>
          <AccordionContent>C</AccordionContent>
        </AccordionItem>
      </Accordion>
    );
    expect(
      screen.getByRole('button', { name: 'T' }).closest('.custom-accordion')
    ).toBeInTheDocument();
  });
});
