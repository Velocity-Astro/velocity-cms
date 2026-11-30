import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { Button } from '../Button/index.js';
import { Timeline } from './Timeline.js';

const items = [
  { id: '3', heading: '2 hours ago by Maya', marker: 'current' as const, children: 'Changed Price' },
  { id: '2', heading: 'Yesterday by Sam', children: <Button size="sm" variant="secondary">Bring this back</Button> },
  { id: '1', heading: 'Last week', children: 'First saved' },
];

it('is an ordered list of moments, named, in the order given', () => {
  render(<Timeline label="History" items={items} />);
  const list = screen.getByRole('list', { name: 'History' });
  const moments = within(list).getAllByRole('listitem');
  expect(moments.map((moment) => moment.textContent)).toEqual(['2 hours ago by MayaChanged Price', 'Yesterday by SamBring this back', 'Last weekFirst saved']);
  expect(within(moments[1] as HTMLElement).getByRole('button', { name: 'Bring this back' })).toBeTruthy();
});

it('marks where things stand now in the accent, as a picture only', () => {
  const { container } = render(<Timeline label="History" items={items} />);
  const dots = container.querySelectorAll('[aria-hidden="true"] > span:first-child');
  expect(dots[0]?.getAttribute('class')).toContain('bg-brand-fill');
  expect(dots[1]?.getAttribute('class')).not.toContain('bg-brand-fill');
});

it('has no accessibility violations', async () => {
  const { container } = render(<Timeline label="History" items={items} />);
  await expectAccessible(container);
});
