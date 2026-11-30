import type { Meta, StoryObj } from '@storybook/react-vite';
import { ScatterChart } from './ScatterChart.js';

const usual = [0.28, 0.15, 0.11, 0.08, 0.07, 0.05, 0.04, 0.03, 0.03, 0.025];
const pages = Array.from({ length: 40 }, (_, index) => {
  const place = 1 + ((index * 7) % 29) + (index % 3) / 3;
  const expected = usual[Math.round(place) - 1] ?? 0.01;
  const ctr = expected * (index % 5 === 0 ? 0.3 : 0.8 + (index % 4) / 5);
  return { id: String(index), x: place, y: ctr, isMarked: index % 5 === 0 && place <= 20, weight: (index % 6) / 5, valueText: `Page ${String(index + 1)}: place ${place.toFixed(1)}, ${(ctr * 100).toFixed(1)}% clicked` };
});

const meta = {
  title: 'Components/Data/ScatterChart',
  component: ScatterChart,
  args: {
    label: 'Pages by average place and how often they are clicked',
    points: pages,
    x: { min: 0, max: 30, label: 'Average place', ticks: ['0', '10', '20', '30'] },
    y: { min: 0, max: 0.3, label: 'Clicked', ticks: ['0%', '10%', '20%', '30%'] },
    guide: usual.map((value, index) => [index + 1, value] as const),
    legend: { marked: 'Clicked less than usual', other: 'Other pages', guide: 'Usual for the place' },
  },
} satisfies Meta<typeof ScatterChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithoutGuide: Story = { args: { guide: [], legend: { marked: 'Clicked less than usual', other: 'Other pages' } } };
export const Empty: Story = { args: { points: [] } };
