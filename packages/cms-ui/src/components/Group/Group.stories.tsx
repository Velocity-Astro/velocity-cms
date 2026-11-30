import type { Meta, StoryObj } from '@storybook/react-vite';
import { Button } from '../Button/index.js';
import { Stack } from '../Stack/index.js';
import { Switch } from '../Switch/index.js';
import { TextField } from '../TextField/index.js';
import { Group } from './Group.js';

const meta = {
  title: 'Components/Layout/Group',
  component: Group,
  args: {
    title: 'Who is told',
    description: 'Each address is emailed when the form is sent.',
    children: (
      <>
        <TextField label="Email addresses" defaultValue="office@example.com" />
        <Switch label="Start a deal" description="The sender gets a deal about the page they wrote from." />
      </>
    ),
  },
} satisfies Meta<typeof Group>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const WithActions: Story = {
  render: () => (
    <Group title="Notes" actions={<Button size="sm" variant="secondary">Add a note</Button>}>
      <p>No notes yet.</p>
    </Group>
  ),
};
/** Several groups down a panel: the space between them does what a line would. */
export const OneAfterAnother: Story = {
  render: () => (
    <Stack gap={8}>
      <Group title="The form">
        <TextField label="Name" defaultValue="Contact us" />
      </Group>
      <Group title="Who is told" description="Each address is emailed when the form is sent.">
        <TextField label="Email addresses" defaultValue="office@example.com" />
      </Group>
    </Stack>
  ),
};
