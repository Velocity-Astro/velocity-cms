import type { Meta, StoryObj } from '@storybook/react-vite';
import { DonutChart } from './DonutChart.js';

const meta = {
  title: 'Components/Data/DonutChart',
  component: DonutChart,
  args: {
    label: 'Visits by kind of source',
    centre: { value: '886', label: 'visits' },
    slices: [
      { id: 'direct', label: 'Direct', value: 555, valueText: '555' },
      { id: 'referral', label: 'Referral', value: 127, valueText: '127' },
      { id: 'social', label: 'Organic Social', value: 106, valueText: '106' },
      { id: 'search', label: 'Organic Search', value: 70, valueText: '70' },
      { id: 'unassigned', label: 'Unassigned', value: 25, valueText: '25' },
      { id: 'other', label: 'Other', value: 3, valueText: '3', isRest: true },
    ],
  },
} satisfies Meta<typeof DonutChart>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Devices: Story = {
  args: {
    label: 'Visitors by device',
    centre: { value: '519', label: 'visitors' },
    slices: [
      { id: 'desktop', label: 'Desktop', value: 341, valueText: '341' },
      { id: 'mobile', label: 'Mobile', value: 170, valueText: '170' },
      { id: 'tablet', label: 'Tablet', value: 8, valueText: '8' },
    ],
  },
};
export const Empty: Story = { args: { centre: { value: '0', label: 'visits' }, slices: [{ id: 'none', label: 'Direct', value: 0, valueText: '0' }] } };
