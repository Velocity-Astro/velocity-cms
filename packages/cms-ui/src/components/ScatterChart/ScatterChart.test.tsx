import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { ScatterChart } from './ScatterChart.js';

const x = { min: 0, max: 20, label: 'Average place', ticks: ['0', '10', '20'] };
const y = { min: 0, max: 0.4, label: 'Clicked', ticks: ['0%', '20%', '40%'] };
const points = [
  { id: 'a', x: 2, y: 0.3, valueText: 'Home: place 2, 30% clicked' },
  { id: 'b', x: 10, y: 0.01, isMarked: true, weight: 1, valueText: 'Pricing: place 10, 1% clicked' },
];

it('is a figure named by its label, whose points screen readers read as a list', () => {
  render(<ScatterChart label="Pages by place and clicks" points={points} x={x} y={y} />);
  const figure = screen.getByRole('figure', { name: 'Pages by place and clicks' });
  expect(within(figure).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Home: place 2, 30% clicked', 'Pricing: place 10, 1% clicked']);
});

it('places each dot by its figures, the marked ones last so they are drawn on top, and keeps them inside the plot', () => {
  const { container } = render(<ScatterChart label="Pages" points={[...points, { id: 'c', x: 50, y: 2, valueText: 'Far' }]} x={x} y={y} />);
  const dots = [...container.querySelectorAll('path')];
  expect(dots.map((dot) => dot.getAttribute('d'))).toEqual(['M10.00 25.00h0', 'M100.00 0.00h0', 'M50.00 97.50h0']);
  expect(dots[2]?.getAttribute('stroke-width')).toBe('16');
  expect(dots[0]?.querySelector('title')?.textContent).toBe('Home: place 2, 30% clicked');
});

it('draws a guide and a key when given', () => {
  const { container } = render(<ScatterChart label="Pages" points={points} x={x} y={y} guide={[[0, 0.4], [20, 0]]} legend={{ marked: 'Clicked less than usual', other: 'Other pages', guide: 'Usual' }} />);
  expect(container.querySelector('polyline')?.getAttribute('points')).toBe('0.00,0.00 100.00,100.00');
  expect(screen.getByText('Clicked less than usual')).toBeTruthy();
  expect(screen.getByText('Usual')).toBeTruthy();
});

it('has no accessibility violations', async () => {
  const { container } = render(<ScatterChart label="Pages" points={points} x={x} y={y} legend={{ marked: 'Low', other: 'Other' }} />);
  await expectAccessible(container);
});
