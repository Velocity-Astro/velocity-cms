import type { Meta, StoryObj } from '@storybook/react-vite';
import { Stat } from './Stat.js';

const meta = {
  title: 'Components/Data/Stat',
  component: Stat,
  args: { label: 'Drafts', value: '3' },
} satisfies Meta<typeof Stat>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithDetail: Story = { args: { detail: 'Not on the site yet' } };
export const LargeFigure: Story = { args: { label: 'Published', value: '1,284' } };
export const WentUp: Story = { args: { label: 'Visitors', value: '4,218', change: { direction: 'up', tone: 'good', text: 'Up 12% on the 28 days before' } } };
export const WentDown: Story = { args: { label: 'Search clicks', value: '310', change: { direction: 'down', tone: 'bad', text: 'Down 8% on the 28 days before' } } };
export const AsBadge: Story = { args: { label: 'Visitors', value: '519', change: { direction: 'up', tone: 'good', badge: '+38%', text: 'on the 28 days before' } } };
export const AsBadgeDown: Story = { args: { label: 'Clicks from search', value: '66', change: { direction: 'down', tone: 'bad', badge: '−8%', text: 'on the 28 days before' } } };
export const HeldSteady: Story = { args: { label: 'Average position', value: '14.2', change: { direction: 'flat', text: 'The same as the 28 days before' } } };
