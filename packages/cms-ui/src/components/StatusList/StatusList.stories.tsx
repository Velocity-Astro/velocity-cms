import type { Meta, StoryObj } from '@storybook/react-vite';
import { StatusList } from './StatusList.js';

const meta = {
  title: 'Components/Data/StatusList',
  component: StatusList,
  args: {
    label: 'Status',
    items: [
      { id: 'orders', label: 'Orders from Polar', value: 'Receiving, 70 so far', tone: 'success' },
      { id: 'google', label: 'Google Analytics', value: 'Needs a secret', tone: 'warning' },
      { id: 'problem', label: 'Signing secret', value: 'A notice was not signed with it', tone: 'danger' },
      { id: 'contacts', label: 'Contacts', value: 'Off', tone: 'neutral' },
    ],
  },
} satisfies Meta<typeof StatusList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Mixed: Story = {};
export const AllWell: Story = { args: { items: [{ id: 'orders', label: 'Orders from Polar', value: 'Receiving, 70 so far', tone: 'success' }] } };
