import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { DonutChart } from './DonutChart.js';

const slices = [
  { id: 'a', label: 'Direct', value: 3, valueText: '3' },
  { id: 'b', label: 'Search', value: 1, valueText: '1' },
];

it('is a figure named by its label, whose parts screen readers read with their share', async () => {
  const { container } = render(<DonutChart label="Visits by source" slices={slices} centre={{ value: '4', label: 'visits' }} />);
  const figure = screen.getByRole('figure', { name: 'Visits by source' });
  expect(within(figure).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Direct: 3, 75%', 'Search: 1, 25%']);
  await expectAccessible(container);
});

it('draws each part as a length of the ring, largest in the brand colour', () => {
  const { container } = render(<DonutChart label="Visits by source" slices={slices} />);
  const parts = container.querySelectorAll('circle[stroke-dasharray]');
  expect(parts).toHaveLength(2);
  expect(parts[0]?.getAttribute('class')).toContain('stroke-brand-fill');
  const length = (part: Element | undefined) => Number(part?.getAttribute('stroke-dasharray')?.split(' ')[0]);
  expect(length(parts[0])).toBeGreaterThan(length(parts[1]) * 2.5);
});

it('draws what is left over in grey, and nothing for a whole of none', () => {
  const { container, rerender } = render(<DonutChart label="Visits" slices={[...slices, { id: 'r', label: 'Other', value: 1, valueText: '1', isRest: true }]} />);
  expect(container.querySelectorAll('circle[stroke-dasharray]')[2]?.getAttribute('class')).toContain('stroke-foreground-subtle');
  rerender(<DonutChart label="Visits" slices={[{ id: 'a', label: 'Direct', value: 0, valueText: '0' }]} />);
  expect(container.querySelectorAll('circle[stroke-dasharray]')).toHaveLength(0);
});
