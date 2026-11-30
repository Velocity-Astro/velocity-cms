import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { Stat } from './Stat.js';

it('shows the figure in a group named for what it counts', () => {
  render(<Stat label="Drafts" value="3" />);
  expect(within(screen.getByRole('group', { name: 'Drafts' })).getByText('3')).toBeTruthy();
});

it('shows the detail under the figure when there is one', () => {
  render(<Stat label="Drafts" value="3" detail="Not on the site yet" />);
  expect(within(screen.getByRole('group', { name: 'Drafts' })).getByText('Not on the site yet')).toBeTruthy();
});

it('says how the figure moved, in words, with an arrow that is only a picture', () => {
  const { container } = render(<Stat label="Visitors" value="4,218" change={{ direction: 'up', tone: 'good', text: 'Up 12% on the 28 days before' }} />);
  const change = within(screen.getByRole('group', { name: 'Visitors' })).getByText('Up 12% on the 28 days before');
  expect(change.getAttribute('class')).toContain('text-success-foreground');
  expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

it('has no accessibility violations', async () => {
  const { container } = render(<Stat label="Drafts" value="3" detail="Not on the site yet" change={{ direction: 'down', tone: 'bad', text: 'Down 2' }} />);
  await expectAccessible(container);
});

it('a change given as a badge shows the figure in a coloured pill, then the rest in words', async () => {
  const { container } = render(<Stat label="Visitors" value="519" change={{ direction: 'up', tone: 'good', badge: '+38%', text: 'on the 28 days before' }} />);
  const group = screen.getByRole('group', { name: 'Visitors' });
  const badge = within(group).getByText('+38%');
  expect(badge.getAttribute('class')).toContain('bg-success-light');
  expect(within(group).getByText('on the 28 days before')).toBeTruthy();
  await expectAccessible(container);
});
