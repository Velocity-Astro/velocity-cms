import type { Meta, StoryObj } from '@storybook/react-vite';
import { TextField } from '../TextField/index.js';
import { FieldHelp, InfoTip } from './InfoTip.js';

const meta = {
  title: 'Components/Overlays/InfoTip',
  component: InfoTip,
  args: {
    label: 'About the signing secret',
    content: 'Polar shows it once, when the webhook is made. It starts with whsec_.',
  },
} satisfies Meta<typeof InfoTip>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Text: Story = {};
export const Steps: Story = {
  args: {
    label: 'About the Stripe key',
    content: 'A restricted key is safer.',
    title: 'Where to find it',
    steps: ['In Stripe, open Developers, API keys.', 'Create a restricted key that may write Checkout Sessions.', 'Paste it here.'],
  },
};
export const InAField: Story = {
  render: () => (
    <FieldHelp tipLabel={(label) => `About ${label}`}>
      <TextField label="Measurement ID" description="In Google Analytics: Admin, Data streams, your stream. It starts with G-." />
    </FieldHelp>
  ),
};
