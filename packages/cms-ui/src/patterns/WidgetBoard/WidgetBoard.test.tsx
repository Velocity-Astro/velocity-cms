import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { WidgetBoard, type WidgetBoardProps } from './WidgetBoard.js';

const props = (changes: Partial<WidgetBoardProps> = {}): WidgetBoardProps => ({
  label: 'Home',
  items: [
    { id: 'recent', label: 'Recent changes', size: 'twoThirds', sizes: ['twoThirds', 'full'], content: <a href="/recent">Recent changes</a> },
    { id: 'inbox', label: 'Inbox', size: 'third', sizes: ['third'], content: null },
    { id: 'sales', label: 'Sales', size: 'full', sizes: ['half', 'full'], content: <p>Sales</p> },
  ],
  labels: {
    width: 'Width',
    sizes: { third: '⅓', half: '½', twoThirds: '⅔', full: 'Full' },
    earlier: (name) => `Move ${name} earlier`,
    later: (name) => `Move ${name} later`,
    hide: (name) => `Hide ${name}`,
    empty: 'Nothing to show right now',
  },
  onMove: vi.fn(),
  onResize: vi.fn(),
  onHide: vi.fn(),
  ...changes,
});

it('shows each widget as it is, with no tools, and leaves out the panel', () => {
  render(<WidgetBoard {...props({ panel: <p>Widgets panel</p>, panelLabel: 'Widgets' })} />);
  const board = within(screen.getByRole('group', { name: 'Home' }));
  expect(board.getByRole('link', { name: 'Recent changes' })).toBeTruthy();
  expect(board.queryByRole('button')).toBeNull();
  expect(screen.queryByText('Widgets panel')).toBeNull();
  expect(screen.queryByText('Nothing to show right now')).toBeNull();
});

it('gives each widget its tools while arranging, with the panel beside the board', () => {
  render(<WidgetBoard {...props({ isEditing: true, panel: <p>Widgets panel</p>, panelLabel: 'Widgets' })} />);
  expect(within(screen.getByRole('complementary', { name: 'Widgets' })).getByText('Widgets panel')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Move Recent changes earlier' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('button', { name: 'Move Sales later' }).hasAttribute('disabled')).toBe(true);
  // Only a widget with a choice of widths offers one.
  expect(screen.getAllByRole('radiogroup', { name: /^Width/ }).map((group) => group.getAttribute('aria-label'))).toEqual(['Width: Recent changes', 'Width: Sales']);
  // What a widget shows can't be pressed while it is arranged.
  expect(screen.getByRole('link', { hidden: true, name: 'Recent changes' }).closest('[inert]')).not.toBeNull();
  // Each frame holds the words; the styles show them only under a widget that draws nothing.
  expect(screen.getAllByText('Nothing to show right now')).toHaveLength(3);
});

it('moves, widens and hides a widget with a pointer', async () => {
  const user = userEvent.setup();
  const all = props({ isEditing: true });
  render(<WidgetBoard {...all} />);
  await user.click(screen.getByRole('button', { name: 'Move Inbox later' }));
  expect(all.onMove).toHaveBeenCalledWith('inbox', 2);
  await user.click(screen.getByRole('button', { name: 'Move Sales earlier' }));
  expect(all.onMove).toHaveBeenLastCalledWith('sales', 1);
  await user.click(within(screen.getByRole('radiogroup', { name: 'Width: Sales' })).getByRole('radio', { name: '½' }));
  expect(all.onResize).toHaveBeenCalledWith('sales', 'half');
  await user.click(screen.getByRole('button', { name: 'Hide Recent changes' }));
  expect(all.onHide).toHaveBeenCalledWith('recent');
});

it('moves a widget with the keyboard alone', async () => {
  const user = userEvent.setup();
  const all = props({ isEditing: true });
  render(<WidgetBoard {...all} />);
  screen.getByRole('button', { name: 'Move Recent changes later' }).focus();
  await user.keyboard('{Enter}');
  expect(all.onMove).toHaveBeenCalledWith('recent', 1);
});

it('is accessible, as it is and while arranging', async () => {
  const { container, rerender } = render(<WidgetBoard {...props()} />);
  await expectAccessible(container);
  rerender(<WidgetBoard {...props({ isEditing: true, panel: <p>Widgets panel</p>, panelLabel: 'Widgets' })} />);
  await expectAccessible(container);
});
