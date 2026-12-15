import type { Meta, StoryObj } from '@storybook/react-vite';
import { CopyField } from './CopyField.js';

const meta = {
  title: 'Components/Forms/CopyField',
  component: CopyField,
  args: { label: 'Webhook address', value: 'https://lakeshore.example/api/cms/plugins/sales/callbacks/polar', copyLabel: 'Copy', copiedLabel: 'Copied' },
} satisfies Meta<typeof CopyField>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Address: Story = { args: { look: 'code' } };
export const Snippet: Story = { args: { label: 'Checkout script', value: '<script src="/cms-checkout.js" defer></script>', look: 'code', description: 'Add it to pages with buy buttons.' } };
export const Text: Story = {};
