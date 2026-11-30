import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { TrendChart } from './TrendChart.js';

const points = [
  { id: '1', label: 'Nov 1', value: 10, valueText: 'Nov 1: 10 visitors' },
  { id: '2', label: 'Nov 2', value: 0, valueText: 'Nov 2: no visitors' },
  { id: '3', label: 'Nov 3', value: 20, valueText: 'Nov 3: 20 visitors' },
];

it('is a figure named by its label, whose points screen readers read as a list', () => {
  render(<TrendChart label="Visitors a day" points={points} />);
  const figure = screen.getByRole('figure', { name: 'Visitors a day' });
  expect(within(figure).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Nov 1: 10 visitors', 'Nov 2: no visitors', 'Nov 3: 20 visitors']);
});

it('draws the highest point near the top and nothing at the foot, across the whole width', () => {
  const { container } = render(<TrendChart label="Visitors a day" points={points} />);
  const line = container.querySelectorAll('polyline');
  expect(line).toHaveLength(1);
  expect(line[0]?.getAttribute('points')).toBe('0,54.00 1,100.00 2,8.00');
  expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 2 100');
});

it('draws the period before as a second line on the same scale, with a key', () => {
  const { container } = render(<TrendChart label="Visitors a day" points={points} before={[40, 0, 0]} legend={{ now: 'Last 3 days', before: 'The 3 days before' }} />);
  const lines = container.querySelectorAll('polyline');
  expect(lines).toHaveLength(2);
  expect(lines[0]?.getAttribute('points')?.startsWith('0,8.00')).toBe(true);
  expect(screen.getByText('The 3 days before')).toBeTruthy();
});

it('labels the start, the middle and the end of the run', () => {
  render(<TrendChart label="Visitors a day" points={points} />);
  for (const day of ['Nov 1', 'Nov 2', 'Nov 3']) expect(screen.getByText(day, { selector: '[aria-hidden] span' })).toBeTruthy();
});

it('draws a single point across the width, and none with nothing at all', () => {
  const [first] = points;
  if (!first) throw new Error('No point to draw.');
  const { container, rerender } = render(<TrendChart label="Today" points={[first]} />);
  expect(container.querySelector('polyline')?.getAttribute('points')).toBe('0,8.00 1,8.00');
  rerender(<TrendChart label="Today" points={[]} />);
  expect(container.querySelector('polyline')).toBeNull();
});

it('has no accessibility violations', async () => {
  const { container } = render(<TrendChart label="Visitors a day" points={points} before={[5, 5, 5]} legend={{ now: 'Now', before: 'Before' }} />);
  await expectAccessible(container);
});
