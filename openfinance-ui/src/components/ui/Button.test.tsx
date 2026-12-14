import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { buttonStyles } from '@/components/ui/button-styles';
import { Button } from '@/components/ui/Button';

describe('Button', () => {
  beforeEach(() => {
    mockAuthentication();
  });

  it('renders children text', () => {
    renderWithProviders(<Button>Click me</Button>);
    expect(screen.getByRole('button', { name: 'Click me' })).toBeInTheDocument();
  });

  it('calls onClick when clicked', () => {
    const onClick = vi.fn();
    renderWithProviders(<Button onClick={onClick}>Click</Button>);
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('applies primary variant by default', () => {
    renderWithProviders(<Button>Primary</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('to-primary');
  });

  it('applies secondary variant', () => {
    renderWithProviders(<Button variant="secondary">Secondary</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('bg-surface-elevated');
  });

  it('applies ghost variant', () => {
    renderWithProviders(<Button variant="ghost">Ghost</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('bg-transparent');
  });

  it('applies danger variant', () => {
    renderWithProviders(<Button variant="danger">Danger</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('bg-error');
  });

  it('is disabled when disabled prop is set', () => {
    renderWithProviders(<Button disabled>Disabled</Button>);
    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('is disabled when isLoading', () => {
    renderWithProviders(<Button isLoading>Loading</Button>);
    const button = screen.getByRole('button', { name: 'Loading' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
  });

  it('shows spinner when loading', () => {
    const { container } = renderWithProviders(<Button isLoading>Loading</Button>);
    const svg = container.querySelector('svg.animate-spin');
    expect(svg).toBeInTheDocument();
  });

  it('applies sm size', () => {
    renderWithProviders(<Button size="sm">Small</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('text-sm');
  });

  it('applies lg size', () => {
    renderWithProviders(<Button size="lg">Large</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('text-lg');
  });

  it('passes through custom className', () => {
    renderWithProviders(<Button className="custom-btn">Custom</Button>);
    const btn = screen.getByRole('button');
    expect(btn.className).toContain('custom-btn');
  });

  it('forwards ref', () => {
    const ref = { current: null as HTMLButtonElement | null };
    renderWithProviders(<Button ref={ref}>Ref</Button>);
    expect(ref.current).toBeInstanceOf(HTMLButtonElement);
  });

  it('shares treatments with links and keeps legacy aliases consistent', () => {
    renderWithProviders(
      <>
        <a href="/accounts" className={buttonStyles({ variant: 'primary' })}>
          Accounts
        </a>
        <Button variant="default">Add</Button>
        <Button variant="destructive">Remove</Button>
        <Button variant="danger">Delete</Button>
      </>
    );
    expect(screen.getByRole('link').className).toEqual(
      screen.getByRole('button', { name: 'Add' }).className
    );
    expect(screen.getByRole('button', { name: 'Delete' }).className).toEqual(
      screen.getByRole('button', { name: 'Remove' }).className
    );
  });
});
