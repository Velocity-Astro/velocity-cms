import type { Meta, StoryObj } from '@storybook/react-vite';
import { Clock, FileImage, Link2, Ruler } from 'lucide-react';
import { DetailList } from './DetailList.js';

const meta = {
  title: 'Components/Data/DetailList',
  component: DetailList,
  args: {
    label: 'Details',
    items: [
      { id: 'size', label: 'Size', value: '1600 × 1067', icon: Ruler },
      { id: 'file', label: 'File', value: '182 KB', icon: FileImage },
      { id: 'uploaded', label: 'Uploaded', value: '2 hours ago', icon: Clock },
      { id: 'name', label: 'Name', value: 'porch-at-dusk', icon: Link2, help: 'What an image field stores.' },
    ],
  },
} satisfies Meta<typeof DetailList>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Each label beside its value: short facts. On a phone each label sits over its value. */
export const Columns: Story = {};
/** Each label over its value: what a visitor wrote, which keeps its own line breaks. */
export const Stacked: Story = {
  args: {
    layout: 'stacked',
    items: [
      { id: 'name', label: 'Your name', value: 'Tom Okafor' },
      { id: 'message', label: 'Message', value: 'We would like to list our home.\nCall any time, mornings are best.' },
    ],
  },
};
