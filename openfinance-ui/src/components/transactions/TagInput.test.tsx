import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TagInput } from './TagInput';
import { mockAuthentication, renderWithProviders } from '@/test/test-utils';

function ControlledTags() {
  const [tags, setTags] = useState(['Existing']);
  return (
    <>
      <TagInput value={tags} onChange={setTags} suggestions={['Business trip']} maxTags={3} />
      <output>{JSON.stringify(tags)}</output>
    </>
  );
}

describe('TagInput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthentication();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('adds a tag by pressing Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={[]} onChange={onChange} />);

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, 'groceries{enter}');

    expect(onChange).toHaveBeenCalledWith(['groceries']);
  });

  it('suggests the original accented tag when an unaccented search is corrected', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderWithProviders(
      <TagInput value={[]} onChange={onChange} suggestions={['Vélo', 'Courses']} />
    );
    await user.type(screen.getByRole('combobox'), 'velox{Backspace}');
    expect(screen.getByRole('option', { name: 'Vélo' })).toBeVisible();
    expect(screen.queryByRole('option', { name: 'Courses' })).not.toBeInTheDocument();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalledWith(['Vélo']);
  });

  it('adds a tag by pressing comma', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={[]} onChange={onChange} />);

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, 'rent,');

    expect(onChange).toHaveBeenCalledWith(['rent']);
  });

  it('keeps spaces in a new tag and does not accept a matching suggestion implicitly', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(
      <TagInput value={[]} onChange={onChange} suggestions={['Business trip']} />
    );
    const input = screen.getByRole('combobox');
    await user.type(input, 'Round trip');
    expect(input).toHaveValue('Round trip');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenLastCalledWith(['Round trip']);
  });

  it('does not add duplicate tags', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={['groceries']} onChange={onChange} />);

    const input = screen.getByRole('combobox');
    await user.type(input, 'groceries{enter}');

    expect(onChange).toHaveBeenLastCalledWith(['groceries']);
  });

  it('does not add empty tags on Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={[]} onChange={onChange} />);

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, '{enter}');

    expect(onChange).not.toHaveBeenCalled();
  });

  it('removes last tag with Backspace when input is empty', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={['a', 'b']} onChange={onChange} />);

    const input = screen.getByRole('combobox');
    await user.click(input);
    await user.keyboard('{Backspace}');

    expect(onChange).toHaveBeenCalledWith(['a']);
  });

  it('closes suggestions on Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(
      <TagInput value={[]} onChange={onChange} suggestions={['groceries', 'gas']} />
    );

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, 'g');
    expect(screen.getByRole('option', { name: 'groceries' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('option', { name: 'groceries' })).not.toBeInTheDocument();
  });

  it('selects suggestion by clicking it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(
      <TagInput value={[]} onChange={onChange} suggestions={['groceries', 'gas']} />
    );

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, 'g');
    await user.click(screen.getByRole('option', { name: 'gas' }));

    expect(onChange).toHaveBeenCalledWith(['gas']);
  });

  it('keeps literal text when the pointer crosses a suggestion before Enter', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ControlledTags />);
    await user.type(screen.getByRole('combobox'), 'trip');
    await user.hover(screen.getByRole('option', { name: 'Business trip' }));
    await user.keyboard('{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('["Existing","trip"]');
  });

  it('blocks overlong names and keeps the text available for correction', async () => {
    const user = userEvent.setup();

    renderWithProviders(<ControlledTags />);

    const input = screen.getByRole('combobox');
    const longTag = 'a'.repeat(51);
    await user.type(input, longTag + '{enter}');
    expect(input).toHaveValue(longTag);
    expect(input).toBeInvalid();
    expect(screen.getByRole('alert')).toHaveTextContent('50');
  });

  it('keeps only the latest draft and blocks pasted overflow until it is corrected', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ControlledTags />);
    const input = screen.getByRole('combobox');
    await user.click(input);
    await user.paste('Rail, Trip, Work');
    expect(input).toBeInvalid();
    await user.clear(input);
    await user.type(input, 'Round trip');
    expect(input).toBeValid();
    expect(screen.getByRole('status')).toHaveTextContent('["Existing","Round trip"]');
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Remove tag Round trip' })).toBeVisible();
    await user.type(input, 'Work');
    expect(screen.getByRole('status')).toHaveTextContent('["Existing","Round trip","Work"]');
  });

  it('hides input when max tags reached', () => {
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={['a', 'b']} onChange={onChange} maxTags={2} />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('Maximum 2 tags reached')).toBeInTheDocument();
  });

  it('hides input and remove buttons when disabled', () => {
    const onChange = vi.fn();

    renderWithProviders(<TagInput value={['tag1', 'tag2']} onChange={onChange} disabled />);

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /remove tag/i })).not.toBeInTheDocument();
    expect(screen.getByText('tag1')).toBeInTheDocument();
    expect(screen.getByText('tag2')).toBeInTheDocument();
  });

  it('navigates suggestions with ArrowUp', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(
      <TagInput value={[]} onChange={onChange} suggestions={['groceries', 'gas', 'gym']} />
    );

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, 'g');
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowUp}{Enter}');
    expect(onChange).toHaveBeenCalledWith(['gas']);
  });

  it('filters out already-selected tags from suggestions', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(
      <TagInput value={['groceries']} onChange={onChange} suggestions={['groceries', 'gas']} />
    );

    const input = screen.getByRole('combobox');
    await user.type(input, 'g');
    expect(screen.queryByRole('option', { name: 'groceries' })).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'gas' })).toBeInTheDocument();
  });

  it('shows suggestions and selects one with keyboard navigation', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    renderWithProviders(
      <TagInput value={[]} onChange={onChange} suggestions={['groceries', 'gas', 'gym']} />
    );

    const input = screen.getByPlaceholderText('Add tags (press Enter or comma)');
    await user.type(input, 'g');
    expect(screen.getByRole('option', { name: 'groceries' })).toBeInTheDocument();

    await user.keyboard('{ArrowDown}{Enter}');
    expect(onChange).toHaveBeenCalled();
  });

  it('removes a tag and shows max tag warning', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();

    const { rerender } = renderWithProviders(
      <TagInput value={['salary', 'bonus']} onChange={onChange} maxTags={2} />
    );

    expect(screen.getByText('Maximum 2 tags reached')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove tag bonus' }));
    expect(onChange).toHaveBeenCalledWith(['salary']);

    rerender(<TagInput value={['salary']} onChange={onChange} disabled />);
    expect(screen.queryByRole('button', { name: /remove tag/i })).not.toBeInTheDocument();
  });

  it('renders existing tags as badges', () => {
    renderWithProviders(<TagInput value={['rent', 'food']} onChange={vi.fn()} />);

    expect(screen.getByText('rent')).toBeInTheDocument();
    expect(screen.getByText('food')).toBeInTheDocument();
  });

  it('shows placeholder only when no tags exist', () => {
    const { rerender } = renderWithProviders(<TagInput value={[]} onChange={vi.fn()} />);
    expect(screen.getByPlaceholderText('Add tags (press Enter or comma)')).toBeInTheDocument();

    rerender(<TagInput value={['tag1']} onChange={vi.fn()} />);
    const input = screen.getByRole('combobox');
    expect(input).toHaveAttribute('placeholder', '');
  });
});
