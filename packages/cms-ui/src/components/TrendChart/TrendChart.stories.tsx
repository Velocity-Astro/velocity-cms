import type { Meta, StoryObj } from '@storybook/react-vite';
import { TrendChart } from './TrendChart.js';

const now = [182, 201, 176, 240, 262, 198, 150, 171, 214, 233, 251, 276, 209, 160, 188, 226, 241, 268, 290, 222, 170, 192, 230, 259, 281, 305, 236, 184];
const before = [160, 172, 158, 199, 210, 176, 131, 150, 181, 190, 214, 222, 180, 139, 166, 190, 207, 219, 236, 194, 148, 170, 198, 214, 232, 251, 204, 161];
const day = (index: number) => `Nov ${index + 1}`;

const meta = {
  title: 'Components/Data/TrendChart',
  component: TrendChart,
  args: {
    label: 'Visitors a day, last 28 days',
    points: now.map((value, index) => ({ id: String(index), label: day(index), value, valueText: `${day(index)}: ${value} visitors` })),
  },
} satisfies Meta<typeof TrendChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithPeriodBefore: Story = { args: { before, legend: { now: 'Last 28 days', before: 'The 28 days before' } } };
export const Neutral: Story = { args: { tone: 'neutral' } };
export const Empty: Story = { args: { points: now.map((_, index) => ({ id: String(index), label: day(index), value: 0, valueText: `${day(index)}: no visitors` })) } };
